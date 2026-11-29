import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { BackupInfo } from "../shared/types";
import { formatBytes, type Paths, type RecastConfig } from "./config";
import { AppError, errors } from "./errors";
import { closeConnections, resetConnections } from "./db";
import { detectProcesses } from "./opencode";
import {
  backupsReferenced,
  deleteBackupRow,
  getBackup,
  insertBackup,
  listBackups,
} from "./repo";

export interface BackupOptions {
  reason: string;
  sessionId?: string | null;
  commitId?: string | null;
}

export function diskFree(dir: string): number {
  try {
    const stats = fs.statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return -1;
  }
}

export function assertDiskSpace(paths: Paths, dbPath: string, required: number, label: string): void {
  const free = diskFree(path.dirname(dbPath));
  if (free < 0) return;
  if (free < required) {
    throw new AppError("DISK_FULL", `Not enough free disk space to ${label}.`, {
      status: 507,
      hint: `Recast needs about ${formatBytes(required)} free. The drive has ${formatBytes(free)}. Free space or reduce backup retention in Settings.`,
    });
  }
}

function backupDir(paths: Paths, id: string): string {
  return path.join(paths.backupsDir, id);
}

export async function createBackup(
  paths: Paths,
  config: RecastConfig,
  dbPath: string,
  options: BackupOptions,
): Promise<BackupInfo> {
  const id = `b_${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${randomBytes(3).toString("hex")}`;
  const dir = backupDir(paths, id);
  fs.mkdirSync(dir, { recursive: true });
  const destination = path.join(dir, "opencode.db");
  const size = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;

  // Keep a full database of room for the snapshot plus 10%.
  assertDiskSpace(paths, dbPath, Math.round(size * 1.1) + 64 * 1024 * 1024, "write a safety snapshot");

  let source: Database.Database | null = null;
  try {
    source = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 5000 });
    source.pragma("busy_timeout = 5000");
    await source.backup(destination);
  } catch (error) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw new AppError("BACKUP_FAILED", "The safety snapshot could not be created, so nothing was written.", {
      status: 500,
      hint: "Check free disk space and that the OpenCode database is still readable. Close OpenCode if the file is locked.",
      details: (error as Error).message,
      cause: error,
    });
  } finally {
    try { source?.close(); } catch { /* ignore */ }
  }

  let integrity: BackupInfo["integrity"] = "unknown";
  try {
    const check = new Database(destination, { readonly: true, fileMustExist: true });
    integrity = String(check.pragma("quick_check", { simple: true })) === "ok" ? "ok" : "failed";
    check.close();
  } catch {
    integrity = "failed";
  }

  const info: BackupInfo = {
    id,
    path: destination,
    size: fs.statSync(destination).size,
    created_at: Date.now(),
    reason: options.reason,
    session_id: options.sessionId ?? null,
    commit_id: options.commitId ?? null,
    integrity,
    kind: "full",
  };
  insertBackup(info);
  pruneBackups(paths, config.backup_retention);
  return info;
}

export function pruneBackups(paths: Paths, retention: number): void {
  const all = listBackups(500);
  const referenced = backupsReferenced();
  const keep = new Set<string>();
  all.slice(0, Math.max(1, retention)).forEach((backup) => keep.add(backup.id));
  const latest = all[0]?.id;
  if (latest) keep.add(latest);

  for (const backup of all) {
    if (keep.has(backup.id)) continue;
    if (referenced.has(backup.id)) continue;
    try {
      fs.rmSync(backupDir(paths, backup.id), { recursive: true, force: true });
      deleteBackupRow(backup.id);
    } catch {
      // Leave it; the next maintenance pass can retry.
    }
  }

  // Remove orphan folders with no row so the directory does not grow forever.
  try {
    const known = new Set(listBackups(500).map((backup) => backup.id));
    for (const entry of fs.readdirSync(paths.backupsDir)) {
      if (entry.startsWith("b_") && !known.has(entry)) {
        fs.rmSync(path.join(paths.backupsDir, entry), { recursive: true, force: true });
      }
    }
  } catch {
    // ignore
  }
}

export function verifyDatabaseFile(file: string): { ok: boolean; detail: string } {
  if (!fs.existsSync(file)) return { ok: false, detail: "File is missing" };
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const check = String(db.pragma("quick_check", { simple: true }));
    if (check !== "ok") return { ok: false, detail: `quick_check: ${check}` };
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((row) => row.name),
    );
    for (const table of ["session_v2", "session_message", "session_part", "project"]) {
      if (!tables.has(table)) return { ok: false, detail: `missing table ${table}` };
    }
    const count = (db.prepare("SELECT COUNT(*) AS c FROM session_v2").get() as { c: number }).c;
    if (count <= 0) return { ok: false, detail: "database has no sessions" };
    return { ok: true, detail: `${count} sessions, quick_check ok` };
  } catch (error) {
    return { ok: false, detail: (error as Error).message };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

export function probeExclusiveLock(dbPath: string): { available: boolean; detail: string } {
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { fileMustExist: true, timeout: 400 });
    db.pragma("busy_timeout = 400");
    db.prepare("BEGIN IMMEDIATE").run();
    db.prepare("ROLLBACK").run();
    return { available: true, detail: "No other writer held the database" };
  } catch (error) {
    return { available: false, detail: (error as Error).message };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

export interface RestoreOutcome {
  restored_from: BackupInfo;
  safety_backup: BackupInfo;
  duration_ms: number;
}

/**
 * Restore is deliberately the most restricted operation in Recast. It requires
 * OpenCode to be closed, takes a safety snapshot first, and writes a journal so
 * a crash mid-swap can be recovered on the next launch.
 */
export async function restoreBackup(
  paths: Paths,
  config: RecastConfig,
  dbPath: string,
  backupId: string,
  confirmation: string,
): Promise<RestoreOutcome> {
  if (confirmation !== "RESTORE") {
    throw errors.badRequest('Type RESTORE to confirm this restore.', "The confirmation field must contain RESTORE exactly.");
  }
  const backup = getBackup(backupId);
  if (!backup) throw errors.notFound(`Backup ${backupId}`);
  const verification = verifyDatabaseFile(backup.path);
  if (!verification.ok) {
    throw new AppError("BACKUP_INVALID", "That backup failed its integrity check and will not be restored.", {
      status: 422,
      hint: "Pick a backup marked okay, or restore an older one.",
      details: verification.detail,
    });
  }

  const running = detectProcesses(true);
  if (running.length > 0) {
    throw new AppError("OPENCODE_RUNNING", "Close OpenCode before restoring a database backup.", {
      status: 409,
      hint: `OpenCode is still running (${running.map((p) => p.name).join(", ")}). Quit it, then retry. Recast will not swap a database file that another process has open.`,
    });
  }
  const lock = probeExclusiveLock(dbPath);
  if (!lock.available) {
    throw new AppError("DB_LOCKED", "The OpenCode database is still locked by another process.", {
      status: 409,
      hint: "Quit OpenCode (including its CLI and background processes), then retry the restore.",
      details: lock.detail,
    });
  }

  const started = Date.now();
  const safety = await createBackup(paths, config, dbPath, { reason: "before restore" });
  const journalPath = path.join(paths.journalDir, `restore-${Date.now()}.json`);
  const oldPath = `${dbPath}.recast-old-${Date.now()}`;
  const journal = {
    kind: "restore",
    db_path: dbPath,
    backup_id: backup.id,
    backup_path: backup.path,
    safety_id: safety.id,
    safety_path: safety.path,
    old_path: oldPath,
    state: "prepared",
    started_at: started,
  };
  const writeJournal = (state: string): void => {
    journal.state = state;
    fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2), "utf8");
  };

  writeJournal("prepared");
  closeConnections();
  let movedOld = false;
  try {
    writeJournal("swapping");
    if (fs.existsSync(dbPath)) {
      fs.renameSync(dbPath, oldPath);
      movedOld = true;
    }
    const staging = `${dbPath}.recast-new-${Date.now()}`;
    fs.copyFileSync(backup.path, staging);
    fs.renameSync(staging, dbPath);
    // The WAL and SHM belong to the old database file. Applying them to the
    // restored file is a classic corruption path, so they are removed here.
    for (const suffix of ["-wal", "-shm"]) {
      try { fs.rmSync(`${dbPath}${suffix}`, { force: true }); } catch { /* ignore */ }
    }
    const after = verifyDatabaseFile(dbPath);
    if (!after.ok) throw new Error(`Restored database failed verification: ${after.detail}`);
    writeJournal("done");
    if (movedOld) {
      try { fs.rmSync(oldPath, { force: true }); } catch { /* ignore */ }
    }
    try { fs.rmSync(journalPath, { force: true }); } catch { /* ignore */ }
    resetConnections();
    return { restored_from: backup, safety_backup: safety, duration_ms: Date.now() - started };
  } catch (error) {
    writeJournal("failed");
    // Best effort rollback to the pre-restore database.
    try {
      if (fs.existsSync(dbPath)) fs.rmSync(dbPath, { force: true });
      if (movedOld && fs.existsSync(oldPath)) fs.renameSync(oldPath, dbPath);
      for (const suffix of ["-wal", "-shm"]) {
        try { fs.rmSync(`${dbPath}${suffix}`, { force: true }); } catch { /* ignore */ }
      }
    } catch {
      // If rollback itself fails, the safety snapshot plus the journal are the
      // recovery path; surface both paths to the user.
    }
    resetConnections();
    throw new AppError("RESTORE_FAILED", "The restore did not complete. The previous database was put back where possible.", {
      status: 500,
      hint: `Safety snapshot: ${safety.path}. If OpenCode fails to start, copy that file over ${dbPath} and delete ${dbPath}-wal and ${dbPath}-shm.`,
      details: (error as Error).message,
      cause: error,
    });
  }
}
