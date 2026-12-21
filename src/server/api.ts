import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type {
  ApplyOptions,
  Draft,
  HealthReport,
  RecoveryReport,
  SchemaReport,
  ServerStatus,
} from "../shared/types";
import {
  APP_VERSION,
  defaultDataDir,
  publicConfig,
  writeConfig,
  type Paths,
  type RecastConfig,
} from "./config";
import { AppError, errors, messageOf } from "./errors";
import {
  countRows,
  fileStats,
  inspectSchema,
  invalidateBaseHash,
  journalMode,
  listProjects,
  listSessions,
  peekIntegrity,
  quickCheck,
  resetConnections,
  searchMessages,
  setDbPath,
  readMessagesPage,
  readMessageOffset,
} from "./db";
import { buildManifest, readSessionActivity, validateDraft } from "./session";
import { draftSchema } from "./draft";
import { applyDraft, restoreCommit } from "./apply";
import { startApplyJob, getJob, activeJobId } from "./jobs";
import {
  chainTo,
  ensureBranch,
  getCommit,
  listActivity,
  listBackups,
  listBranches,
  listCommits,
  logActivity,
  repoStats,
  setHead,
} from "./repo";
import { createBackup, diskFree, restoreBackup, verifyDatabaseFile } from "./backup";
import { detectProcesses, scheduleRestart } from "./opencode";
import { agentProcesses } from "./agents/processes";
import { recoverPendingSwap } from "./journal";
import { DEFAULT_PORT } from "./config";
import type { AgentApplyRequest } from "../shared/agents";
import { agentContext, buildAgents, invalidateAgentsCache } from "./agents";
import { applyClaude, readClaudeSession, listClaudeSessions } from "./agents/claude";
import { applyCodex, readCodexSession, listCodexSessions } from "./agents/codex";
import { createFileBackup, listAgentBackups, readManifest, restoreFileBackup } from "./agents/backup";
import { agentPaths } from "./agents/paths";

export interface ApiContext {
  paths: Paths;
  config: RecastConfig;
  token: string;
  port: number;
  startedAt: number;
  recovery: RecoveryReport | null;
  openingDb: string;
  openBrowser: boolean;
  /** Opt-in LAN mode: bind beyond loopback and allow private-network origins. */
  lan: boolean;
}

const applyOptionsSchema = z.object({
  mode: z.enum(["auto", "live", "swap"]).optional(),
  backup_policy: z.enum(["every-apply", "daily", "destructive", "never"]).optional(),
  allow_warnings: z.boolean().optional(),
  allow_busy: z.boolean().optional(),
  touch_session: z.boolean().optional(),
  verify_integrity: z.boolean().optional(),
  confirmation: z.string().max(40).optional(),
}).strict();

const applyBodySchema = z.object({
  session_id: z.string().max(200),
  base_hash: z.string().min(1).max(200),
  message: z.string().max(2000),
  branch: z.string().max(80),
  draft: draftSchema,
  options: applyOptionsSchema.optional(),
}).strict();

const agentIdSchema = z.enum(["claude", "codex"]);
const agentApplySchema = z.object({
  base_hash: z.string().min(1).max(200),
  title: z.string().max(500).nullable().optional(),
  edits: z.array(z.object({
    message_id: z.string().min(1).max(500),
    part_id: z.string().min(1).max(100),
    value: z.string().max(2_000_000),
  }).strict()).max(2000),
  allow_running: z.boolean().optional(),
  confirmation: z.string().max(200).optional(),
  message: z.string().max(2000).optional(),
}).strict();

const STATUS_TTL_MS = 1500;
let statusCache: { at: number; value: ServerStatus } | null = null;
let healthCache: { at: number; deep: boolean; value: HealthReport } | null = null;

/** Drops the short-lived status cache after anything that can change health. */
export function invalidateStatusCache(): void {
  statusCache = null;
  healthCache = null;
}

async function cachedStatus(ctx: ApiContext): Promise<ServerStatus> {
  const now = Date.now();
  if (statusCache && now - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  const value = await buildStatus(ctx);
  statusCache = { at: now, value };
  return value;
}

async function cachedHealth(ctx: ApiContext, deep: boolean): Promise<HealthReport> {
  const now = Date.now();
  if (healthCache && healthCache.deep === deep && now - healthCache.at < STATUS_TTL_MS) return healthCache.value;
  const value = await buildHealth(ctx, deep);
  healthCache = { at: now, deep, value };
  return value;
}

export function createApi(ctx: ApiContext): express.Router {
  const router = express.Router();

  router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.path === "/token") return next();
    const origin = req.get("origin");
    if (origin && !isLocalOrigin(origin, ctx.lan)) {
      return next(new AppError("ORIGIN_BLOCKED", "Requests from this origin are not allowed.", { status: 403 }));
    }
    if (req.get("x-recast-token") !== ctx.token) {
      return next(new AppError("UNAUTHORIZED", "Recast token missing or invalid.", {
        status: 401,
        hint: "Reload the page. The token is regenerated every time the server restarts.",
      }));
    }
    next();
  });

  router.get("/token", (req, res, next) => {
    const origin = req.get("origin");
    if (origin && !isLocalOrigin(origin, ctx.lan)) {
      return next(new AppError("ORIGIN_BLOCKED", "Requests from this origin are not allowed.", { status: 403 }));
    }
    res.json({ token: ctx.token });
  });

  router.get("/status", asyncHandler(async (_req, res) => {
    res.json(await cachedStatus(ctx));
  }));

  router.get("/health", asyncHandler(async (req, res) => {
    res.json(await cachedHealth(ctx, req.query.deep === "1"));
  }));

  router.get("/agents", asyncHandler(async (_req, res) => {
    res.json(buildAgents({ paths: ctx.paths, dbPath: ctx.config.db_path! }));
  }));

  router.get("/agents/:agent/sessions", asyncHandler(async (req, res) => {
    const agent = agentIdSchema.parse(req.params.agent);
    const query = queryText(req.query.q).slice(0, 300);
    const sessions = agent === "claude"
      ? listClaudeSessions(agentContext("claude", ctx.paths), query)
      : listCodexSessions(agentContext("codex", ctx.paths), query);
    res.json({ agent, sessions, scanned_at: Date.now() });
  }));

  router.get("/agents/:agent/sessions/:id", asyncHandler(async (req, res) => {
    const agent = agentIdSchema.parse(req.params.agent);
    const id = requireAgentSessionId(req.params.id);
    const limit = clampInt(req.query.limit, 300, 1, 500);
    const offsetRaw = req.query.offset === undefined ? null : clampInt(req.query.offset, 0, 0, 1_000_000);
    const detail = agent === "claude"
      ? readClaudeSession(agentContext("claude", ctx.paths), id, { offset: offsetRaw, limit })
      : readCodexSession(agentContext("codex", ctx.paths), id, { offset: offsetRaw, limit });
    if (!detail) throw errors.notFound(`That ${agent === "claude" ? "Claude Code" : "Codex"} session`);
    res.json(detail);
  }));

  router.post("/agents/:agent/sessions/:id/apply", asyncHandler(async (req, res) => {
    const agent = agentIdSchema.parse(req.params.agent);
    const id = requireAgentSessionId(req.params.id);
    const body = agentApplySchema.parse(req.body);
    const request: AgentApplyRequest = {
      base_hash: body.base_hash,
      title: body.title,
      edits: body.edits,
      allow_running: Boolean(body.allow_running),
      confirmation: body.confirmation,
      message: body.message,
    };
    try {
      const result = agent === "claude"
        ? applyClaude(agentContext("claude", ctx.paths), id, request)
        : await applyCodex(agentContext("codex", ctx.paths), id, request);
      invalidateAgentsCache();
      res.json(result);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "AGENT_CONFLICT") {
        throw new AppError(code, messageOf(error), { status: 409, hint: (error as { hint?: string }).hint });
      }
      if (code === "AGENT_BUSY") {
        throw new AppError(code, messageOf(error), { status: 409, hint: (error as { hint?: string }).hint });
      }
      if (code === "NO_CHANGES" || code === "EMPTY_EDIT") {
        throw new AppError(code, messageOf(error), { status: 400 });
      }
      if (code === "NOT_FOUND") {
        throw new AppError(code, messageOf(error), { status: 404 });
      }
      if (code === "VERIFY_FAILED") {
        throw new AppError(code, messageOf(error), { status: 500, hint: (error as { hint?: string }).hint });
      }
      throw error;
    }
  }));

  router.get("/agents/backups", asyncHandler(async (req, res) => {
    const agent = req.query.agent ? agentIdSchema.parse(req.query.agent) : undefined;
    const session = queryText(req.query.session_id) || undefined;
    res.json({
      backups: listAgentBackups(ctx.paths.backupsDir, agent, session),
      dir: `${ctx.paths.backupsDir}/agents`,
    });
  }));

  router.post("/agents/backups/restore", asyncHandler(async (req, res) => {
    const body = z.object({ id: z.string().min(1).max(1000), allow_running: z.boolean().optional() }).strict().parse(req.body);
    const found = readManifest(ctx.paths.backupsDir, body.id);
    if (!found) throw new AppError("BACKUP_NOT_FOUND", "That backup is missing or unreadable.", { status: 404 });
    const agentPathsValue = agentPaths();
    const roots = [
      agentPathsValue.claudeHome,
      agentPathsValue.codexHome,
      ...agentPathsValue.claudeDesktop,
      ...agentPathsValue.codexDesktop,
    ].map((root) => path.resolve(root));
    const inside = (file: string): boolean => {
      const resolved = path.resolve(file);
      const normalized = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      return roots.some((root) => {
        const base = process.platform === "win32" ? root.toLowerCase() : root;
        return normalized === base || normalized.startsWith(`${base}${path.sep}`);
      });
    };
    if (!found.manifest.files.every((file) => inside(file.source))) {
      throw new AppError("BACKUP_UNSAFE", "This backup points outside the known agent stores.", {
        status: 400,
        hint: "Reject it. A genuine Recast backup only restores files under the detected agent data folders.",
      });
    }
    if (agentProcesses()[found.manifest.agent].length > 0 && !body.allow_running) {
      throw new AppError("AGENT_BUSY", "That agent is running.", {
        status: 409,
        hint: "Quit it first, or confirm the restore after reading the warning.",
      });
    }
    const files = found.manifest.files.map((file) => ({ source: file.source, name: path.basename(file.name) }));
    const safety = createFileBackup({
      backupsRoot: ctx.paths.backupsDir,
      agent: found.manifest.agent,
      sessionId: found.manifest.session_id,
      reason: "before restore",
      files,
    });
    const result = await restoreFileBackup(ctx.paths.backupsDir, body.id);
    invalidateAgentsCache();
    res.json({ restored: result.restored, safety, entries: result.entries });
  }));

  router.get("/sessions", asyncHandler(async (req, res) => {
    const query = queryText(req.query.q).slice(0, 300);
    res.json({ sessions: listSessions(query) });
  }));

  router.get("/projects", asyncHandler(async (_req, res) => {
    res.json({ projects: listProjects() });
  }));

  router.get("/session/:id", asyncHandler(async (req, res) => {
    res.json(buildManifest(requireSessionId(req.params.id), ctx.config.default_branch));
  }));

  router.get("/session/:id/activity", asyncHandler(async (req, res) => {
    res.json(readSessionActivity(requireSessionId(req.params.id)));
  }));

  router.get("/session/:id/messages", asyncHandler(async (req, res) => {
    const sessionId = requireSessionId(req.params.id);
    const offset = clampInt(req.query.offset, 0, 0, 200_000);
    const limit = clampInt(req.query.limit, 60, 1, 200);
    res.json({ ...readMessagesPage(sessionId, offset, limit), offset, limit });
  }));

  router.get("/session/:id/locate", asyncHandler(async (req, res) => {
    const sessionId = requireSessionId(req.params.id);
    const messageId = queryText(req.query.message_id);
    if (!messageId) throw errors.badRequest("A message_id is required.");
    const offset = readMessageOffset(sessionId, messageId);
    if (offset === null) throw errors.notFound(`Message ${messageId}`);
    res.json({ offset });
  }));

  router.get("/session/:id/search", asyncHandler(async (req, res) => {
    const sessionId = requireSessionId(req.params.id);
    const query = queryText(req.query.q).trim();
    if (query.length < 2) throw errors.badRequest("Search needs at least two characters.");
    res.json({ messages: searchMessages(sessionId, query) });
  }));

  router.post("/validate", asyncHandler(async (req, res) => {
    const body = z.object({
      session_id: z.string().max(200),
      base_hash: z.string().min(1).max(200),
      draft: draftSchema,
      touch_session: z.boolean().optional(),
    }).strict().parse(req.body);
    res.json(validateDraft({
      sessionId: requireSessionId(body.session_id),
      draft: body.draft as Draft,
      baseHash: body.base_hash,
      touchSession: Boolean(body.touch_session),
    }));
  }));

  router.post("/apply", asyncHandler(async (req, res) => {
    const body = applyBodySchema.parse(req.body);
    const options: ApplyOptions = {
      mode: body.options?.mode ?? "auto",
      backup_policy: body.options?.backup_policy ?? ctx.config.backup_policy,
      allow_warnings: Boolean(body.options?.allow_warnings),
      allow_busy: Boolean(body.options?.allow_busy),
      touch_session: Boolean(body.options?.touch_session),
      verify_integrity: body.options?.verify_integrity ?? true,
      confirmation: body.options?.confirmation ?? "",
    };
    if (options.mode === "auto" && activeJobId()) {
      throw new AppError("WRITE_IN_PROGRESS", "Another write is already running.", {
        status: 409,
        hint: "Wait for the current apply to finish.",
        details: { job_id: activeJobId() },
      });
    }
    requireSessionId(body.session_id);
    const job = startApplyJob(async (report) => {
      invalidateStatusCache();
      try {
        const result = await applyDraft(
          {
            sessionId: body.session_id,
            draft: body.draft as Draft,
            baseHash: body.base_hash,
            message: body.message,
            branch: body.branch,
            options,
          },
          { paths: ctx.paths, config: ctx.config, onStage: report },
        );
        if (result.backup) {
          logActivity("backup", body.session_id, { backup: result.backup.id, size: result.backup.size });
        }
        return result;
      } finally {
        invalidateBaseHash(body.session_id);
        invalidateStatusCache();
      }
    });
    res.status(202).json({ job_id: job.id, job });
  }));

  router.get("/jobs/:id", asyncHandler(async (req, res) => {
    const job = getJob(String(req.params.id));
    if (!job) throw errors.notFound(`Job ${req.params.id}`);
    res.json(job);
  }));

  router.get("/session/:id/history", asyncHandler(async (req, res) => {
    const sessionId = requireSessionId(req.params.id);
    const limit = clampInt(req.query.limit, 100, 1, 500);
    res.json({
      commits: listCommits(sessionId, limit),
      branches: listBranches(sessionId),
      head: activeJobId() ? null : listCommits(sessionId, 1)[0] ?? null,
    });
  }));

  router.get("/commits/:id", asyncHandler(async (req, res) => {
    const commit = getCommit(String(req.params.id));
    if (!commit) throw errors.notFound(`Commit ${req.params.id}`);
    res.json(commit);
  }));

  router.post("/session/:id/restore-commit", asyncHandler(async (req, res) => {
    const body = z.object({
      commit_id: z.string().max(120),
      branch: z.string().max(80).default(ctx.config.default_branch),
      message: z.string().max(2000).default(""),
      options: applyOptionsSchema.optional(),
    }).strict().parse(req.body);
    const sessionId = requireSessionId(req.params.id);
    const result = await restoreCommit(
      {
        sessionId,
        commitId: body.commit_id,
        branch: body.branch,
        message: body.message,
        options: {
          mode: body.options?.mode ?? "auto",
          backup_policy: body.options?.backup_policy ?? ctx.config.backup_policy,
          allow_warnings: true,
          allow_busy: Boolean(body.options?.allow_busy),
          touch_session: false,
          verify_integrity: body.options?.verify_integrity ?? true,
          confirmation: body.options?.confirmation ?? "",
        },
      },
      { paths: ctx.paths, config: ctx.config },
    );
    invalidateBaseHash(sessionId);
    invalidateStatusCache();
    res.json(result);
  }));

  router.get("/session/:id/chain", asyncHandler(async (req, res) => {
    const sessionId = requireSessionId(req.params.id);
    const branch = queryText(req.query.branch, ctx.config.default_branch);
    const target = queryText(req.query.target);
    res.json({ commits: chainTo(sessionId, branch, target) });
  }));

  router.post("/session/:id/branches", asyncHandler(async (req, res) => {
    const body = z.object({
      name: z.string().min(1).max(80),
      from_commit: z.string().max(120).nullable().optional(),
    }).strict().parse(req.body);
    const sessionId = requireSessionId(req.params.id);
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(body.name)) {
      throw errors.badRequest("Branch name is not valid.", "Use letters, digits, dots, dashes and slashes.");
    }
    ensureBranch(sessionId, body.name);
    if (body.from_commit) {
      const commit = getCommit(body.from_commit);
      if (!commit || commit.session_id !== sessionId) throw errors.notFound(`Commit ${body.from_commit}`);
      setHead(sessionId, body.name, body.from_commit);
    }
    logActivity("branch", sessionId, { name: body.name, from: body.from_commit ?? null });
    res.json({ branches: listBranches(sessionId) });
  }));

  router.get("/backups", asyncHandler(async (_req, res) => {
    res.json({
      backups: listBackups(100),
      stats: repoStats(),
      backups_dir: ctx.paths.backupsDir,
    });
  }));

  router.post("/backups", asyncHandler(async (req, res) => {
    const body = z.object({ reason: z.string().max(300).optional() }).strict().parse(req.body ?? {});
    const info = await createBackup(ctx.paths, ctx.config, ctx.config.db_path!, {
      reason: body.reason ?? "manual snapshot",
    });
    logActivity("backup", null, { backup: info.id, size: info.size });
    invalidateStatusCache();
    res.json(info);
  }));

  router.post("/backups/:id/restore", asyncHandler(async (req, res) => {
    const body = z.object({ confirmation: z.string().max(40) }).strict().parse(req.body);
    const result = await restoreBackup(
      ctx.paths,
      ctx.config,
      ctx.config.db_path!,
      String(req.params.id),
      body.confirmation,
    );
    logActivity("restore-backup", null, { from: result.restored_from.id, safety: result.safety_backup.id });
    invalidateStatusCache();
    invalidateBaseHash();
    res.json(result);
  }));

  router.get("/activity", asyncHandler(async (_req, res) => {
    res.json({ activity: listActivity(60) });
  }));

  router.post("/opencode/restart", asyncHandler(async (req, res) => {
    const body = z.object({ confirmation: z.string().max(40) }).strict().parse(req.body);
    if (body.confirmation !== "RESTART") {
      throw errors.badRequest('Type RESTART to confirm.', "The confirmation field must contain RESTART exactly.");
    }
    const result = scheduleRestart();
    logActivity("restart-opencode", null, { executable: result.executable, layout: result.layout });
    res.json({
      scheduled: true,
      executable: result.executable,
      layout: result.layout,
      message: "OpenCode will close in about a second and reopen. This window will disconnect.",
    });
  }));

  router.get("/config", asyncHandler(async (_req, res) => {
    res.json({ config: publicConfig(ctx.config), data_dir: ctx.paths.dataDir });
  }));

  router.put("/config", asyncHandler(async (req, res) => {
    const body = z.object({
      db_path: z.string().min(1).max(2000).optional(),
      author: z.string().min(1).max(120).optional(),
      backup_policy: z.enum(["every-apply", "daily", "destructive", "never"]).optional(),
      backup_retention: z.number().int().min(1).max(100).optional(),
      swap_allowed: z.boolean().optional(),
      require_integrity_check: z.boolean().optional(),
      default_branch: z.string().min(1).max(80).optional(),
    }).strict().parse(req.body);

    if (body.db_path && body.db_path !== ctx.config.db_path) {
      const next = path.resolve(body.db_path);
      if (!fs.existsSync(next)) {
        throw new AppError("DB_NOT_FOUND", "No file exists at that path.", {
          status: 404,
          hint: "Start OpenCode once so it creates opencode.db, or pick the correct file. Recast will not create a new database by accident.",
        });
      }
      const verification = verifyDatabaseFile(next);
      if (!verification.ok) {
        throw new AppError("NOT_A_DATABASE", "That file is not a usable OpenCode database.", {
          status: 422,
          hint: "Choose the opencode.db file inside .local/share/opencode.",
          details: verification.detail,
        });
      }
      resetConnections();
      ctx.config.db_path = next;
      ctx.openingDb = next;
      setDbPath(next);
      const report = recoverPendingSwap(ctx.paths, next);
      if (report) ctx.recovery = report;
    }
    if (body.author !== undefined) ctx.config.author = body.author;
    if (body.backup_policy !== undefined) ctx.config.backup_policy = body.backup_policy;
    if (body.backup_retention !== undefined) ctx.config.backup_retention = body.backup_retention;
    if (body.swap_allowed !== undefined) ctx.config.swap_allowed = body.swap_allowed;
    if (body.require_integrity_check !== undefined) ctx.config.require_integrity_check = body.require_integrity_check;
    if (body.default_branch !== undefined) ctx.config.default_branch = body.default_branch;
    writeConfig(ctx.paths, ctx.config);
    invalidateStatusCache();
    invalidateBaseHash();
    res.json({ config: publicConfig(ctx.config) });
  }));

  router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof z.ZodError) {
      const issues = error.issues.map((entry) => ({
        path: entry.path.join("."),
        message: entry.message,
      }));
      res.status(400).json({
        error: {
          code: "INVALID_REQUEST",
          message: "The request did not match the expected shape.",
          hint: "Reload the page if this keeps happening; the client and server may be out of sync.",
          details: issues,
        },
      });
      return;
    }
    if (error instanceof AppError) {
      res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          hint: error.hint,
          details: error.details,
        },
      });
      return;
    }
    console.error("[recast] unhandled request error", error);
    res.status(500).json({
      error: {
        code: "INTERNAL",
        message: "Recast hit an unexpected error.",
        hint: "Nothing may have been written. Check Backups and the session before retrying.",
        details: messageOf(error),
      },
    });
  });

  return router;
}

export function requireSessionId(value: string | undefined): string {
  const id = value ?? "";
  if (!/^ses_[A-Za-z0-9]+$/.test(id)) {
    throw errors.badRequest("Session id is not valid.", "Reload the session list.");
  }
  return id;
}

export function requireAgentSessionId(value: string | undefined): string {
  const id = value ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(id)) {
    throw errors.badRequest("Agent session id is not valid.", "Reload the session list.");
  }
  return id;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254)
  );
}

function isPrivateIpv6(hostname: string): boolean {
  const value = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (value === "::1") return true;
  if (value.startsWith("::ffff:")) return isPrivateIpv4(value.slice(7));
  const first = value.split(":")[0] ?? "";
  // fc00::/7 unique local and fe80::/10 link-local.
  return /^f[cd][0-9a-f]{0,2}$/.test(first) || /^fe[89ab][0-9a-f]?$/.test(first);
}

export function isLocalOrigin(origin: string, allowLan = false): boolean {
  try {
    const url = new URL(origin);
    const hostname = url.hostname.toLowerCase();
    if (hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]") return true;
    if (!allowLan) return false;
    if (isPrivateIpv4(hostname) || isPrivateIpv6(hostname)) return true;
    // Local machine names and mDNS names are also same-LAN origins.
    return hostname === os.hostname().toLowerCase() || hostname.endsWith(".local");
  } catch {
    return false;
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

/** Express query values may be arrays or objects; accept only a single string. */
function queryText(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}

function safeSchema(): SchemaReport {
  try {
    return inspectSchema();
  } catch {
    return {
      compatible: false,
      fingerprint: "",
      opencode_version: null,
      missing_tables: ["session_v2", "session_message", "session_part", "project"],
      missing_columns: [],
      extra_columns: [],
      checked_at: Date.now(),
    };
  }
}

export async function buildHealth(ctx: ApiContext, deep = false): Promise<HealthReport> {
  const dbPath = ctx.config.db_path!;
  const exists = fs.existsSync(dbPath);
  const stats = fileStats(dbPath);
  let schema = safeSchema();
  if (!exists) schema = safeSchema();
  let sessions = 0;
  let projects = 0;
  if (exists && schema.compatible) {
    try {
      const counts = countRows();
      sessions = counts.sessions;
      projects = counts.projects;
    } catch {
      // counts are informational
    }
  }
  const backups = listBackups(1);
  const processes = detectProcesses();
  let writable = false;
  try {
    fs.accessSync(dbPath, fs.constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }
  return {
    db_path: dbPath,
    db_exists: exists,
    db_size: stats.db,
    wal_size: stats.wal,
    shm_size: stats.shm,
    writable,
    journal_mode: exists ? journalMode() : "unknown",
    integrity: exists ? (deep ? quickCheck(true) : peekIntegrity()) : "unknown",
    schema,
    sessions,
    projects,
    opencode_running: processes.length > 0,
    opencode_processes: processes,
    backup_available: backups.length > 0,
    latest_backup: backups[0] ?? null,
    disk_free: diskFree(path.dirname(dbPath)),
    disk_required: Math.round(stats.db * 1.2) + 64 * 1024 * 1024,
    recovery_pending: Boolean(ctx.recovery?.needed && !ctx.recovery.recovered),
    version: schema.opencode_version,
  };
}

export async function buildStatus(ctx: ApiContext): Promise<ServerStatus> {
  const health = await buildHealth(ctx, false);
  return {
    app: "recast",
    version: APP_VERSION,
    read_only: false,
    data_dir: ctx.paths.dataDir,
    db_path: ctx.config.db_path!,
    port: ctx.port,
    started_at: ctx.startedAt,
    schema: health.schema,
    health,
    config: publicConfig(ctx.config),
    recovery: ctx.recovery,
  };
}

export function defaultContext(): ApiContext {
  return {
    paths: {
      dataDir: defaultDataDir(),
      repoDb: "",
      objectsDir: "",
      backupsDir: "",
      journalDir: "",
      logsDir: "",
      configFile: "",
      opencodeDb: "",
    },
    config: {
      db_path: "",
      author: "",
      backup_policy: "every-apply",
      backup_retention: 8,
      swap_allowed: true,
      require_integrity_check: true,
      default_branch: "main",
      port: DEFAULT_PORT,
    },
    token: "",
    port: 0,
    startedAt: Date.now(),
    recovery: null,
    openingDb: "",
    openBrowser: false,
    lan: false,
  };
}

