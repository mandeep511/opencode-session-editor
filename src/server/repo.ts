import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import type {
  BackupInfo,
  BranchInfo,
  CommitDetail,
  CommitSummary,
  DiffSummary,
  Json,
} from "../shared/types";
import type { Paths } from "./config";

export type RepoDb = Database.Database;

let repo: RepoDb | null = null;
let repoPaths: Paths | null = null;

export function initRepo(paths: Paths): RepoDb {
  if (repo) return repo;
  repoPaths = paths;
  repo = new Database(paths.repoDb);
  repo.pragma("journal_mode = WAL");
  repo.pragma("synchronous = NORMAL");
  repo.pragma("busy_timeout = 5000");
  repo.exec(`
    CREATE TABLE IF NOT EXISTS commits (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      branch TEXT NOT NULL,
      parent_id TEXT,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      applied_at INTEGER,
      mode TEXT,
      backup_id TEXT,
      db_before TEXT,
      db_after TEXT,
      ops_hash TEXT NOT NULL,
      diff_hash TEXT NOT NULL,
      stats_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS commits_session_idx ON commits(session_id, branch, created_at);
    CREATE INDEX IF NOT EXISTS commits_parent_idx ON commits(parent_id);

    CREATE TABLE IF NOT EXISTS refs (
      session_id TEXT NOT NULL,
      branch TEXT NOT NULL,
      head_commit TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, branch)
    );

    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      reason TEXT NOT NULL,
      session_id TEXT,
      commit_id TEXT,
      integrity TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'full'
    );

    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      session_id TEXT,
      detail_json TEXT NOT NULL,
      ok INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return repo;
}

function db(): RepoDb {
  if (!repo) throw new Error("Recast repository is not initialised");
  return repo;
}

function paths(): Paths {
  if (!repoPaths) throw new Error("Recast paths are not initialised");
  return repoPaths;
}

function objectPath(hash: string): string {
  return path.join(paths().objectsDir, hash.slice(0, 2), `${hash}.json.gz`);
}

export function saveObject(value: unknown): string {
  const text = JSON.stringify(value);
  const hash = createHash("sha256").update(text).digest("hex");
  const target = objectPath(hash);
  if (!fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${randomBytes(3).toString("hex")}`;
    fs.writeFileSync(tmp, gzipSync(Buffer.from(text, "utf8"), { level: 6 }));
    fs.renameSync(tmp, target);
  }
  return hash;
}

export function readObject<T = unknown>(hash: string): T {
  const target = objectPath(hash);
  if (!fs.existsSync(target)) {
    throw new Error(`Commit object ${hash.slice(0, 12)} is missing from the object store`);
  }
  return JSON.parse(gunzipSync(fs.readFileSync(target)).toString("utf8")) as T;
}

export interface CreateCommitInput {
  session_id: string;
  branch: string;
  parent_id: string | null;
  kind: CommitSummary["kind"];
  message: string;
  author: string;
  applied_at: number | null;
  mode: CommitSummary["mode"];
  backup_id: string | null;
  db_before: string | null;
  db_after: string | null;
  ops: unknown;
  diff: DiffSummary;
  stats: CommitSummary["stats"];
}

export function createCommit(input: CreateCommitInput): CommitSummary {
  const created_at = Date.now();
  const ops_hash = saveObject(input.ops);
  const diff_hash = saveObject(input.diff);
  const id = `c_${createHash("sha256")
    .update(JSON.stringify({
      s: input.session_id,
      b: input.branch,
      p: input.parent_id,
      o: ops_hash,
      m: input.message,
      t: created_at,
      r: randomBytes(6).toString("hex"),
    }))
    .digest("hex")
    .slice(0, 20)}`;

  db()
    .prepare(
      `INSERT INTO commits
        (id, session_id, branch, parent_id, kind, message, author, created_at, applied_at,
         mode, backup_id, db_before, db_after, ops_hash, diff_hash, stats_json)
       VALUES
        (@id, @session_id, @branch, @parent_id, @kind, @message, @author, @created_at, @applied_at,
         @mode, @backup_id, @db_before, @db_after, @ops_hash, @diff_hash, @stats_json)`,
    )
    .run({
      id,
      session_id: input.session_id,
      branch: input.branch,
      parent_id: input.parent_id,
      kind: input.kind,
      message: input.message,
      author: input.author,
      created_at,
      applied_at: input.applied_at,
      mode: input.mode,
      backup_id: input.backup_id,
      db_before: input.db_before,
      db_after: input.db_after,
      ops_hash,
      diff_hash,
      stats_json: JSON.stringify(input.stats),
    });

  db()
    .prepare(
      `INSERT INTO refs (session_id, branch, head_commit, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id, branch) DO UPDATE SET head_commit = excluded.head_commit, updated_at = excluded.updated_at`,
    )
    .run(input.session_id, input.branch, id, created_at, created_at);

  return {
    id,
    session_id: input.session_id,
    branch: input.branch,
    parent_id: input.parent_id,
    kind: input.kind,
    message: input.message,
    author: input.author,
    created_at,
    applied_at: input.applied_at,
    mode: input.mode,
    backup_id: input.backup_id,
    stats: input.stats,
  };
}

interface CommitRow {
  id: string;
  session_id: string;
  branch: string;
  parent_id: string | null;
  kind: CommitSummary["kind"];
  message: string;
  author: string;
  created_at: number;
  applied_at: number | null;
  mode: CommitSummary["mode"];
  backup_id: string | null;
  db_before: string | null;
  db_after: string | null;
  ops_hash: string;
  diff_hash: string;
  stats_json: string;
}

function toSummary(row: CommitRow): CommitSummary {
  return {
    id: row.id,
    session_id: row.session_id,
    branch: row.branch,
    parent_id: row.parent_id,
    kind: row.kind,
    message: row.message,
    author: row.author,
    created_at: row.created_at,
    applied_at: row.applied_at,
    mode: row.mode,
    backup_id: row.backup_id,
    stats: JSON.parse(row.stats_json) as CommitSummary["stats"],
  };
}

export function listCommits(sessionId: string, limit = 100): CommitSummary[] {
  const rows = db()
    .prepare("SELECT * FROM commits WHERE session_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(sessionId, limit) as CommitRow[];
  return rows.map(toSummary);
}

export function getCommit(id: string): CommitDetail | null {
  const row = db().prepare("SELECT * FROM commits WHERE id = ?").get(id) as CommitRow | undefined;
  if (!row) return null;
  return {
    ...toSummary(row),
    diff: readObject<DiffSummary>(row.diff_hash),
    db_before: row.db_before,
    db_after: row.db_after,
  };
}

export function getCommitOps(id: string): unknown {
  const row = db().prepare("SELECT ops_hash FROM commits WHERE id = ?").get(id) as { ops_hash: string } | undefined;
  if (!row) throw new Error(`Commit ${id} not found`);
  return readObject(row.ops_hash);
}

export function listBranches(sessionId: string): BranchInfo[] {
  const rows = db()
    .prepare("SELECT * FROM refs WHERE session_id = ? ORDER BY updated_at DESC")
    .all(sessionId) as {
      session_id: string; branch: string; head_commit: string | null; created_at: number; updated_at: number;
    }[];
  return rows.map((row) => ({
    name: row.branch,
    session_id: row.session_id,
    head: row.head_commit,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
}

export function getHead(sessionId: string, branch: string): CommitSummary | null {
  const row = db()
    .prepare("SELECT * FROM commits WHERE id = (SELECT head_commit FROM refs WHERE session_id = ? AND branch = ?)")
    .get(sessionId, branch) as CommitRow | undefined;
  return row ? toSummary(row) : null;
}

export function getHeadId(sessionId: string, branch: string): string | null {
  const row = db()
    .prepare("SELECT head_commit FROM refs WHERE session_id = ? AND branch = ?")
    .get(sessionId, branch) as { head_commit: string | null } | undefined;
  return row?.head_commit ?? null;
}

export function ensureBranch(sessionId: string, branch: string): void {
  const at = Date.now();
  db()
    .prepare(
      `INSERT INTO refs (session_id, branch, head_commit, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?) ON CONFLICT(session_id, branch) DO NOTHING`,
    )
    .run(sessionId, branch, at, at);
}

export function setHead(sessionId: string, branch: string, commitId: string | null): void {
  const at = Date.now();
  db()
    .prepare(
      `INSERT INTO refs (session_id, branch, head_commit, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id, branch) DO UPDATE SET head_commit = excluded.head_commit, updated_at = excluded.updated_at`,
    )
    .run(sessionId, branch, commitId, at, at);
}

export function chainTo(sessionId: string, branch: string, targetId: string): CommitSummary[] {
  const chain: CommitSummary[] = [];
  let cursor = getHeadId(sessionId, branch);
  let guard = 0;
  while (cursor && guard < 2000) {
    const row = db().prepare("SELECT * FROM commits WHERE id = ?").get(cursor) as CommitRow | undefined;
    if (!row) break;
    chain.push(toSummary(row));
    if (row.id === targetId) return chain;
    cursor = row.parent_id;
    guard += 1;
  }
  return chain;
}

export interface BackupRow {
  id: string;
  path: string;
  size: number;
  created_at: number;
  reason: string;
  session_id: string | null;
  commit_id: string | null;
  integrity: "ok" | "failed" | "unknown";
  kind: "full" | "session";
}

export function insertBackup(info: BackupInfo): void {
  db()
    .prepare(
      `INSERT INTO backups (id, path, size, created_at, reason, session_id, commit_id, integrity, kind)
       VALUES (@id, @path, @size, @created_at, @reason, @session_id, @commit_id, @integrity, @kind)`,
    )
    .run(info);
}

export function listBackups(limit = 50): BackupInfo[] {
  return db()
    .prepare("SELECT * FROM backups ORDER BY created_at DESC LIMIT ?")
    .all(limit) as BackupInfo[];
}

export function getBackup(id: string): BackupInfo | null {
  return (db().prepare("SELECT * FROM backups WHERE id = ?").get(id) as BackupInfo | undefined) ?? null;
}

export function deleteBackupRow(id: string): void {
  db().prepare("DELETE FROM backups WHERE id = ?").run(id);
}

export function setBackupIntegrity(id: string, integrity: BackupInfo["integrity"]): void {
  db().prepare("UPDATE backups SET integrity = ? WHERE id = ?").run(integrity, id);
}

export function backupsReferenced(): Set<string> {
  const rows = db().prepare("SELECT DISTINCT backup_id FROM commits WHERE backup_id IS NOT NULL").all() as {
    backup_id: string;
  }[];
  return new Set(rows.map((row) => row.backup_id));
}

export function logActivity(kind: string, sessionId: string | null, detail: unknown, ok = true): void {
  db()
    .prepare("INSERT INTO activity (at, kind, session_id, detail_json, ok) VALUES (?, ?, ?, ?, ?)")
    .run(Date.now(), kind, sessionId, JSON.stringify(detail), ok ? 1 : 0);
}

export function listActivity(limit = 50): {
  at: number;
  kind: string;
  session_id: string | null;
  detail: Json;
  ok: boolean;
}[] {
  const rows = db().prepare("SELECT * FROM activity ORDER BY id DESC LIMIT ?").all(limit) as {
    at: number; kind: string; session_id: string | null; detail_json: string; ok: number;
  }[];
  return rows.map((row) => ({
    at: row.at,
    kind: row.kind,
    session_id: row.session_id,
    detail: JSON.parse(row.detail_json) as Json,
    ok: Boolean(row.ok),
  }));
}

export function setMeta(key: string, value: string): void {
  db()
    .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

export function getMeta(key: string): string | null {
  const row = db().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function repoStats(): { commits: number; objects: number; size: number } {
  const commits = (db().prepare("SELECT COUNT(*) AS c FROM commits").get() as { c: number }).c;
  let objects = 0;
  let size = 0;
  const root = paths().objectsDir;
  if (fs.existsSync(root)) {
    for (const prefix of fs.readdirSync(root)) {
      const dir = path.join(root, prefix);
      let entries: string[] = [];
      try { entries = fs.readdirSync(dir); } catch { continue; }
      for (const entry of entries) {
        objects += 1;
        try { size += fs.statSync(path.join(dir, entry)).size; } catch { /* ignore */ }
      }
    }
  }
  return { commits, objects, size };
}
