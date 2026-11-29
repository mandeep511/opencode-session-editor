import type Database from "better-sqlite3";
import type {
  InstructionEntry,
  InstructionState,
  Json,
  MessageDetail,
  Part,
  Project,
  ProjectDirectory,
  Session,
} from "../shared/types";
import { quoteIdent } from "./db";

export type Op =
  | { op: "session.set"; field: keyof Session; before: Json | undefined; after: Json | undefined; before_raw?: string | null; after_raw?: string | null }
  | { op: "project.set"; field: keyof Project; before: Json | undefined; after: Json | undefined; before_raw?: string | null; after_raw?: string | null }
  | { op: "dir.add"; row: ProjectDirectory }
  | { op: "dir.remove"; row: ProjectDirectory }
  | { op: "entry.set"; key: string; before: InstructionEntry | null; after: InstructionEntry | null }
  | { op: "state.set"; before: InstructionState | null; after: InstructionState | null }
  | { op: "message.set"; id: string; before: MessageDetail; after: MessageDetail }
  | { op: "message.insert"; message: MessageDetail; client_key?: string }
  | { op: "message.delete"; message: MessageDetail; client_key?: string };

export type JsonDb = Database.Database;

export function canonical(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input === "number" || typeof input === "boolean" || typeof input === "string") return input;
    if (Array.isArray(input)) return input.map(normalize);
    if (typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(input).sort()) {
        const val = (input as Record<string, unknown>)[key];
        if (val !== undefined) out[key] = normalize(val);
      }
      return out;
    }
    return null;
  };
  return JSON.stringify(normalize(value));
}

export function serializeColumn(value: unknown): string | number | null {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return JSON.stringify(value);
}

const SESSION_TEXT = new Set<string>([
  "title", "slug", "directory", "path", "workspace_id", "parent_id", "fork_session_id",
  "fork_boundary", "agent", "share_url", "idle_outcome",
]);
const SESSION_NUM = new Set<string>([
  "cost", "tokens_input", "tokens_output", "tokens_reasoning", "tokens_cache_read",
  "tokens_cache_write", "summary_additions", "summary_deletions", "summary_files",
  "resume_attempts", "time_created", "time_updated", "time_busy", "time_idle",
  "time_viewed", "time_compacting", "time_archived", "time_suspended", "project_id",
]);
const SESSION_JSON = new Set<string>(["metadata", "summary_diffs", "revert", "permission", "model"]);
const PROJECT_TEXT = new Set<string>(["worktree", "vcs", "name", "icon_url", "icon_url_override", "icon_color"]);
const PROJECT_NUM = new Set<string>(["time_active", "time_archived"]);
const PROJECT_JSON = new Set<string>(["sandboxes", "commands"]);

export function isSessionColumnEditable(field: string): boolean {
  return SESSION_TEXT.has(field) || SESSION_NUM.has(field) || SESSION_JSON.has(field);
}

export function isProjectColumnEditable(field: string): boolean {
  return PROJECT_TEXT.has(field) || PROJECT_NUM.has(field) || PROJECT_JSON.has(field);
}

export function usesJsonStorage(field: string, kind: "session" | "project"): boolean {
  return kind === "session" ? SESSION_JSON.has(field) : PROJECT_JSON.has(field);
}

export function applyOps(db: JsonDb, sessionId: string, ops: Op[]): { rows: number } {
  let rows = 0;
  const sessionUpdates = new Map<string, { value: string | number | null }>();
  const projectUpdates = new Map<string, { value: string | number | null }>();
  const inserts: Op[] = [];
  const updates: Op[] = [];

  for (const op of ops) {
    if (op.op === "session.set") {
      sessionUpdates.set(op.field, { value: op.after_raw ?? serializeColumn(op.after) });
    } else if (op.op === "project.set") {
      projectUpdates.set(op.field, { value: op.after_raw ?? serializeColumn(op.after) });
    } else if (op.op === "message.delete") {
      const parts = db.prepare("DELETE FROM session_part WHERE session_id = ? AND message_id = ?").run(sessionId, op.message.id);
      rows += parts.changes;
      const result = db.prepare("DELETE FROM session_message WHERE session_id = ? AND id = ?").run(sessionId, op.message.id);
      if (result.changes !== 1) throw new Error(`Message ${op.message.id} disappeared during the write`);
      rows += result.changes;
    } else if (op.op === "message.set") {
      updates.push(op);
    } else if (op.op === "message.insert") {
      inserts.push(op);
    } else if (op.op === "dir.add") {
      db.prepare(
        `INSERT OR REPLACE INTO project_directory (project_id, directory, type, strategy, time_created)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(op.row.project_id, op.row.directory, op.row.type, op.row.strategy, op.row.time_created);
      rows += 1;
    } else if (op.op === "dir.remove") {
      const result = db.prepare("DELETE FROM project_directory WHERE project_id = ? AND directory = ?").run(op.row.project_id, op.row.directory);
      rows += result.changes;
    } else if (op.op === "entry.set") {
      if (op.after === null) {
        const result = db.prepare("DELETE FROM instruction_entry WHERE session_id = ? AND key = ?").run(sessionId, op.key);
        rows += result.changes;
      } else {
        db.prepare(
          `INSERT INTO instruction_entry (session_id, key, value, removed, time_created, time_updated)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id, key) DO UPDATE SET
             value = excluded.value, removed = excluded.removed, time_updated = excluded.time_updated`,
        ).run(
          sessionId,
          op.after.key,
          // Instruction values are JSON documents even when the value is a plain
          // string. A raw string here would read back as invalid JSON.
          op.after.value_raw ?? JSON.stringify(op.after.value),
          op.after.removed ? 1 : 0,
          op.after.time_created,
          op.after.time_updated,
        );
        rows += 1;
      }
    } else if (op.op === "state.set") {
      if (op.after === null) {
        const result = db.prepare("DELETE FROM instruction_state WHERE session_id = ?").run(sessionId);
        rows += result.changes;
      } else {
        db.prepare(
          `INSERT INTO instruction_state (session_id, epoch_start, through_seq, initial_values, current_values)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             epoch_start = excluded.epoch_start, through_seq = excluded.through_seq,
             initial_values = excluded.initial_values, current_values = excluded.current_values`,
        ).run(
          sessionId,
          op.after.epoch_start,
          op.after.through_seq,
          serializeColumn(op.after.initial_values),
          serializeColumn(op.after.current_values),
        );
        rows += 1;
      }
    }
  }

  if (sessionUpdates.size > 0 || projectUpdates.size > 0) {
    const sessionRow = db.prepare("SELECT project_id FROM session_v2 WHERE id = ?").get(sessionId) as { project_id: string } | undefined;
    if (!sessionRow) throw new Error("Session disappeared during the write");

    // Project edits belong to the project the session pointed at when the write
    // was planned. Apply them before a possible project_id change.
    if (projectUpdates.size > 0) {
      const fields = [...projectUpdates.keys()];
      const assignments = fields.map((field) => `${quoteIdent(field)} = ?`).join(", ");
      const values = fields.map((field) => projectUpdates.get(field)!.value);
      const result = db.prepare(`UPDATE project SET ${assignments} WHERE id = ?`).run(...values, sessionRow.project_id);
      if (result.changes !== 1) throw new Error("Project update matched no row");
      rows += result.changes;
    }

    if (sessionUpdates.size > 0) {
      const fields = [...sessionUpdates.keys()];
      const assignments = fields.map((field) => `${quoteIdent(field)} = ?`).join(", ");
      const values = fields.map((field) => sessionUpdates.get(field)!.value);
      const result = db.prepare(`UPDATE session_v2 SET ${assignments} WHERE id = ?`).run(...values, sessionId);
      if (result.changes !== 1) throw new Error("Session update matched no row");
      rows += result.changes;
    }
  }

  for (const op of updates) {
    if (op.op !== "message.set") continue;
    const result = db
      .prepare(
        `UPDATE session_message
            SET type = ?, seq = ?, time_created = ?, time_updated = ?, data = ?
          WHERE session_id = ? AND id = ?`,
      )
      .run(
        op.after.type,
        op.after.seq,
        op.after.time_created,
        op.after.time_updated,
        op.after.data_raw ?? serializeColumn(op.after.data),
        sessionId,
        op.id,
      );
    if (result.changes !== 1) throw new Error(`Message ${op.id} disappeared during the write`);
    rows += result.changes;
    if (canonical(op.before.parts) !== canonical(op.after.parts)) {
      db.prepare("DELETE FROM session_part WHERE session_id = ? AND message_id = ?").run(sessionId, op.id);
      for (const part of op.after.parts) insertPart(db, sessionId, part);
      rows += op.after.parts.length;
    }
  }

  for (const op of inserts) {
    if (op.op !== "message.insert") continue;
    const message = op.message;
    db.prepare(
      `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      message.id,
      sessionId,
      message.type,
      message.seq,
      message.time_created,
      message.time_updated,
      message.data_raw ?? serializeColumn(message.data),
    );
    rows += 1;
    for (const part of message.parts) insertPart(db, sessionId, part);
    rows += message.parts.length;
  }

  return { rows };
}

function insertPart(db: JsonDb, sessionId: string, part: Part): void {
  db.prepare(
    `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    part.message_id,
    sessionId,
    part.ordinal,
    part.type,
    part.call_id,
    part.time_created,
    part.time_updated,
    part.data_raw ?? serializeColumn(part.data),
  );
}

export function inverseOps(ops: Op[]): Op[] {
  const inverse: Op[] = [];
  for (let index = ops.length - 1; index >= 0; index -= 1) {
    const op = ops[index]!;
    switch (op.op) {
      case "session.set": {
        const inverted: Op = {
          op: "session.set",
          field: op.field,
          before: op.after,
          after: op.before,
          ...(op.after_raw !== undefined ? { before_raw: op.after_raw } : {}),
          ...(op.before_raw !== undefined ? { after_raw: op.before_raw } : {}),
        };
        inverse.push(inverted);
        break;
      }
      case "project.set": {
        const inverted: Op = {
          op: "project.set",
          field: op.field,
          before: op.after,
          after: op.before,
          ...(op.after_raw !== undefined ? { before_raw: op.after_raw } : {}),
          ...(op.before_raw !== undefined ? { after_raw: op.before_raw } : {}),
        };
        inverse.push(inverted);
        break;
      }
      case "dir.add":
        inverse.push({ op: "dir.remove", row: op.row });
        break;
      case "dir.remove":
        inverse.push({ op: "dir.add", row: op.row });
        break;
      case "entry.set":
        inverse.push({ op: "entry.set", key: op.key, before: op.after, after: op.before });
        break;
      case "state.set":
        inverse.push({ op: "state.set", before: op.after, after: op.before });
        break;
      case "message.set":
        inverse.push({ op: "message.set", id: op.id, before: op.after, after: op.before });
        break;
      case "message.insert":
        inverse.push({
          op: "message.delete",
          message: op.message,
          ...(op.client_key !== undefined ? { client_key: op.client_key } : {}),
        });
        break;
      case "message.delete":
        inverse.push({
          op: "message.insert",
          message: op.message,
          ...(op.client_key !== undefined ? { client_key: op.client_key } : {}),
        });
        break;
    }
  }
  return inverse;
}

export function verifyOps(db: JsonDb, sessionId: string, ops: Op[]): string[] {
  const problems: string[] = [];
  const sessionRow = db.prepare("SELECT * FROM session_v2 WHERE id = ?").get(sessionId) as Record<string, unknown> | undefined;
  if (!sessionRow) return ["session row is missing after the write"];
  const projectId = String(sessionRow.project_id);
  const projectRow = db.prepare("SELECT * FROM project WHERE id = ?").get(projectId) as Record<string, unknown> | undefined;

  for (const op of ops) {
    if (op.op === "session.set") {
      const actual = sessionRow[op.field];
      if (op.after_raw != null) {
        if (actual !== op.after_raw) problems.push(`session.${op.field} did not verify (raw)`);
      } else if (!sameValue(actual, op.after)) {
        problems.push(`session.${op.field} did not verify`);
      }
    } else if (op.op === "project.set") {
      const actual = projectRow?.[op.field];
      if (op.after_raw != null) {
        if (actual !== op.after_raw) problems.push(`project.${op.field} did not verify (raw)`);
      } else if (!sameValue(actual, op.after)) {
        problems.push(`project.${op.field} did not verify`);
      }
    } else if (op.op === "dir.add") {
      const row = db.prepare("SELECT directory FROM project_directory WHERE project_id = ? AND directory = ?").get(op.row.project_id, op.row.directory);
      if (!row) problems.push(`directory ${op.row.directory} was not inserted`);
    } else if (op.op === "dir.remove") {
      const row = db.prepare("SELECT directory FROM project_directory WHERE project_id = ? AND directory = ?").get(op.row.project_id, op.row.directory);
      if (row) problems.push(`directory ${op.row.directory} was not removed`);
    } else if (op.op === "entry.set") {
      const row = db.prepare("SELECT * FROM instruction_entry WHERE session_id = ? AND key = ?").get(sessionId, op.key) as Record<string, unknown> | undefined;
      if (op.after === null) {
        if (row) problems.push(`instruction ${op.key} was not removed`);
      } else if (!row) {
        problems.push(`instruction ${op.key} was not written`);
      } else if (Boolean(row.removed) !== op.after.removed) {
        problems.push(`instruction ${op.key} removed flag did not verify`);
      }
    } else if (op.op === "state.set") {
      const row = db.prepare("SELECT * FROM instruction_state WHERE session_id = ?").get(sessionId) as Record<string, unknown> | undefined;
      if (op.after === null) {
        if (row) problems.push("instruction state was not removed");
      } else if (!row) {
        problems.push("instruction state was not written");
      }
    } else if (op.op === "message.insert") {
      const row = db.prepare("SELECT * FROM session_message WHERE id = ?").get(op.message.id) as Record<string, unknown> | undefined;
      if (!row) {
        problems.push(`inserted message ${op.message.id} is missing`);
      } else {
        const parts = db.prepare("SELECT COUNT(*) AS c FROM session_part WHERE message_id = ?").get(op.message.id) as { c: number };
        if (parts.c !== op.message.parts.length) problems.push(`inserted message ${op.message.id} has wrong part count`);
      }
    } else if (op.op === "message.delete") {
      const row = db.prepare("SELECT id FROM session_message WHERE id = ?").get(op.message.id);
      if (row) problems.push(`deleted message ${op.message.id} still exists`);
      const parts = db.prepare("SELECT COUNT(*) AS c FROM session_part WHERE message_id = ?").get(op.message.id) as { c: number };
      if (parts.c > 0) problems.push(`deleted message ${op.message.id} still has parts`);
    } else if (op.op === "message.set") {
      const row = db.prepare("SELECT * FROM session_message WHERE id = ?").get(op.id) as Record<string, unknown> | undefined;
      if (!row) {
        problems.push(`message ${op.id} is missing`);
      } else {
        if (Number(row.seq) !== op.after.seq) problems.push(`message ${op.id} seq did not verify`);
        if (String(row.type) !== op.after.type) problems.push(`message ${op.id} type did not verify`);
        if (canonical(parseMaybeJson(row.data)) !== canonical(op.after.data)) {
          problems.push(`message ${op.id} data did not verify`);
        }
        const parts = db
          .prepare("SELECT * FROM session_part WHERE message_id = ? ORDER BY ordinal")
          .all(op.id) as Record<string, unknown>[];
        if (canonical(parts.map((part) => parseMaybeJson(part.data))) !== canonical(op.after.parts.map((part) => part.data))) {
          problems.push(`message ${op.id} parts did not verify`);
        }
      }
    }
  }
  return problems;
}

function parseMaybeJson(value: unknown): Json | null {
  if (typeof value !== "string") return (value as Json) ?? null;
  try { return JSON.parse(value) as Json; } catch { return null; }
}

function sameValue(actual: unknown, expected: Json | undefined): boolean {
  if (expected === undefined) return true;
  if (typeof expected === "string") return actual === expected;
  if (typeof expected === "number") return Number(actual) === expected;
  if (typeof expected === "boolean") return Boolean(actual) === expected;
  if (expected === null) return actual === null;
  return canonical(parseMaybeJson(actual)) === canonical(expected);
}

/**
 * Checks that the rows a set of ops expects to find are still exactly there.
 * Used before restoring history: an inverse patch must not overwrite values
 * another branch or another program changed.
 */
export function opsMatchCurrent(db: JsonDb, sessionId: string, ops: Op[]): string[] {
  const problems: string[] = [];
  const sessionRow = db.prepare("SELECT * FROM session_v2 WHERE id = ?").get(sessionId) as Record<string, unknown> | undefined;
  if (!sessionRow) return ["session row is missing"];
  const projectRow = db.prepare("SELECT * FROM project WHERE id = ?").get(sessionRow.project_id) as Record<string, unknown> | undefined;

  const currentMessage = (id: string): MessageDetail | null => {
    const row = db.prepare("SELECT * FROM session_message WHERE session_id = ? AND id = ?").get(sessionId, id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const parts = db.prepare("SELECT * FROM session_part WHERE message_id = ? ORDER BY ordinal").all(id) as Record<string, unknown>[];
    return {
      id: String(row.id),
      session_id: String(row.session_id),
      type: String(row.type),
      seq: Number(row.seq),
      time_created: Number(row.time_created),
      time_updated: Number(row.time_updated),
      data: parseMaybeJson(row.data),
      parts: parts.map((part) => ({
        message_id: String(part.message_id),
        session_id: String(part.session_id),
        ordinal: Number(part.ordinal),
        type: String(part.type),
        call_id: (part.call_id as string | null) ?? null,
        time_created: Number(part.time_created),
        time_updated: Number(part.time_updated),
        data: parseMaybeJson(part.data),
      })),
    };
  };

  const messageEqual = (a: MessageDetail, b: MessageDetail): boolean =>
    canonical({ ...a, parts: a.parts.map((part) => ({ ...part, data: part.data })) }) ===
    canonical({ ...b, parts: b.parts.map((part) => ({ ...part, data: part.data })) });

  for (const op of ops) {
    if (op.op === "session.set") {
      const actual = sessionRow[op.field];
      const ok = op.after_raw != null
        ? actual === op.after_raw
        : op.before === null
          ? actual === null
          : sameValue(actual, op.before);
      if (!ok) problems.push(`session.${op.field} changed since that commit`);
    } else if (op.op === "project.set") {
      const actual = projectRow?.[op.field];
      if (op.before === null ? actual !== null : !sameValue(actual, op.before)) {
        problems.push(`project.${op.field} changed since that commit`);
      }
    } else if (op.op === "dir.add") {
      const row = db.prepare("SELECT 1 FROM project_directory WHERE project_id = ? AND directory = ?").get(op.row.project_id, op.row.directory);
      if (row) problems.push(`directory ${op.row.directory} already exists`);
    } else if (op.op === "dir.remove") {
      const row = db.prepare("SELECT 1 FROM project_directory WHERE project_id = ? AND directory = ?").get(op.row.project_id, op.row.directory);
      if (!row) problems.push(`directory ${op.row.directory} was already removed`);
    } else if (op.op === "entry.set") {
      const row = db.prepare("SELECT * FROM instruction_entry WHERE session_id = ? AND key = ?").get(sessionId, op.key) as Record<string, unknown> | undefined;
      if (op.before === null) {
        if (row) problems.push(`instruction ${op.key} already exists`);
      } else if (!row) {
        problems.push(`instruction ${op.key} was removed`);
      } else if (canonical(parseMaybeJson(row.value)) !== canonical(op.before.value)) {
        problems.push(`instruction ${op.key} changed since that commit`);
      }
    } else if (op.op === "state.set") {
      const row = db.prepare("SELECT * FROM instruction_state WHERE session_id = ?").get(sessionId) as Record<string, unknown> | undefined;
      if (op.before === null) {
        if (row) problems.push("instruction state already exists");
      } else if (!row) {
        problems.push("instruction state was removed");
      } else if (
        canonical(parseMaybeJson(row.initial_values)) !== canonical(op.before.initial_values) ||
        canonical(parseMaybeJson(row.current_values)) !== canonical(op.before.current_values)
      ) {
        problems.push("instruction state changed since that commit");
      }
    } else if (op.op === "message.set") {
      const current = currentMessage(op.id);
      if (!current) problems.push(`message ${op.id} was removed`);
      else if (!messageEqual(current, op.before)) problems.push(`message ${op.id} changed since that commit`);
    } else if (op.op === "message.insert") {
      if (currentMessage(op.message.id)) problems.push(`message ${op.message.id} was already inserted`);
    } else if (op.op === "message.delete") {
      const current = currentMessage(op.message.id);
      if (!current) problems.push(`message ${op.message.id} was already removed`);
      else if (!messageEqual(current, op.message)) problems.push(`message ${op.message.id} changed since that commit`);
    }
  }
  return problems;
}

