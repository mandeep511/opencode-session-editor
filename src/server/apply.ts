import Database from "better-sqlite3";
import fs from "node:fs";
import type {
  ApplyOptions,
  ApplyResult,
  DiffSummary,
  Draft,
} from "../shared/types";
import { nowMs, type Paths, type RecastConfig } from "./config";
import { AppError, errors } from "./errors";
import {
  computeBaseHash,
  computeBaseHashCurrent,
  getDbContext,
  inspectSchema,
  isSessionBusy,
  openRead,
  openWrite,
  quickCheck,
  recordIntegrity,
  resetConnections,
  requireSession,
} from "./db";
import { diffFromOps, planDraft, type Plan } from "./draft";
import { applyOps, inverseOps, opsMatchCurrent, verifyOps, type Op } from "./ops";
import { assertDiskSpace, createBackup, probeExclusiveLock, verifyDatabaseFile } from "./backup";
import { detectProcesses, opencodeRunning } from "./opencode";
import {
  chainTo,
  createCommit,
  ensureBranch,
  getCommit,
  getCommitOps,
  getHeadId,
  listBackups,
  logActivity,
} from "./repo";
import { clearJournal, removeSidecars, writeSwapJournal } from "./journal";

export interface ApplyDeps {
  paths: Paths;
  config: RecastConfig;
  onStage?: (stage: string, progress: number) => void;
}

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;

export interface ApplyRequest {
  sessionId: string;
  draft: Draft;
  baseHash: string;
  message: string;
  branch: string;
  options: ApplyOptions;
}

export async function applyDraft(request: ApplyRequest, deps: ApplyDeps): Promise<ApplyResult> {
  const options = normalizeOptions(request.options);
  const branch = normalizeBranch(request.branch, deps.config);
  assertSessionId(request.sessionId);

  deps.onStage?.("checking schema", 4);
  preflightDatabase();
  assertWritableSession(requireSession(request.sessionId), options);
  deps.onStage?.("planning changes", 10);

  let plan: Plan;
  try {
    plan = planDraft({
      sessionId: request.sessionId,
      draft: request.draft,
      baseHash: request.baseHash,
      touchSession: options.touch_session,
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("PLAN_FAILED", "Recast could not turn these edits into a safe write.", {
      status: 422,
      hint: "Reload the session and try again. Nothing was written.",
      details: (error as Error).message,
      cause: error,
    });
  }

  enforceIssues(plan, options.allow_warnings);

  return commitOps({
    sessionId: request.sessionId,
    branch,
    message: request.message || "Edit session",
    kind: "edit",
    ops: plan.ops,
    diff: plan.diff,
    baseHash: request.baseHash,
    options,
    deps,
  });
}

export async function restoreCommit(input: {
  sessionId: string;
  commitId: string;
  branch: string;
  message: string;
  options: ApplyOptions;
}, deps: ApplyDeps): Promise<ApplyResult> {
  const options = normalizeOptions(input.options);
  const branch = normalizeBranch(input.branch, deps.config);
  assertSessionId(input.sessionId);
  preflightDatabase();
  assertWritableSession(requireSession(input.sessionId), options);

  const target = getCommit(input.commitId);
  if (!target || target.session_id !== input.sessionId) {
    throw errors.notFound(`Commit ${input.commitId}`);
  }
  const headId = getHeadId(input.sessionId, branch);
  if (!headId) throw errors.badRequest("This branch has no commits yet.", "Apply an edit before restoring history.");
  if (headId === input.commitId) {
    throw errors.badRequest("That commit is already the head of this branch.", "Choose an earlier commit.");
  }
  const chain = chainTo(input.sessionId, branch, input.commitId);
  if (!chain.some((commit) => commit.id === input.commitId)) {
    throw new AppError("COMMIT_NOT_ON_BRANCH", "That commit is not in this branch's history.", {
      status: 409,
      hint: "Switch to the branch that owns the commit, or restore a commit from this branch.",
    });
  }

  const toUndo = chain.filter((commit) => commit.id !== input.commitId);
  const ops: Op[] = [];
  for (const commit of toUndo) {
    const commitOps = getCommitOps(commit.id) as Op[];
    ops.push(...inverseOps(commitOps));
  }
  if (ops.length === 0) {
    throw new AppError("NO_CHANGES", "Restoring that commit would not change anything.", { status: 400 });
  }

  const db = openRead();
  const mismatches = opsMatchCurrent(db, input.sessionId, ops);
  if (mismatches.length > 0) {
    throw new AppError("RESTORE_CONFLICT", "Restoring that commit would overwrite newer edits that Recast did not make.", {
      status: 409,
      hint: "This branch's rows were changed by another process after the commit. Reload the session, inspect the current values, and edit them directly instead of restoring.",
      details: mismatches.slice(0, 20),
    });
  }

  const diff = diffFromOps(ops);
  deps.onStage?.("checking schema", 6);
  return commitOps({
    sessionId: input.sessionId,
    branch,
    message: input.message || `Restore to ${input.commitId.slice(0, 12)}`,
    kind: "restore",
    ops,
    diff,
    baseHash: computeBaseHashCurrent(input.sessionId),
    options,
    deps,
  });
}

interface CommitOpsInput {
  sessionId: string;
  branch: string;
  message: string;
  kind: "edit" | "restore" | "revert";
  ops: Op[];
  diff: DiffSummary;
  baseHash: string;
  options: ApplyOptions;
  deps: ApplyDeps;
}

async function commitOps(input: CommitOpsInput): Promise<ApplyResult> {
  const started = nowMs();
  const { deps, options, sessionId, branch, ops, diff } = input;
  const stage = (name: string, progress: number): void => deps.onStage?.(name, progress);
  if (ops.length === 0) {
    throw new AppError("NO_CHANGES", "There is nothing to write.", {
      status: 400,
      hint: "Edit at least one field, then apply again.",
    });
  }

  const current = computeBaseHashCurrent(sessionId);
  if (input.baseHash && current !== input.baseHash) {
    throw errors.conflict("The session changed on disk while you were reviewing these changes.", "Reload the session and reapply your staged edits. Nothing was written.");
  }

  const mode = resolveMode(options.mode, deps.config);
  if ((mode === "swap" || diff.messages_deleted.length > 0) && options.confirmation !== "APPLY") {
    throw new AppError("CONFIRMATION_REQUIRED", "This write needs a typed confirmation.", {
      status: 400,
      hint: mode === "swap"
        ? 'Type APPLY to confirm replacing the database file.'
        : 'Type APPLY to confirm deleting messages.',
    });
  }
  const dbPath = deps.config.db_path ?? getDbContext().dbPath;
  stage("checking disk", 16);
  assertDiskSpace(deps.paths, dbPath, Math.max(diff.total, 1) * 1024 + 256 * 1024 * 1024, "write safely");

  let backup: ApplyResult["backup"] = null;
  if (mode === "swap" || shouldBackup(options.backup_policy, diff)) {
    stage("writing safety snapshot", 24);
    backup = await createBackup(deps.paths, deps.config, dbPath, {
      reason: `${diff.total} change${diff.total === 1 ? "" : "s"} to ${sessionId}`,
      sessionId,
    });
  }

  ensureBranch(sessionId, branch);
  const parentId = getHeadId(sessionId, branch);
  const dbBefore = current;

  let dbAfter = "";
  let quick: "ok" | "skipped" | "failed" = "skipped";
  let rowsWritten = 0;

  if (mode === "swap") {
    stage("preparing staged database", 40);
    const swapped = await applyViaSwap({
      paths: deps.paths,
      config: deps.config,
      sessionId,
      ops,
      baseHash: input.baseHash,
      backup,
      onStage: stage,
    });
    dbAfter = swapped.dbAfter;
    quick = swapped.quick;
    rowsWritten = swapped.rows;
  } else {
    stage("opening write transaction", 46);
    const outcome = applyLive({
      sessionId,
      ops,
      baseHash: input.baseHash,
      verifyIntegrity: options.verify_integrity && deps.config.require_integrity_check,
    });
    dbAfter = outcome.dbAfter;
    quick = outcome.quick;
    rowsWritten = outcome.rows;
  }

  const commit = createCommit({
    session_id: sessionId,
    branch,
    parent_id: parentId,
    kind: input.kind,
    message: input.message,
    author: deps.config.author,
    applied_at: nowMs(),
    mode,
    backup_id: backup?.id ?? null,
    db_before: dbBefore,
    db_after: dbAfter,
    ops,
    diff,
    stats: {
      total: diff.total,
      inserted: diff.messages_inserted.length,
      updated: diff.messages_updated.length + diff.session.length + diff.project.length + diff.instructions.length,
      deleted: diff.messages_deleted.length,
    },
  });
  logActivity(input.kind, sessionId, {
    commit: commit.id,
    branch,
    mode,
    rows: rowsWritten,
    changes: diff.total,
    backup: backup?.id ?? null,
    busy_override: options.allow_busy,
  });

  const running = opencodeRunning();
  stage("done", 100);
  return {
    commit,
    mode,
    backup,
    duration_ms: nowMs() - started,
    warnings: [],
    opencode_running: running,
    restart_suggested: running,
    verification: {
      rows_written: rowsWritten,
      hash_before: dbBefore,
      hash_after: dbAfter,
      quick_check: quick,
    },
  };
}

export function enforceIssues(plan: Plan, allowWarnings: boolean): void {
  const blocking = plan.issues.filter((entry) => entry.severity === "error");
  if (plan.conflict) {
    throw errors.conflict("The session changed on disk since you loaded it.", "Reload the session and reapply your staged edits. Nothing was written.", {
      issues: plan.issues.filter((entry) => entry.severity === "error"),
    });
  }
  if (blocking.length > 0) {
    throw new AppError("VALIDATION_FAILED", "These changes cannot be written yet.", {
      status: 422,
      hint: "Open Checks and resolve the blocking issues. Nothing was written.",
      details: { issues: blocking },
    });
  }
  const warnings = plan.issues.filter((entry) => entry.severity === "warning");
  if (warnings.length > 0 && !allowWarnings) {
    throw new AppError("WARNINGS_UNREVIEWED", "These changes have warnings that need your acknowledgement.", {
      status: 409,
      hint: "Review the warnings, then apply again with the warning acknowledgement enabled.",
      details: { issues: warnings },
    });
  }
}

function normalizeOptions(options: ApplyOptions | undefined): ApplyOptions {
  return {
    mode: options?.mode ?? "auto",
    backup_policy: options?.backup_policy ?? "every-apply",
    allow_warnings: Boolean(options?.allow_warnings),
    allow_busy: Boolean(options?.allow_busy),
    touch_session: Boolean(options?.touch_session),
    verify_integrity: options?.verify_integrity ?? true,
    confirmation: options?.confirmation ?? "",
  };
}

/**
 * A live turn owns the session's rows while it runs. Recast refuses the race by
 * default; the client has to send an explicit acknowledgement to override it,
 * and even then the snapshot and inverse commit are the recovery path.
 */
function assertWritableSession(raw: Record<string, unknown>, options: ApplyOptions): void {
  if (!isSessionBusy(raw) || options.allow_busy) return;
  throw new AppError("SESSION_BUSY", "This session is in the middle of a turn, so Recast held the write.", {
    status: 409,
    hint: "Wait for OpenCode to finish, then check the session again. Nothing was written. If the busy marker is stale, use the explicit write-anyway acknowledgement.",
    details: { time_busy: raw.time_busy ?? null, time_idle: raw.time_idle ?? null },
  });
}

function normalizeBranch(branch: string | undefined, config: RecastConfig): string {
  const value = branch?.trim() || config.default_branch;
  if (!BRANCH_PATTERN.test(value)) {
    throw errors.badRequest("Branch name is not valid.", "Use letters, digits, dots, dashes and slashes; start with a letter or digit.");
  }
  return value;
}

function assertSessionId(sessionId: string): void {
  if (!/^ses_[A-Za-z0-9]+$/.test(sessionId)) {
    throw errors.badRequest("Session id is not valid.");
  }
}

function preflightDatabase(): void {
  const schema = inspectSchema(true);
  if (!schema.compatible) {
    throw new AppError("SCHEMA_INCOMPATIBLE", "This OpenCode database does not match the schema Recast can edit safely.", {
      status: 501,
      hint: `Missing tables: ${schema.missing_tables.join(", ") || "none"}. Missing columns: ${schema.missing_columns.join(", ") || "none"}.`,
    });
  }
  if (quickCheck(true) === "failed") {
    throw new AppError("DB_INTEGRITY", "The database failed its last integrity check. Recast will not write to it.", {
      status: 422,
      hint: "Open Backups and restore a known-good snapshot, or repair the database before editing.",
    });
  }
}

function resolveMode(mode: ApplyOptions["mode"], config: RecastConfig): "live" | "swap" {
  if (mode === "live") return "live";
  if (mode === "swap") {
    if (!config.swap_allowed) {
      throw new AppError("SWAP_DISABLED", "Atomic file swap is disabled in Settings.", {
        status: 403,
        hint: "Use live patch, or enable swap in Settings after closing OpenCode.",
      });
    }
    const running = detectProcesses(true);
    if (running.length > 0) {
      throw new AppError("OPENCODE_RUNNING", "Close OpenCode before using atomic file swap.", {
        status: 409,
        hint: `Still running: ${running.map((process) => process.name).join(", ")}. Quit OpenCode, then apply again.`,
      });
    }
    return "swap";
  }
  return "live";
}

function shouldBackup(policy: ApplyOptions["backup_policy"], diff: DiffSummary): boolean {
  if (policy === "never") return false;
  if (policy === "every-apply") return true;
  if (policy === "destructive") {
    return diff.messages_deleted.length > 0 || diff.project.length > 0 || diff.directories_removed.length > 0;
  }
  const backups = listBackups(5);
  if (backups.length === 0) return true;
  return nowMs() - backups[0]!.created_at > 24 * 60 * 60 * 1000;
}

interface LiveOutcome {
  dbAfter: string;
  quick: "ok" | "skipped" | "failed";
  rows: number;
}

function applyLive(input: {
  sessionId: string;
  ops: Op[];
  baseHash: string;
  verifyIntegrity: boolean;
}): LiveOutcome {
  const { sessionId, ops, baseHash } = input;
  const db = openWrite();
  let committed = false;
  let rows = 0;
  try {
    db.exec("BEGIN IMMEDIATE");
    const currentHash = computeBaseHash(db, sessionId);
    if (baseHash && currentHash !== baseHash) {
      db.exec("ROLLBACK");
      throw errors.conflict("The session changed while Recast was preparing the write.", "Reload the session and reapply your edits. Nothing was written.");
    }
    rows = applyOps(db, sessionId, ops).rows;
    const problems = verifyOps(db, sessionId, ops);
    if (problems.length > 0) {
      db.exec("ROLLBACK");
      throw new AppError("VERIFY_FAILED", "The staged write did not read back correctly, so it was rolled back.", {
        status: 500,
        hint: "Nothing was written. Reload the session and try again.",
        details: problems,
      });
    }
    const fkProblems = foreignKeyProblems(db);
    if (fkProblems.length > 0) {
      db.exec("ROLLBACK");
      throw new AppError("FOREIGN_KEY_FAILED", "The write would break a foreign key, so it was rolled back.", {
        status: 422,
        hint: "Reload the session. A referenced project or session disappeared.",
        details: fkProblems,
      });
    }
    db.exec("COMMIT");
    committed = true;
  } catch (error) {
    if (!committed) {
      try { db.exec("ROLLBACK"); } catch { /* already closed */ }
    }
    throw error;
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }

  resetConnections();
  const dbAfter = computeBaseHashCurrent(sessionId);
  let quick: LiveOutcome["quick"] = "skipped";
  if (input.verifyIntegrity) {
    const result = quickCheck(true);
    quick = result === "ok" ? "ok" : result === "failed" ? "failed" : "skipped";
  } else {
    recordIntegrity("unknown");
  }
  if (quick === "failed") {
    const reverted = tryRevert(sessionId, ops);
    if (reverted) recordIntegrity("unknown");
    throw new AppError(
      reverted ? "INTEGRITY_REVERTED" : "INTEGRITY_CRITICAL",
      reverted
        ? "The write committed, but the database failed its integrity check. The write was rolled back automatically."
        : "The write committed and the database failed its integrity check. Automatic rollback also failed.",
      {
        status: 500,
        hint: reverted
          ? "Open Backups and create a fresh snapshot. The session is back to its previous state."
          : "Stop using OpenCode, open Backups, and restore the most recent snapshot.",
        details: { sessionId },
      },
    );
  }
  return { dbAfter, quick, rows };
}

function foreignKeyProblems(db: ReturnType<typeof openWrite>): string[] {
  const problems: string[] = [];
  for (const table of ["session_message", "session_part", "instruction_entry", "instruction_state", "project_directory"]) {
    try {
      const rows = db.prepare(`PRAGMA foreign_key_check(${JSON.stringify(table)})`).all() as Record<string, unknown>[];
      for (const row of rows) problems.push(`${table}: ${JSON.stringify(row)}`);
    } catch (error) {
      problems.push(`${table}: ${(error as Error).message}`);
    }
  }
  return problems;
}

function tryRevert(sessionId: string, ops: Op[]): boolean {
  let db: ReturnType<typeof openWrite> | null = null;
  try {
    const inverse = inverseOps(ops);
    db = openWrite();
    db.exec("BEGIN IMMEDIATE");
    applyOps(db, sessionId, inverse);
    const problems = verifyOps(db, sessionId, inverse);
    if (problems.length > 0) throw new Error(problems.join("; "));
    db.exec("COMMIT");
    resetConnections();
    return true;
  } catch {
    try { db?.exec("ROLLBACK"); } catch { /* ignore */ }
    return false;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

async function applyViaSwap(input: {
  paths: Paths;
  config: RecastConfig;
  sessionId: string;
  ops: Op[];
  baseHash: string;
  backup: ApplyResult["backup"];
  onStage: (stage: string, progress: number) => void;
}): Promise<{ dbAfter: string; quick: "ok" | "skipped" | "failed"; rows: number }> {
  const dbPath = input.config.db_path!;
  const started = Date.now();
  const stagePath = `${dbPath}.recast-swap-${started}.db`;
  const oldPath = `${dbPath}.recast-old-${started}`;
  input.onStage("copying database", 52);

  const source = openRead();
  try {
    await source.backup(stagePath);
  } finally {
    try { source.close(); } catch { /* ignore */ }
  }

  let rows = 0;
  try {
    input.onStage("writing staged copy", 62);
    const staged = openWriteTo(stagePath);
    let committed = false;
    try {
      staged.exec("BEGIN IMMEDIATE");
      const currentHash = computeBaseHash(staged, input.sessionId);
      if (input.baseHash && currentHash !== input.baseHash) {
        throw errors.conflict("The session changed while the staged copy was being written.", "Nothing was written to the live database.");
      }
      rows = applyOps(staged, input.sessionId, input.ops).rows;
      const problems = verifyOps(staged, input.sessionId, input.ops);
      if (problems.length > 0) throw new Error(problems.join("; "));
      staged.exec("COMMIT");
      committed = true;
      // Fold the staged WAL into the main file. A renamed database must not
      // leave its committed pages behind in a sidecar with the old name.
      staged.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      if (!committed) {
        try { staged.exec("ROLLBACK"); } catch { /* ignore */ }
      }
      staged.close();
    }

    input.onStage("checking staged copy", 72);
    const checkDb = openReadTo(stagePath);
    try {
      const result = String(checkDb.pragma("quick_check", { simple: true }));
      if (result !== "ok") throw new Error(`staged quick_check: ${result}`);
    } finally {
      checkDb.close();
    }
    const stagedHash = computeBaseHashFromPath(stagePath, input.sessionId);

    input.onStage("verifying no other process holds the database", 80);
    const running = detectProcesses(true);
    if (running.length > 0) {
      throw new AppError("OPENCODE_RUNNING", "OpenCode started while the staged copy was being prepared.", {
        status: 409,
        hint: "Close OpenCode and apply again. The live database was not changed.",
      });
    }
    const lock = probeExclusiveLock(dbPath);
    if (!lock.available) {
      throw new AppError("DB_LOCKED", "The live database is still locked by another process.", {
        status: 409,
        hint: `Close every OpenCode process and retry. ${lock.detail}`,
      });
    }

    const journalPath = writeSwapJournal(input.paths, {
      kind: "swap",
      db_path: dbPath,
      old_path: oldPath,
      stage_path: stagePath,
      state: "swapping",
      started_at: started,
      session_id: input.sessionId,
    });

    input.onStage("swapping database files", 88);
    let movedOld = false;
    try {
      resetConnections();
      if (fs.existsSync(dbPath)) {
        fs.renameSync(dbPath, oldPath);
        movedOld = true;
      }
      // The old WAL must never be applied to the new file.
      removeSidecars(dbPath);
      fs.renameSync(stagePath, dbPath);
      const verification = verifyDatabaseFile(dbPath);
      if (!verification.ok) throw new Error(verification.detail);
      recordIntegrity(verification.detail.includes("quick_check ok") ? "ok" : "unknown");
      resetConnections();
      const afterHash = computeBaseHashCurrent(input.sessionId);
      if (afterHash !== stagedHash) throw new Error("post-swap hash does not match the staged copy");
      clearJournal(journalPath);
      if (movedOld) {
        try { fs.rmSync(oldPath, { force: true }); } catch { /* ignore */ }
      }
      input.onStage("verifying live database", 96);
      return { dbAfter: afterHash, quick: "ok", rows };
    } catch (error) {
      try {
        if (fs.existsSync(dbPath)) fs.rmSync(dbPath, { force: true });
        if (movedOld && fs.existsSync(oldPath)) fs.renameSync(oldPath, dbPath);
        removeSidecars(dbPath);
      } catch {
        // Journal + backup remain the recovery path.
      }
      clearJournal(journalPath);
      resetConnections();
      throw new AppError("SWAP_FAILED", "The file swap failed and the previous database was put back.", {
        status: 500,
        hint: `Safety snapshot: ${input.backup?.path ?? "none created"}. If OpenCode will not start, restore that snapshot from Backups.`,
        details: (error as Error).message,
        cause: error,
      });
    }
  } finally {
    try { fs.rmSync(stagePath, { force: true }); } catch { /* ignore */ }
    for (const suffix of ["-wal", "-shm"]) {
      try { fs.rmSync(`${stagePath}${suffix}`, { force: true }); } catch { /* ignore */ }
    }
  }
}

function openWriteTo(file: string) {
  const db = new Database(file, { fileMustExist: true, timeout: 10000 });
  db.pragma("busy_timeout = 10000");
  db.pragma("foreign_keys = ON");
  return db;
}

function openReadTo(file: string) {
  return new Database(file, { readonly: true, fileMustExist: true, timeout: 5000 });
}

function computeBaseHashFromPath(file: string, sessionId: string): string {
  const db = openReadTo(file);
  try {
    return computeBaseHash(db, sessionId);
  } finally {
    db.close();
  }
}
