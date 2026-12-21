import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type {
  InstructionEntry,
  InstructionState,
  Instructions,
  Issue,
  Json,
  MessageDetail,
  MessageSummary,
  Part,
  Project,
  ProjectDirectory,
  Session,
  SessionListItem,
  SchemaReport,
} from "../shared/types";
import { AppError, errors } from "./errors";

export type SqliteDb = Database.Database;

const JSON_SESSION_FIELDS = ["metadata", "summary_diffs", "revert", "permission", "model"] as const;
const JSON_PROJECT_FIELDS = ["sandboxes", "commands"] as const;

const SESSION_COLUMNS: (keyof Session)[] = [
  "id", "project_id", "workspace_id", "parent_id", "fork_session_id", "fork_boundary",
  "slug", "directory", "path", "title", "version", "share_url", "summary_additions",
  "summary_deletions", "summary_files", "summary_diffs", "metadata", "cost",
  "tokens_input", "tokens_output", "tokens_reasoning", "tokens_cache_read",
  "tokens_cache_write", "revert", "permission", "agent", "model", "time_created",
  "time_updated", "time_busy", "time_idle", "time_viewed", "idle_outcome",
  "time_compacting", "time_archived", "time_suspended", "resume_attempts",
];

const PROJECT_COLUMNS: (keyof Project)[] = [
  "id", "worktree", "vcs", "name", "icon_url", "icon_url_override", "icon_color",
  "time_created", "time_updated", "time_initialized", "time_active", "time_archived",
  "sandboxes", "commands",
];

const MESSAGE_COLUMNS = ["id", "session_id", "type", "seq", "time_created", "time_updated", "data"] as const;
const PART_COLUMNS = ["message_id", "session_id", "ordinal", "type", "call_id", "time_created", "time_updated", "data"] as const;

const REQUIRED: Record<string, string[]> = {
  session_v2: ["id", "project_id", "slug", "directory", "version", "time_created", "time_updated"],
  session_message: ["id", "session_id", "type", "seq", "time_created", "time_updated", "data"],
  session_part: ["message_id", "session_id", "ordinal", "type", "time_created", "time_updated", "data"],
  instruction_entry: ["session_id", "key", "removed", "time_created", "time_updated"],
  instruction_state: ["session_id", "epoch_start", "through_seq", "initial_values", "current_values"],
  project: ["id", "worktree", "time_created", "time_updated"],
  project_directory: ["project_id", "directory", "time_created"],
};

const KNOWN: Record<string, string[]> = {
  session_v2: SESSION_COLUMNS,
  project: PROJECT_COLUMNS,
  session_message: [...MESSAGE_COLUMNS],
  session_part: [...PART_COLUMNS],
  instruction_entry: ["session_id", "key", "value", "removed", "time_created", "time_updated"],
  instruction_state: ["session_id", "epoch_start", "through_seq", "initial_values", "current_values"],
  project_directory: ["project_id", "directory", "type", "strategy", "time_created"],
};

export interface DbContext {
  dbPath: string;
  schema: SchemaReport;
  present: Record<string, Set<string>>;
}

let ctx: DbContext | null = null;
let readDb: SqliteDb | null = null;
let schemaAt = 0;
let integrityCache: { at: number; value: "ok" | "failed" | "unknown" } = { at: 0, value: "unknown" };
const statementCache = new Map<string, Database.Statement>();
const hashCache = new Map<string, { at: number; value: string; dataVersion: number }>();
const HASH_CACHE_LIMIT = 256;

export function getDbContext(): DbContext {
  if (!ctx) throw new AppError("DB_NOT_READY", "The OpenCode database has not been opened yet.", { status: 503 });
  return ctx;
}

export function setDbPath(dbPath: string): void {
  if (ctx?.dbPath === dbPath && readDb) return;
  closeConnections();
  integrityCache = { at: 0, value: "unknown" };
  hashCache.clear();
  ctx = { dbPath, schema: emptySchema(), present: {} };
  ctx.schema = inspectSchema();
}

export function closeConnections(): void {
  if (readDb) {
    try { readDb.close(); } catch { /* already closed */ }
  }
  readDb = null;
  statementCache.clear();
}

export function resetConnections(): void {
  closeConnections();
  schemaAt = 0;
  hashCache.clear();
  // The integrity result describes the database file, not the connection, so it
  // survives reconnects. Apply updates it explicitly after a write and forces a
  // fresh check there; resetting it here would make every status call pay for a
  // full quick_check on a large database.
}

/** Prepared statements on the read connection, reused across requests. */
export function prepareRead(sql: string): Database.Statement {
  const cached = statementCache.get(sql);
  if (cached) return cached;
  const statement = openRead().prepare(sql);
  statementCache.set(sql, statement);
  return statement;
}

export function openRead(): SqliteDb {
  if (readDb) return readDb;
  const { dbPath } = getDbContext();
  if (!fs.existsSync(dbPath)) {
    throw new AppError("DB_MISSING", "The OpenCode database file does not exist.", {
      status: 404,
      hint: `Expected it at ${dbPath}. Start OpenCode once, or set a different path in Settings.`,
    });
  }
  try {
    readDb = new Database(dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 5000,
    });
    readDb.pragma("busy_timeout = 5000");
    // A local editor reads the same pages repeatedly (manifest, validation,
    // pagination). A larger page cache and memory-mapped reads turn those into
    // page-cache hits instead of syscalls. These are connection-scoped settings
    // and never touch the database file or its schema.
    readDb.pragma("cache_size = -32768");
    readDb.pragma("temp_store = MEMORY");
    try { readDb.pragma("mmap_size = 268435456"); } catch { /* not supported everywhere */ }
  } catch (error) {
    throw new AppError("DB_OPEN_FAILED", "The OpenCode database could not be opened.", {
      status: 503,
      hint: "Make sure the file is a SQLite database and that you have permission to read it.",
      details: (error as Error).message,
      cause: error,
    });
  }
  return readDb;
}

export function openWrite(): SqliteDb {
  const { dbPath } = getDbContext();
  const db = new Database(dbPath, { fileMustExist: true, timeout: 10000 });
  db.pragma("busy_timeout = 10000");
  db.pragma("foreign_keys = ON");
  db.pragma("cache_size = -32768");
  return db;
}

function emptySchema(): SchemaReport {
  return {
    compatible: false,
    fingerprint: "",
    opencode_version: null,
    missing_tables: [],
    missing_columns: [],
    extra_columns: [],
    checked_at: Date.now(),
  };
}

export function inspectSchema(force = false): SchemaReport {
  const current = ctx;
  if (!current) throw new AppError("DB_NOT_READY", "Database context is not ready.", { status: 503 });
  if (!force && schemaAt > 0 && Date.now() - schemaAt < 5000) return current.schema;

  const db = openRead();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  const tableSet = new Set(tables.map((row) => row.name));
  const present: Record<string, Set<string>> = {};
  const missingTables: string[] = [];
  const missingColumns: string[] = [];
  const extraColumns: string[] = [];
  const fingerprintParts: string[] = [];

  for (const [table, required] of Object.entries(REQUIRED)) {
    if (!tableSet.has(table)) {
      missingTables.push(table);
      continue;
    }
    const info = db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as {
      name: string; type: string; notnull: number; pk: number;
    }[];
    const columns = new Map(info.map((c) => [c.name, c]));
    present[table] = new Set(columns.keys());
    for (const column of required) {
      if (!columns.has(column)) missingColumns.push(`${table}.${column}`);
    }
    const known = new Set(KNOWN[table] ?? []);
    for (const column of columns.keys()) {
      if (known.size > 0 && !known.has(column)) extraColumns.push(`${table}.${column}`);
    }
    for (const column of [...columns.keys()].sort()) {
      const meta = columns.get(column)!;
      fingerprintParts.push(`${table}.${column}:${meta.type}:${meta.notnull}:${meta.pk}`);
    }
  }

  let version: string | null = null;
  try {
    if (tableSet.has("session_v2")) {
      const row = db
        .prepare("SELECT version, COUNT(*) AS c FROM session_v2 WHERE version IS NOT NULL GROUP BY version ORDER BY c DESC LIMIT 1")
        .get() as { version: string } | undefined;
      version = row?.version ?? null;
    }
  } catch {
    version = null;
  }

  const fingerprint = createHash("sha256").update(fingerprintParts.sort().join("\n")).digest("hex");
  const schema: SchemaReport = {
    compatible: missingTables.length === 0 && missingColumns.length === 0,
    fingerprint,
    opencode_version: version,
    missing_tables: missingTables,
    missing_columns: missingColumns,
    extra_columns: extraColumns,
    checked_at: Date.now(),
  };
  current.schema = schema;
  current.present = present;
  schemaAt = Date.now();
  return schema;
}

export function quoteIdent(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Unsafe identifier: ${name}`);
  return `"${name}"`;
}

export function hasColumn(table: string, column: string): boolean {
  const current = getDbContext();
  return current.present[table]?.has(column) ?? false;
}

export function selectColumns(table: string, wanted: readonly string[]): string {
  const usable = wanted.filter((column) => hasColumn(table, column));
  return usable.map(quoteIdent).join(", ");
}

function parseJsonField(
  text: unknown,
  pathName: string,
  errorsOut: string[],
): Json | null {
  if (text === null || text === undefined) return null;
  if (typeof text !== "string") return text as Json;
  if (text.trim() === "") {
    errorsOut.push(`${pathName}: stored value is an empty string, not JSON`);
    return null;
  }
  try {
    return JSON.parse(text) as Json;
  } catch (error) {
    errorsOut.push(`${pathName}: ${(error as Error).message}`);
    return null;
  }
}

export function mapSession(row: Record<string, unknown>, parseErrors: string[] = []): Session {
  const out: Record<string, unknown> = {};
  for (const key of SESSION_COLUMNS) {
    const value = row[key];
    if ((JSON_SESSION_FIELDS as readonly string[]).includes(key)) {
      out[key] = parseJsonField(value, key, parseErrors);
    } else if (value === undefined) {
      out[key] = defaultValueForSession(key);
    } else {
      out[key] = value;
    }
  }
  return out as unknown as Session;
}

function defaultValueForSession(key: string): unknown {
  if (key === "cost" || key.startsWith("tokens_")) return 0;
  if (key === "resume_attempts") return 0;
  if (key === "version") return "";
  if (key === "slug" || key === "directory") return "";
  return null;
}

export function mapProject(row: Record<string, unknown>, parseErrors: string[] = []): Project {
  const out: Record<string, unknown> = {};
  for (const key of PROJECT_COLUMNS) {
    const value = row[key];
    if ((JSON_PROJECT_FIELDS as readonly string[]).includes(key)) {
      out[key] = parseJsonField(value, key, parseErrors);
    } else if (value === undefined) {
      out[key] = key === "time_active" ? 0 : null;
    } else {
      out[key] = value;
    }
  }
  return out as unknown as Project;
}

export function mapMessage(row: Record<string, unknown>): { data: Json; dataRaw: string | null } {
  const raw = typeof row.data === "string" ? row.data : null;
  if (raw === null) return { data: null, dataRaw: null };
  try {
    return { data: JSON.parse(raw) as Json, dataRaw: null };
  } catch {
    return { data: null, dataRaw: raw };
  }
}

export function mapPart(row: Record<string, unknown>): Part {
  const { data, dataRaw } = mapMessage(row);
  return {
    message_id: String(row.message_id),
    session_id: String(row.session_id),
    ordinal: Number(row.ordinal),
    type: String(row.type),
    call_id: (row.call_id as string | null) ?? null,
    time_created: Number(row.time_created),
    time_updated: Number(row.time_updated),
    data,
    ...(dataRaw !== null ? { data_raw: dataRaw } : {}),
  };
}

export function getSessionRow(sessionId: string): Record<string, unknown> | undefined {
  const db = openRead();
  return db.prepare("SELECT * FROM session_v2 WHERE id = ?").get(sessionId) as Record<string, unknown> | undefined;
}

export function requireSession(sessionId: string): Record<string, unknown> {
  const row = getSessionRow(sessionId);
  if (!row) throw errors.notFound(`Session ${sessionId}`);
  return row;
}

/**
 * OpenCode writes `time_busy` when a turn starts and `time_idle` when it
 * finishes. A session is mid-turn while the busy marker is newer than the idle
 * marker. No recency window is applied: a stale marker is exactly the case the
 * explicit "write anyway" acknowledgement exists for.
 */
export function isSessionBusy(row: { time_busy?: unknown; time_idle?: unknown }): boolean {
  const busy = Number(row.time_busy ?? 0);
  const idle = Number(row.time_idle ?? 0);
  return busy > 0 && busy > idle;
}

export function countBusySessionsInProject(projectId: string, exceptSessionId?: string): number {
  const row = prepareRead(
    `SELECT COUNT(*) AS c FROM session_v2
      WHERE project_id = @project
        AND (@id IS NULL OR id <> @id)
        AND time_busy IS NOT NULL
        AND time_busy > COALESCE(time_idle, 0)`,
  ).get({ project: projectId, id: exceptSessionId ?? null }) as { c: number };
  return row.c;
}

export function getProjectRow(projectId: string): Record<string, unknown> | undefined {
  const db = openRead();
  return db.prepare("SELECT * FROM project WHERE id = ?").get(projectId) as Record<string, unknown> | undefined;
}

export function readProjectDirectories(projectId: string): ProjectDirectory[] {
  const current = getDbContext();
  if (!current.present.project_directory) return [];
  const db = openRead();
  const columns = selectColumns("project_directory", ["project_id", "directory", "type", "strategy", "time_created"]);
  return db
    .prepare(`SELECT ${columns} FROM project_directory WHERE project_id = ? ORDER BY directory`)
    .all(projectId) as ProjectDirectory[];
}

export function readInstructions(sessionId: string): Instructions {
  const current = getDbContext();
  const db = openRead();
  const entries: InstructionEntry[] = [];
  if (current.present.instruction_entry) {
    const columns = selectColumns("instruction_entry", ["key", "value", "removed", "time_created", "time_updated"]);
    const rows = db
      .prepare(`SELECT ${columns} FROM instruction_entry WHERE session_id = ? ORDER BY key`)
      .all(sessionId) as Record<string, unknown>[];
    for (const row of rows) {
      const raw = row.value;
      let value: Json | null = null;
      let valueRaw: string | null = null;
      if (typeof raw === "string") {
        try {
          value = JSON.parse(raw) as Json;
        } catch {
          valueRaw = raw;
        }
      }
      entries.push({
        key: String(row.key),
        value,
        ...(valueRaw !== null ? { value_raw: valueRaw } : {}),
        removed: Boolean(row.removed),
        time_created: Number(row.time_created ?? 0),
        time_updated: Number(row.time_updated ?? 0),
      });
    }
  }

  let state: InstructionState | null = null;
  if (current.present.instruction_state) {
    const columns = selectColumns("instruction_state", [
      "epoch_start", "through_seq", "initial_values", "current_values",
    ]);
    const row = db
      .prepare(`SELECT ${columns} FROM instruction_state WHERE session_id = ?`)
      .get(sessionId) as Record<string, unknown> | undefined;
    if (row) {
      const parse = (value: unknown): Json => {
        if (typeof value !== "string") return (value as Json) ?? null;
        try {
          return JSON.parse(value) as Json;
        } catch {
          return { __invalid_json: value };
        }
      };
      state = {
        epoch_start: Number(row.epoch_start ?? 0),
        through_seq: Number(row.through_seq ?? 0),
        initial_values: parse(row.initial_values),
        current_values: parse(row.current_values),
      };
    }
  }
  return { entries, state };
}

export function readMessagesPage(
  sessionId: string,
  offset: number,
  limit: number,
): { messages: MessageDetail[]; total: number } {
  const db = openRead();
  const total = (db
    .prepare("SELECT COUNT(*) AS c FROM session_message WHERE session_id = ?")
    .get(sessionId) as { c: number }).c;

  const rows = db
    .prepare("SELECT * FROM session_message WHERE session_id = ? ORDER BY seq, id LIMIT ? OFFSET ?")
    .all(sessionId, limit, offset) as Record<string, unknown>[];

  if (rows.length === 0) return { messages: [], total };

  const ids = rows.map((row) => String(row.id));
  const placeholders = ids.map(() => "?").join(", ");
  const partColumns = selectColumns("session_part", [...PART_COLUMNS]);
  const partRows = db
    .prepare(
      `SELECT ${partColumns} FROM session_part WHERE session_id = ? AND message_id IN (${placeholders}) ORDER BY message_id, ordinal`,
    )
    .all(sessionId, ...ids) as Record<string, unknown>[];
  const partsByMessage = new Map<string, Part[]>();
  for (const partRow of partRows) {
    const part = mapPart(partRow);
    const list = partsByMessage.get(part.message_id) ?? [];
    list.push(part);
    partsByMessage.set(part.message_id, list);
  }

  const messages: MessageDetail[] = rows.map((row) => {
    const { data, dataRaw } = mapMessage(row);
    return {
      id: String(row.id),
      session_id: String(row.session_id),
      type: String(row.type),
      seq: Number(row.seq),
      time_created: Number(row.time_created),
      time_updated: Number(row.time_updated),
      data,
      ...(dataRaw !== null ? { data_raw: dataRaw } : {}),
      parts: partsByMessage.get(String(row.id)) ?? [],
    };
  });
  return { messages, total };
}

/** SQLite text columns can be typed as unknown by better-sqlite3; read them safely. */
function textColumn(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function previewOf(head: string, type: string): string {  const patterns = ['"text"', '"summary"', '"description"', '"reason"'];
  for (const key of patterns) {
    const index = head.indexOf(key);
    if (index === -1) continue;
    const rest = head.slice(index + key.length);
    const match = rest.match(/^\s*:\s*"((?:\\.|[^"\\])*)/);
    if (match?.[1]) {
      try {
        return JSON.parse(`"${match[1]}"`) as string;
      } catch {
        return match[1].slice(0, 160);
      }
    }
  }
  if (type === "assistant") return "Assistant turn";
  return "";
}

/**
 * Reads many messages and all of their parts in two queries. Draft planning used
 * to call readMessageDetail once per edited message, which is a classic N+1 that
 * gets expensive when a user edits or deletes a batch of messages.
 */
export function readMessageDetails(sessionId: string, ids: string[]): Map<string, MessageDetail> {
  const result = new Map<string, MessageDetail>();
  if (ids.length === 0) return result;
  const db = openRead();
  const partColumns = selectColumns("session_part", [...PART_COLUMNS]);
  const partsByMessage = new Map<string, Part[]>();
  // Stay below SQLite's historical 999-variable limit and keep each statement
  // plan small. Drafts are capped at a few thousand messages; batching is cheap.
  const batchSize = 400;
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const chunk = ids.slice(offset, offset + batchSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = db
      .prepare(
        `SELECT id, session_id, type, seq, time_created, time_updated, data
           FROM session_message
          WHERE session_id = ? AND id IN (${placeholders})`,
      )
      .all(sessionId, ...chunk) as Record<string, unknown>[];
    const partRows = db
      .prepare(
        `SELECT ${partColumns} FROM session_part
          WHERE session_id = ? AND message_id IN (${placeholders})
          ORDER BY message_id, ordinal`,
      )
      .all(sessionId, ...chunk) as Record<string, unknown>[];
    for (const partRow of partRows) {
      const part = mapPart(partRow);
      const list = partsByMessage.get(part.message_id) ?? [];
      list.push(part);
      partsByMessage.set(part.message_id, list);
    }
    for (const row of rows) {
      const { data, dataRaw } = mapMessage(row);
      const id = String(row.id);
      result.set(id, {
        id,
        session_id: String(row.session_id),
        type: String(row.type),
        seq: Number(row.seq),
        time_created: Number(row.time_created),
        time_updated: Number(row.time_updated),
        data,
        ...(dataRaw !== null ? { data_raw: dataRaw } : {}),
        parts: partsByMessage.get(id) ?? [],
      });
    }
  }
  return result;
}

/** Zero-based position of a message in its session, without loading the transcript. */
export function readMessageOffset(sessionId: string, messageId: string): number | null {
  const db = openRead();
  const row = db
    .prepare("SELECT seq FROM session_message WHERE session_id = ? AND id = ?")
    .get(sessionId, messageId) as { seq: number } | undefined;
  if (!row) return null;
  const count = db
    .prepare("SELECT COUNT(*) AS c FROM session_message WHERE session_id = ? AND seq < ?")
    .get(sessionId, row.seq) as { c: number };
  return count.c;
}

export function countSession(sessionId: string): { messages: number; parts: number } {
  // session_part has no index on session_id in the OpenCode schema (and Recast
  // must never alter it), so counting by session_id scans every part. Joining
  // through session_message uses the primary key and the session_id index.
  const row = prepareRead(
    `SELECT (SELECT COUNT(*) FROM session_message WHERE session_id = @id) AS messages,
            (SELECT COUNT(*) FROM session_part p
               JOIN session_message m ON m.id = p.message_id
              WHERE m.session_id = @id) AS parts`,
  ).get({ id: sessionId }) as { messages: number; parts: number };
  return row;
}

export function searchMessages(sessionId: string, query: string, limit = 60): MessageSummary[] {
  const db = openRead();
  const rows = db
    .prepare(
      `SELECT m.id, m.type, m.seq, m.time_created, m.time_updated, length(m.data) AS bytes,
              substr(m.data, 1, 900) AS data_head,
              (SELECT COUNT(*) FROM session_part p WHERE p.message_id = m.id) AS part_count
         FROM session_message m
        WHERE m.session_id = ? AND m.data LIKE ? ESCAPE '\\'
        ORDER BY m.seq, m.id
        LIMIT ?`,
    )
    .all(sessionId, `%${escapeLike(query)}%`, limit) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    type: String(row.type),
    seq: Number(row.seq),
    time_created: Number(row.time_created),
    time_updated: Number(row.time_updated),
    part_count: Number(row.part_count ?? 0),
    bytes: Number(row.bytes ?? 0),
    preview: previewOf(textColumn(row.data_head), String(row.type)).slice(0, 220),
    tool_names: [],
  }));
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/**
 * Main chats are sessions without a parent. An orphaned child (parent row
 * deleted) is treated as a main chat so it cannot become unreachable.
 */
const ROOT_SESSION_SQL =
  "(s.parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM session_v2 parent WHERE parent.id = s.parent_id))";

export function listSessions(query: string, limit = 400): SessionListItem[] {
  const db = openRead();
  const trimmed = query.trim();
  const where = trimmed
    ? `WHERE ${ROOT_SESSION_SQL} AND (s.title LIKE @q ESCAPE '\\' OR s.slug LIKE @q ESCAPE '\\' OR s.directory LIKE @q ESCAPE '\\' OR p.name LIKE @q ESCAPE '\\')`
    : `WHERE ${ROOT_SESSION_SQL}`;
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.slug, s.directory, s.project_id, s.parent_id,
              s.cost, s.time_created, s.time_updated, s.time_archived, s.agent, s.model,
              s.time_busy, s.time_idle,
              p.name AS project_name, p.worktree AS project_worktree,
              (SELECT COUNT(*) FROM session_message m WHERE m.session_id = s.id) AS message_count
         FROM session_v2 s
         JOIN project p ON p.id = s.project_id
         ${where}
        ORDER BY s.time_updated DESC
        LIMIT @limit`,
    )
    .all({ q: `%${escapeLike(trimmed)}%`, limit }) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    title: (row.title as string | null) ?? null,
    slug: String(row.slug),
    directory: String(row.directory),
    project_id: String(row.project_id),
    project_name: (row.project_name as string | null) ?? null,
    project_worktree: String(row.project_worktree),
    parent_id: (row.parent_id as string | null) ?? null,
    message_count: Number(row.message_count ?? 0),
    cost: Number(row.cost ?? 0),
    time_created: Number(row.time_created),
    time_updated: Number(row.time_updated),
    time_archived: (row.time_archived as number | null) ?? null,
    agent: (row.agent as string | null) ?? null,
    model: row.model ? safeParse(row.model) : null,
    busy: isSessionBusy(row),
  }));
}

function safeParse(value: unknown): Json | null {
  if (typeof value !== "string") return (value as Json) ?? null;
  try { return JSON.parse(value) as Json; } catch { return null; }
}

export function listProjects(): { project: Project; session_count: number; directories: ProjectDirectory[] }[] {
  const db = openRead();
  const where = ROOT_SESSION_SQL;
  const rows = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM session_v2 s WHERE s.project_id = p.id AND ${where}) AS session_count
         FROM project p ORDER BY p.time_updated DESC`,
    )
    .all() as Record<string, unknown>[];
  const directories = new Map<string, ProjectDirectory[]>();
  if (getDbContext().present.project_directory) {
    const columns = selectColumns("project_directory", ["project_id", "directory", "type", "strategy", "time_created"]);
    const dirRows = db
      .prepare(`SELECT ${columns} FROM project_directory ORDER BY project_id, directory`)
      .all() as ProjectDirectory[];
    for (const row of dirRows) {
      const list = directories.get(row.project_id) ?? [];
      list.push(row);
      directories.set(row.project_id, list);
    }
  }
  return rows.map((row) => {
    const project = mapProject(row);
    return {
      project,
      session_count: Number(row.session_count ?? 0),
      directories: directories.get(project.id) ?? [],
    };
  });
}

export function countRows(): { sessions: number; projects: number } {
  const db = openRead();
  const where = ROOT_SESSION_SQL;
  const sessions = (db.prepare(`SELECT COUNT(*) AS c FROM session_v2 s WHERE ${where}`).get() as { c: number }).c;
  const projects = (db.prepare("SELECT COUNT(*) AS c FROM project").get() as { c: number }).c;
  return { sessions, projects };
}

export function journalMode(): string {
  try {
    return String(openRead().pragma("journal_mode", { simple: true }));
  } catch {
    return "unknown";
  }
}

export function quickCheck(force = false): "ok" | "failed" | "unknown" {
  if (!force && Date.now() - integrityCache.at < 30_000 && integrityCache.value !== "unknown") {
    return integrityCache.value;
  }
  try {
    const result = String(openRead().pragma("quick_check", { simple: true }));
    const value = result === "ok" ? "ok" : "failed";
    integrityCache = { at: Date.now(), value };
    return value;
  } catch {
    integrityCache = { at: Date.now(), value: "unknown" };
    return "unknown";
  }
}

/** Hash every editable byte of one session. Used as the optimistic concurrency token. */
export function computeBaseHash(db: SqliteDb, sessionId: string): string {
  const hash = createHash("sha256");
  // Batching updates avoids hundreds of thousands of tiny native hash calls on
  // long sessions. The framing is still length-prefixed, so it stays injective.
  let chunks: string[] = [];
  let chunkBytes = 0;
  const flush = (): void => {
    if (chunks.length === 0) return;
    hash.update(chunks.join(""));
    chunks = [];
    chunkBytes = 0;
  };
  const add = (value: unknown): void => {
    let text: string;
    if (value === null || value === undefined) text = "n";
    else if (typeof value === "string") text = value;
    else if (typeof value === "number") text = `d${value}`;
    else if (typeof value === "boolean") text = value ? "t" : "f";
    else if (Buffer.isBuffer(value)) text = `b${value.toString("base64")}`;
    else if (typeof value === "object") text = `o${JSON.stringify(value) ?? ""}`;
    else text = `x${typeof value}`;
    const length = Buffer.byteLength(text, "utf8");
    chunks.push(`${length}:`, text);
    chunkBytes += length + 12;
    if (chunkBytes >= 64 * 1024) flush();
  };
  const addRow = (row: Record<string, unknown> | undefined, columns: readonly string[]): void => {
    if (!row) { add("missing"); return; }
    for (const column of columns) add(row[column]);
  };

  add("recast/base/v1");
  add(sessionId);
  const session = db.prepare("SELECT * FROM session_v2 WHERE id = ?").get(sessionId) as Record<string, unknown> | undefined;
  if (!session) return "missing";
  addRow(session, SESSION_COLUMNS);
  const project = db.prepare("SELECT * FROM project WHERE id = ?").get(session.project_id) as Record<string, unknown> | undefined;
  addRow(project, PROJECT_COLUMNS);

  const dirs = db
    .prepare("SELECT project_id, directory, type, strategy, time_created FROM project_directory WHERE project_id = ? ORDER BY directory")
    .all(session.project_id) as Record<string, unknown>[];
  add(`dirs:${dirs.length}`);
  for (const row of dirs) addRow(row, ["project_id", "directory", "type", "strategy", "time_created"]);

  const entries = db
    .prepare("SELECT * FROM instruction_entry WHERE session_id = ? ORDER BY key")
    .all(sessionId) as Record<string, unknown>[];
  add(`entries:${entries.length}`);
  for (const row of entries) addRow(row, ["key", "value", "removed", "time_created", "time_updated"]);

  const state = db.prepare("SELECT * FROM instruction_state WHERE session_id = ?").get(sessionId) as Record<string, unknown> | undefined;
  addRow(state, ["epoch_start", "through_seq", "initial_values", "current_values"]);

  const messageStmt = db.prepare(
    "SELECT id, session_id, type, seq, time_created, time_updated, data FROM session_message WHERE session_id = ? ORDER BY seq, id",
  );
  const messageIter = messageStmt.iterate(sessionId) as Iterable<Record<string, unknown>>;
  let messageCount = 0;
  for (const row of messageIter) {
    messageCount += 1;
    addRow(row, MESSAGE_COLUMNS);
  }
  add(`messages:${messageCount}`);

  const partStmt = db.prepare(
    "SELECT message_id, session_id, ordinal, type, call_id, time_created, time_updated, data FROM session_part WHERE session_id = ? ORDER BY message_id, ordinal",
  );
  const partIter = partStmt.iterate(sessionId) as Iterable<Record<string, unknown>>;
  let partCount = 0;
  for (const row of partIter) {
    partCount += 1;
    addRow(row, PART_COLUMNS);
  }
  add(`parts:${partCount}`);
  flush();
  return hash.digest("hex");
}

export function computeBaseHashCurrent(sessionId: string): string {
  return computeBaseHash(openRead(), sessionId);
}

/**
 * Manifest loads and debounced validation both need a conflict token. Hashing
 * 100 MB of message data on every keystroke is wasted work: the token only has
 * to be re-derived when the database may have changed. The cache is invalidated
 * on every write Recast itself makes, and a write always performs a fresh hash
 * inside its SQLite transaction, so safety does not depend on this cache.
 */
export function computeBaseHashCached(sessionId: string, maxAgeMs = 5000): string {
  const key = `${getDbContext().dbPath}\0${sessionId}`;
  const db = openRead();
  // PRAGMA data_version changes whenever another connection commits. Comparing
  // it makes the cache safe against external OpenCode writes, not just against
  // our own invalidation, while still avoiding a full hash on every keystroke.
  const dataVersion = Number(db.pragma("data_version", { simple: true })) || 0;
  const cached = hashCache.get(key);
  const now = Date.now();
  if (cached && cached.dataVersion === dataVersion && now - cached.at <= maxAgeMs) return cached.value;
  const value = computeBaseHash(db, sessionId);
  hashCache.set(key, { at: now, value, dataVersion });
  if (hashCache.size > HASH_CACHE_LIMIT) {
    const oldest = [...hashCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 64);
    for (const [entryKey] of oldest) hashCache.delete(entryKey);
  }
  return value;
}

export function invalidateBaseHash(sessionId?: string): void {
  if (!sessionId) {
    hashCache.clear();
    return;
  }
  for (const key of hashCache.keys()) {
    if (key.endsWith(`\0${sessionId}`)) hashCache.delete(key);
  }
}

/** Reads the last completed integrity result without running quick_check again. */
export function peekIntegrity(): "ok" | "failed" | "unknown" {
  return integrityCache.value;
}

/** Records the result of a check performed elsewhere (for example verifyDatabaseFile). */
export function recordIntegrity(value: "ok" | "failed" | "unknown"): void {
  integrityCache = { at: Date.now(), value };
}

export function fileStats(dbPath: string): { db: number; wal: number; shm: number } {
  const size = (p: string): number => {
    try { return fs.statSync(p).size; } catch { return 0; }
  };
  return {
    db: size(dbPath),
    wal: size(`${dbPath}-wal`),
    shm: size(`${dbPath}-shm`),
  };
}

export function dbDirectory(dbPath: string): string {
  return path.dirname(path.resolve(dbPath));
}

export function countIntegrityIssues(): Issue[] {
  const issues: Issue[] = [];
  const check = quickCheck();
  if (check === "failed") {
    issues.push({
      id: "db.integrity",
      severity: "error",
      path: "database",
      title: "SQLite quick_check failed",
      detail: "The database reports internal inconsistencies. Recast will not write to it.",
      fix: "Create a backup, then let OpenCode rebuild or restore a known-good backup before editing.",
      source: "database",
    });
  }
  return issues;
}
