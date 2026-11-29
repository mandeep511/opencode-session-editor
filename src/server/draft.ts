import { randomBytes } from "node:crypto";
import { z } from "zod";
import type {
  DiffSummary,
  Draft,
  DraftMessage,
  FieldDiff,
  InstructionEntry,
  Instructions,
  Issue,
  Json,
  MessageDetail,
  Part,
  Project,
  ProjectDirectory,
  Session,
} from "../shared/types";
import { SESSION_FIELD_MAP } from "../shared/fields";
import {
  computeBaseHashCached,
  countBusySessionsInProject,
  getProjectRow,
  hasColumn,
  isSessionBusy,
  mapProject,
  mapSession,
  openRead,
  readInstructions,
  readMessageDetails,
  readProjectDirectories,
  requireSession,
} from "./db";
import { AppError, errors } from "./errors";
import { canonical, isProjectColumnEditable, isSessionColumnEditable, type Op } from "./ops";
import {
  issue as makeIssue,
  validateInstructions,
  validateMessage,
  validateProjectValues,
  validateSessionValues,
} from "./validate";

const JSON_FIELDS = new Set(["metadata", "summary_diffs", "revert", "permission", "model"]);
const PROJECT_JSON_FIELDS = new Set(["sandboxes", "commands"]);
const PROJECT_TEXT_FIELDS = new Set(["worktree", "vcs", "name", "icon_url", "icon_url_override", "icon_color"]);
const PROJECT_NUM_FIELDS = new Set(["time_active", "time_archived"]);
const PROJECT_INT_FIELDS = new Set(["time_active", "time_archived"]);
const NON_NULLABLE_SESSION = new Set([
  "project_id", "slug", "directory", "cost", "tokens_input", "tokens_output",
  "tokens_reasoning", "tokens_cache_read", "tokens_cache_write", "time_created",
  "time_updated", "resume_attempts",
]);
const NON_NULLABLE_PROJECT = new Set(["worktree", "time_active"]);

const jsonValue = z.unknown();

const draftPartSchema = z.object({
  ordinal: z.number().int().min(0).nullable().optional(),
  type: z.string().min(1).max(80),
  call_id: z.string().max(200).nullable().optional(),
  time_created: z.number().int().nonnegative().optional(),
  time_updated: z.number().int().nonnegative().optional(),
  data: jsonValue,
}).passthrough();

const draftMessageSchema = z.object({
  id: z.string().max(200).nullable(),
  client_key: z.string().min(1).max(200).optional(),
  type: z.string().min(1).max(80),
  seq: z.number().int().positive().nullable(),
  time_created: z.number().int().nonnegative().optional(),
  time_updated: z.number().int().nonnegative().optional(),
  data: jsonValue,
  parts: z.array(draftPartSchema).max(5000),
}).passthrough();

const instructionEntrySchema = z.object({
  key: z.string().min(1).max(300),
  value: jsonValue,
  value_raw: z.string().optional(),
  removed: z.boolean(),
  time_created: z.number().int().nonnegative(),
  time_updated: z.number().int().nonnegative(),
}).strict();

const instructionStateSchema = z.object({
  epoch_start: z.number().int().nonnegative(),
  through_seq: z.number().int().nonnegative(),
  initial_values: jsonValue,
  current_values: jsonValue,
}).strict();

const directorySchema = z.object({
  project_id: z.string().max(200),
  directory: z.string().min(1).max(2000),
  type: z.string().max(80).nullable(),
  strategy: z.string().max(80).nullable(),
  time_created: z.number().int().nonnegative(),
}).strict();

export const draftSchema = z.object({
  session: z.record(z.string(), jsonValue).default({}),
  project: z
    .object({
      directories: z.array(directorySchema).max(500).optional(),
    })
    .catchall(jsonValue)
    .optional(),
  instructions: z
    .object({
      entries: z.array(instructionEntrySchema).max(5000),
      state: instructionStateSchema.nullable(),
    })
    .strict()
    .optional(),
  messages: z.array(draftMessageSchema).max(2000).default([]),
  deleted_message_ids: z.array(z.string().max(200)).max(2000).default([]),
}).strict();

export interface PlanInput {
  sessionId: string;
  draft: Draft;
  baseHash: string | null;
  touchSession: boolean;
  maxWarnings?: number;
}

export interface Plan {
  ops: Op[];
  diff: DiffSummary;
  issues: Issue[];
  stats: { messages: number; parts: number; changed_rows: number };
  session_after: Session;
  project_after: Project;
  directories_after: ProjectDirectory[];
  instructions_after: Instructions;
  current_hash: string;
  conflict: boolean;
  busy: boolean;
  insert_ids: Record<string, string>;
  has_errors: boolean;
}

function plainObject(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ensureSerializable(value: unknown, pathName: string, issues: Issue[]): boolean {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) {
      issues.push(makeIssue(`draft.${pathName}.undefined`, "error", pathName, "Value cannot be serialised", "The value is not valid JSON.", "Remove it or use a JSON value.", "apply"));
      return false;
    }
    if (text.length > 16 * 1024 * 1024) {
      issues.push(makeIssue(`draft.${pathName}.huge`, "error", pathName, "Value is too large", `One value is ${(text.length / 1024 / 1024).toFixed(1)} MB. Recast caps a single value at 16 MB to protect the database and the UI.`, "Shorten the value.", "apply"));
      return false;
    }
    return true;
  } catch (error) {
    issues.push(makeIssue(`draft.${pathName}.invalid`, "error", pathName, "Value cannot be serialised", (error as Error).message, "Replace it with plain JSON values.", "apply"));
    return false;
  }
}

function coerce(
  raw: unknown,
  field: string,
  kind: "session" | "project",
  pathName: string,
  issues: Issue[],
): Json | undefined {
  const isJson = kind === "session" ? JSON_FIELDS.has(field) : PROJECT_JSON_FIELDS.has(field);
  const nullable = kind === "session" ? !NON_NULLABLE_SESSION.has(field) : !NON_NULLABLE_PROJECT.has(field);
  const meta = kind === "session" ? SESSION_FIELD_MAP.get(field) : undefined;
  const label = meta?.label ?? field;

  if (raw === null) {
    if (!nullable) {
      issues.push(makeIssue(`draft.${pathName}.null`, "error", pathName, `${label} cannot be empty`, "This column is required by the OpenCode schema.", "Enter a value.", "apply"));
      return undefined;
    }
    return null;
  }

  if (isJson) {
    if (raw === undefined) return undefined;
    if (!ensureSerializable(raw, pathName, issues)) return undefined;
    return raw as Json;
  }

  if (field === "project_id" || field === "workspace_id" || field === "parent_id" || field === "fork_session_id") {
    if (raw === undefined) return undefined;
    if (typeof raw !== "string") {
      if (typeof raw === "number") return String(raw);
      issues.push(makeIssue(`draft.${pathName}.string`, "error", pathName, `${label} must be text`, "Ids and paths are stored as text.", "Use a text value.", "apply"));
      return undefined;
    }
    return raw;
  }

  const textField =
    kind === "session"
      ? meta?.kind === "text" || meta?.kind === "path"
      : PROJECT_TEXT_FIELDS.has(field);
  const numberField =
    kind === "session"
      ? meta?.kind === "timestamp" || meta?.kind === "int" || meta?.kind === "number"
      : PROJECT_NUM_FIELDS.has(field);

  if (textField) {
    if (typeof raw !== "string") {
      issues.push(makeIssue(`draft.${pathName}.string`, "error", pathName, `${label} must be text`, "That column is stored as text.", "Use a text value.", "apply"));
      return undefined;
    }
    return raw;
  }

  if (numberField) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      issues.push(makeIssue(`draft.${pathName}.number`, "error", pathName, `${label} must be a number`, "That column is numeric.", "Enter a number.", "apply"));
      return undefined;
    }
    if (meta?.kind === "int" || meta?.kind === "timestamp" || PROJECT_INT_FIELDS.has(field)) {
      if (!Number.isInteger(raw)) {
        issues.push(makeIssue(`draft.${pathName}.integer`, "error", pathName, `${label} must be a whole number`, "Timestamps and counters are integers.", "Remove the decimal part.", "apply"));
        return undefined;
      }
    }
    if (meta?.min !== undefined && raw < meta.min) {
      issues.push(makeIssue(`draft.${pathName}.min`, "error", pathName, `${label} is below the minimum`, `The smallest allowed value is ${meta.min}.`, `Use ${meta.min} or more.`, "apply"));
      return undefined;
    }
    return raw;
  }

  issues.push(makeIssue(`draft.${pathName}.type`, "error", pathName, `${label} has an unsupported type`, "This field is not a text, number or JSON value.", "Use a supported value.", "apply"));
  return undefined;
}

function jsonColumnChanged(raw: unknown, next: Json): boolean {
  if (raw === null || raw === undefined) return next !== null;
  if (typeof raw !== "string") return canonical(raw) !== canonical(next);
  try {
    return canonical(JSON.parse(raw)) !== canonical(next);
  } catch {
    return true;
  }
}

function scalarChanged(raw: unknown, next: Json): boolean {
  if (next === null) return raw !== null && raw !== undefined && raw !== "null";
  if (typeof next === "number") return Number(raw) !== next;
  if (typeof next === "boolean") return Boolean(raw) !== next;
  if (typeof next === "string") return raw !== next;
  return jsonColumnChanged(raw, next);
}

function fieldDiff(pathName: string, label: string, before: Json | undefined, after: Json | undefined, risk: FieldDiff["risk"]): FieldDiff {
  return { path: pathName, label, before, after, risk };
}

function messageLabel(message: MessageDetail): string {
  const data = plainObject(message.data) ? message.data : null;
  const text = data && typeof data.text === "string" ? data.text : "";
  const summary = data && typeof data.summary === "string" ? data.summary : "";
  const snippet = (text || summary || "").replace(/\s+/g, " ").slice(0, 64);
  return `#${message.seq} ${message.type}${snippet ? ` — ${snippet}` : ""}`;
}

function messagePreview(message: MessageDetail): string {
  const data = plainObject(message.data) ? message.data : {};
  const text = typeof data.text === "string" ? data.text : typeof data.summary === "string" ? data.summary : "";
  return text.replace(/\s+/g, " ").slice(0, 160);
}

function changedFields(before: MessageDetail, after: MessageDetail): string[] {
  const fields: string[] = [];
  if (before.type !== after.type) fields.push("type");
  if (before.seq !== after.seq) fields.push("seq");
  if (before.time_created !== after.time_created) fields.push("created time");
  if (before.time_updated !== after.time_updated) fields.push("updated time");
  if (canonical(before.data) !== canonical(after.data)) {
    const beforeData = plainObject(before.data) ? before.data : {};
    const afterData = plainObject(after.data) ? after.data : {};
    const keys = new Set([...Object.keys(beforeData), ...Object.keys(afterData)]);
    let anyNested = false;
    for (const key of keys) {
      if (canonical(beforeData[key]) !== canonical(afterData[key])) {
        fields.push(key === "text" ? "text" : key === "summary" ? "summary" : key);
        anyNested = true;
      }
    }
    if (!anyNested) fields.push("data");
  }
  if (canonical(before.parts) !== canonical(after.parts)) {
    const partFields = diffPartFields(before.parts, after.parts);
    fields.push(...(partFields.length > 0 ? partFields : ["parts"]));
  }
  return fields;
}

function diffPartFields(before: Part[], after: Part[]): string[] {
  const labels: string[] = [];
  const max = Math.max(before.length, after.length);
  for (let index = 0; index < max; index += 1) {
    const a = before[index];
    const b = after[index];
    if (!a) { labels.push(`part ${index + 1} added`); continue; }
    if (!b) { labels.push(`part ${index + 1} removed`); continue; }
    if (a.type !== b.type) { labels.push(`part ${index + 1} type`); continue; }
    const aData = plainObject(a.data) ? a.data : {};
    const bData = plainObject(b.data) ? b.data : {};
    if (aData.text !== bData.text && (typeof aData.text === "string" || typeof bData.text === "string")) {
      labels.push(a.type === "reasoning" ? "reasoning" : "text");
    }
    if (canonical(aData.state) !== canonical(bData.state)) {
      const aState = plainObject(aData.state) ? aData.state : {};
      const bState = plainObject(bData.state) ? bData.state : {};
      if (canonical(aState.input) !== canonical(bState.input)) labels.push("tool input");
      if (canonical(aState.content) !== canonical(bState.content)) labels.push("tool output");
      if (canonical(aState.status) !== canonical(bState.status)) labels.push("tool status");
      if (labels.length === 0) labels.push("tool state");
    }
    if (a.call_id !== b.call_id) labels.push("call id");
    if (canonical(aData) !== canonical(bData) && labels.length === 0) labels.push(`part ${index + 1}`);
  }
  return [...new Set(labels)];
}

function generateMessageId(db: ReturnType<typeof openRead>): string {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const id = `msg_${randomBytes(16).toString("base64url").replace(/[-_]/g, "").slice(0, 22)}`;
    const exists = db.prepare("SELECT 1 FROM session_message WHERE id = ?").get(id);
    if (!exists) return id;
  }
  throw new AppError("ID_GENERATION_FAILED", "Could not allocate a unique message id.", {
    status: 500,
    hint: "Retry the write. If it keeps failing, the id space is unexpectedly crowded.",
  });
}

function normalizeParts(
  draft: DraftMessage,
  messageId: string,
  sessionId: string,
  existing: Map<number, Part>,
  issues: Issue[],
): Part[] {
  const now = Date.now();
  return draft.parts.map((part, index) => {
    const original = existing.get(index);
    const data = part.data;
    if (!plainObject(data)) {
      issues.push(makeIssue(`draft.parts.${index}.data`, "error", `messages.${messageId}.parts.${index}.data`, "Part data must be an object", "OpenCode stores part fields in a JSON object.", "Restore the object shape.", "part"));
    } else {
      ensureSerializable(data, `parts.${index}.data`, issues);
    }
    return {
      message_id: messageId,
      session_id: sessionId,
      ordinal: index,
      type: part.type,
      call_id: part.call_id ?? (plainObject(data) && typeof data.id === "string" ? data.id : null),
      time_created: part.time_created ?? original?.time_created ?? now,
      time_updated: part.time_updated ?? original?.time_updated ?? now,
      data: (plainObject(data) ? data : {}) as Json,
    } satisfies Part;
  });
}

function isAbsolutePath(value: string): boolean {
  return /^([A-Za-z]:[\\/]|\\\\|\/)/.test(value);
}

export function planDraft(input: PlanInput): Plan {
  const { sessionId, draft, baseHash, touchSession } = input;
  const db = openRead();
  const issues: Issue[] = [];
  const ops: Op[] = [];
  const current_hash = computeBaseHashCached(sessionId);
  const conflict = Boolean(baseHash && baseHash !== current_hash);

  const rawSession = requireSession(sessionId);
  const parseErrors: string[] = [];
  const sessionBefore = mapSession(rawSession, parseErrors);
  const sessionAfter: Session = { ...sessionBefore };
  const sessionRaw: Record<string, string> = {};

  const rawProject = getProjectRow(sessionBefore.project_id);
  if (!rawProject) throw errors.notFound(`Project ${sessionBefore.project_id}`);
  const projectBefore = mapProject(rawProject, parseErrors);
  const projectAfter: Project = { ...projectBefore };
  const projectRaw: Record<string, string> = {};

  // ---- session fields -----------------------------------------------------
  const draftSession = draft.session ?? {};
  for (const [field, rawValue] of Object.entries(draftSession)) {
    if (!isSessionColumnEditable(field) || !hasColumn("session_v2", field)) {
      issues.push(makeIssue(`draft.session.${field}.unknown`, "error", `session.${field}`, "Field cannot be edited", `"${field}" is not a writable session column in this OpenCode schema.`, "Reload the session; the field list may be stale.", "apply"));
      continue;
    }
    const value = coerce(rawValue, field, "session", `session.${field}`, issues);
    if (value === undefined) continue;
    const raw = rawSession[field];
    const isJson = JSON_FIELDS.has(field);
    const changed = isJson ? jsonColumnChanged(raw, value) : scalarChanged(raw, value);
    if (!changed) continue;
    if (typeof raw === "string" && isJson) {
      try { JSON.parse(raw); } catch { sessionRaw[field] = raw; }
    }
    (sessionAfter as unknown as Record<string, Json>)[field] = value;
    ops.push({
      op: "session.set",
      field: field as keyof Session,
      before: sessionBefore[field as keyof Session],
      after: value,
      before_raw: sessionRaw[field] ?? null,
      after_raw: null,
    });
  }

  if (typeof sessionAfter.parent_id === "string" && sessionAfter.parent_id) {
    const parent = db.prepare("SELECT id, parent_id FROM session_v2 WHERE id = ?").get(sessionAfter.parent_id) as { id: string } | undefined;
    if (!parent) {
      issues.push(makeIssue("session.parent.missing", "error", "session.parent_id", "Parent session does not exist", "The referenced parent is not in the database.", "Clear the parent id.", "session"));
    } else if (sessionAfter.parent_id !== sessionBefore.parent_id) {
      let cursor: string | null = sessionAfter.parent_id;
      let depth = 0;
      while (cursor && depth < 100) {
        if (cursor === sessionId) {
          issues.push(makeIssue("session.parent.cycle", "error", "session.parent_id", "Parent chain creates a cycle", "Following parent ids from this session leads back to itself.", "Choose a different parent or clear it.", "session"));
          break;
        }
        const row = db.prepare("SELECT parent_id FROM session_v2 WHERE id = ?").get(cursor) as { parent_id: string | null } | undefined;
        cursor = row?.parent_id ?? null;
        depth += 1;
      }
    }
  }

  // ---- project fields -----------------------------------------------------
  const draftProject = draft.project ?? {};
  for (const [field, rawValue] of Object.entries(draftProject)) {
    if (field === "directories") continue;
    if (!isProjectColumnEditable(field) || !hasColumn("project", field)) {
      issues.push(makeIssue(`draft.project.${field}.unknown`, "error", `project.${field}`, "Project field cannot be edited", `"${field}" is not writable in this OpenCode schema.`, "Reload the session; the field list may be stale.", "apply"));
      continue;
    }
    const value = coerce(rawValue, field, "project", `project.${field}`, issues);
    if (value === undefined) continue;
    const raw = rawProject[field];
    const isJson = PROJECT_JSON_FIELDS.has(field);
    const changed = isJson ? jsonColumnChanged(raw, value) : scalarChanged(raw, value);
    if (!changed) continue;
    if (typeof raw === "string" && isJson) {
      try { JSON.parse(raw); } catch { projectRaw[field] = raw; }
    }
    (projectAfter as unknown as Record<string, Json>)[field] = value;
    ops.push({
      op: "project.set",
      field: field as keyof Project,
      before: projectBefore[field as keyof Project],
      after: value,
      before_raw: projectRaw[field] ?? null,
      after_raw: null,
    });
  }

  const sessionCount = (db
    .prepare("SELECT COUNT(*) AS c FROM session_v2 WHERE project_id = ?")
    .get(sessionBefore.project_id) as { c: number }).c;
  const directoriesBefore = readProjectDirectories(sessionBefore.project_id);
  let directoriesAfter = directoriesBefore;
  const dirsAdded: string[] = [];
  const dirsRemoved: string[] = [];
  if (Array.isArray(draftProject.directories)) {
    const wanted = new Map<string, ProjectDirectory>();
    for (const [index, entry] of draftProject.directories.entries()) {
      if (!isAbsolutePath(entry.directory)) {
        // validateProjectValues reports this with the right path; skip writing it.
        continue;
      }
      const existing = directoriesBefore.find((row) => row.directory === entry.directory);
      const row: ProjectDirectory = {
        project_id: sessionBefore.project_id,
        directory: entry.directory,
        type: entry.type ?? existing?.type ?? null,
        strategy: entry.strategy ?? existing?.strategy ?? null,
        time_created: existing?.time_created ?? Date.now(),
      };
      const key = entry.directory.toLowerCase();
      if (wanted.has(key)) {
        issues.push(makeIssue(`project.directories.${index}.duplicate`, "warning", `project.directories.${index}`, "Duplicate project directory", "The same folder is registered twice.", "Remove the duplicate.", "project"));
        continue;
      }
      wanted.set(key, row);
    }
    const wantedExact = new Map([...wanted.values()].map((row) => [row.directory, row]));
    for (const row of directoriesBefore) {
      if (!wantedExact.has(row.directory)) {
        ops.push({ op: "dir.remove", row });
        dirsRemoved.push(row.directory);
      }
    }
    for (const row of wanted.values()) {
      if (!directoriesBefore.some((existing) => existing.directory === row.directory)) {
        ops.push({ op: "dir.add", row });
        dirsAdded.push(row.directory);
      }
    }
    directoriesAfter = [...wanted.values()];
  }

  const projectExistsAfter = Boolean(
    db.prepare("SELECT 1 FROM project WHERE id = ?").get(sessionAfter.project_id),
  );
  const projectTouched =
    ops.some((op) => op.op === "project.set") || dirsAdded.length > 0 || dirsRemoved.length > 0;
  if (sessionAfter.project_id !== sessionBefore.project_id && projectTouched) {
    issues.push(makeIssue("draft.project.move", "error", "session.project_id", "Cannot move the session and edit its old project in one write", "Recast applies project edits to the project the session belonged to when you loaded it. Moving the session at the same time would make the target ambiguous.", "Apply the project edits first, then move the session.", "apply"));
  }

  // ---- instructions -------------------------------------------------------
  const instructionsBefore = readInstructions(sessionId);
  let instructionsAfter = instructionsBefore;
  if (draft.instructions) {
    const entriesAfter = draft.instructions.entries.map((entry) => ({ ...entry })) as InstructionEntry[];
    const stateAfter = draft.instructions.state
      ? ({ ...draft.instructions.state })
      : null;
    const beforeMap = new Map(instructionsBefore.entries.map((entry) => [entry.key, entry]));
    const afterMap = new Map(entriesAfter.map((entry) => [entry.key, entry]));

    for (const [key, after] of afterMap) {
      const before = beforeMap.get(key) ?? null;
      if (before && canonical(before.value) === canonical(after.value) && before.removed === after.removed) continue;
      ops.push({
        op: "entry.set",
        key,
        before,
        after: {
          key,
          value: after.value,
          removed: Boolean(after.removed),
          time_created: after.time_created || Date.now(),
          time_updated: Date.now(),
          ...(after.value_raw ? { value_raw: after.value_raw } : {}),
        },
      });
    }
    for (const [key, before] of beforeMap) {
      if (!afterMap.has(key)) {
        ops.push({ op: "entry.set", key, before, after: null });
      }
    }

    if (draft.instructions.state) {
      if (!instructionsBefore.state || canonical(instructionsBefore.state) !== canonical(stateAfter)) {
        ops.push({ op: "state.set", before: instructionsBefore.state, after: stateAfter });
      }
    } else if (instructionsBefore.state) {
      ops.push({ op: "state.set", before: instructionsBefore.state, after: null });
    }
    instructionsAfter = { entries: entriesAfter, state: stateAfter };
  }

  // ---- messages -----------------------------------------------------------
  const deletedIds = new Set(draft.deleted_message_ids ?? []);
  const draftMessages = draft.messages ?? [];
  const requestedIds = new Set<string>(deletedIds);
  for (const entry of draftMessages) {
    if (entry.id) requestedIds.add(entry.id);
  }
  const hasMessageWork = requestedIds.size > 0 || draftMessages.some((entry) => entry.id === null);

  // One batch read for every message the draft touches. The previous code ran a
  // separate message + parts query per edited or deleted row, which is an N+1.
  const loadedMessages = readMessageDetails(sessionId, [...requestedIds]);
  const allSeqRows = hasMessageWork
    ? (db.prepare("SELECT id, seq FROM session_message WHERE session_id = ?").all(sessionId) as { id: string; seq: number }[])
    : [];
  const seqMap = new Map<number, string>(allSeqRows.map((row) => [row.seq, row.id]));
  let maxSeq = allSeqRows.reduce((max, row) => Math.max(max, row.seq), 0);

  // Compaction references are only needed to warn about a deletion. Reading and
  // parsing every compaction row on a title-only validation was wasted work.
  const compactionRefs = new Set<string>();
  if (deletedIds.size > 0) {
    const compactionRows = db
      .prepare("SELECT id, data FROM session_message WHERE session_id = ? AND type = 'compaction'")
      .all(sessionId) as { id: string; data: string }[];
    for (const row of compactionRows) {
      try {
        const data = JSON.parse(row.data) as Json;
        if (plainObject(data) && plainObject(data.metadata) && typeof data.metadata.keepID === "string") {
          compactionRefs.add(data.metadata.keepID);
        }
      } catch {
        // Unparsable compaction rows are reported elsewhere.
      }
    }
  }

  const touched = new Map<string, MessageDetail>();
  const inserted: { draft: DraftMessage; message: MessageDetail }[] = [];
  const updateOps: Op[] = [];
  const deleteOps: Op[] = [];
  const insertIds: Record<string, string> = {};
  let partCount = 0;

  const draftMessagesById = new Map<string, DraftMessage>();
  for (const entry of draftMessages) {
    if (entry.id) {
      if (draftMessagesById.has(entry.id)) {
        issues.push(makeIssue(`draft.messages.${entry.id}.duplicate`, "error", `messages.${entry.id}`, "Message appears twice in the request", "One message can only be edited once per write.", "Reload the session and try again.", "apply"));
        continue;
      }
      draftMessagesById.set(entry.id, entry);
    }
  }

  type PendingUpdate = { draft: DraftMessage; current: MessageDetail; after: MessageDetail };
  const pendingUpdates: PendingUpdate[] = [];

  for (const id of deletedIds) {
    if (draftMessagesById.has(id)) {
      issues.push(makeIssue(`draft.messages.${id}.conflict`, "error", `messages.${id}`, "Message is both edited and deleted", "A row cannot be updated and removed in the same write.", "Choose one action.", "apply"));
      continue;
    }
    const current = loadedMessages.get(id);
    if (!current) {
      issues.push(makeIssue(`draft.messages.${id}.missing`, "error", `messages.${id}`, "Message to delete no longer exists", "The database changed since this session was loaded.", "Reload the session and stage the edit again.", "apply"));
      continue;
    }
    deleteOps.push({ op: "message.delete", message: current });
    touched.set(id, current);
    if (compactionRefs.has(id)) {
      issues.push(makeIssue(`draft.messages.${id}.compaction`, "warning", `messages.${id}`, "A compaction summary points at this message", "The compaction metadata has keepID set to this message. Deleting it leaves a dangling reference.", "Edit the compaction metadata first, or keep the message.", "apply"));
    }
  }

  for (const entry of draftMessages) {
    if (!entry.id) continue;
    const current = loadedMessages.get(entry.id);
    if (!current) {
      issues.push(makeIssue(`draft.messages.${entry.id}.missing`, "error", `messages.${entry.id}`, "Message no longer exists", "The database changed since this session was loaded.", "Reload the session and stage the edit again.", "apply"));
      continue;
    }
    if (deletedIds.has(entry.id)) continue;

    if (!plainObject(entry.data)) {
      issues.push(makeIssue(`draft.messages.${entry.id}.data`, "error", `messages.${entry.id}.data`, "Message data must be an object", "OpenCode expects fields such as text, time and metadata inside an object.", "Restore the object shape.", "message"));
    }
    ensureSerializable(entry.data, `messages.${entry.id}.data`, issues);

    const existingParts = new Map(current.parts.map((part) => [part.ordinal, part]));
    const parts = normalizeParts(entry, entry.id, sessionId, existingParts, issues);
    partCount += parts.length;
    const after: MessageDetail = {
      id: current.id,
      session_id: current.session_id,
      type: entry.type,
      seq: entry.seq ?? current.seq,
      time_created: entry.time_created ?? current.time_created,
      time_updated: entry.time_updated ?? current.time_updated,
      data: (plainObject(entry.data) ? entry.data : {}),
      parts,
    };

    if (changedFields(current, after).length === 0) {
      touched.set(entry.id, current);
      continue;
    }
    pendingUpdates.push({ draft: entry, current, after });
  }

  // Two-phase sequence handling: free every old seq first, so swapping two
  // messages does not look like a collision while the swap is half-applied.
  for (const op of deleteOps) {
    if (op.op === "message.delete") seqMap.delete(op.message.seq);
  }
  for (const pending of pendingUpdates) seqMap.delete(pending.current.seq);

  for (const pending of pendingUpdates) {
    const collision = seqMap.get(pending.after.seq);
    if (collision) {
      issues.push(makeIssue(`draft.messages.${pending.after.id}.seq.conflict`, "error", `messages.${pending.after.id}.seq`, "Sequence number collides with another message", `Message ${collision} already uses seq ${pending.after.seq}.`, "Choose a free seq.", "message"));
    } else {
      seqMap.set(pending.after.seq, pending.after.id);
    }
    updateOps.push({ op: "message.set", id: pending.after.id, before: pending.current, after: pending.after });
    touched.set(pending.after.id, pending.after);
  }

  for (const entry of draftMessages) {
    if (entry.id) continue;
    if (!plainObject(entry.data)) {
      issues.push(makeIssue(`draft.messages.${entry.client_key}.data`, "error", `messages.new.${entry.client_key}.data`, "New message data must be an object", "A message row needs a JSON object.", "Add the message fields.", "message"));
      continue;
    }
    ensureSerializable(entry.data, `messages.${entry.client_key}.data`, issues);
    const id = generateMessageId(db);
    insertIds[entry.client_key] = id;
    let seq = entry.seq ?? maxSeq + 1;
    if (!Number.isInteger(seq) || seq <= 0) seq = maxSeq + 1;
    const collision = seqMap.get(seq);
    if (collision) {
      issues.push(makeIssue(`draft.messages.${entry.client_key}.seq`, "error", `messages.new.${entry.client_key}.seq`, "Sequence number is already used", `Message ${collision} uses seq ${seq}.`, "Leave seq empty to append automatically.", "message"));
      seq = maxSeq + 1;
    }
    seqMap.set(seq, id);
    maxSeq = Math.max(maxSeq, seq);
    const now = Date.now();
    const parts = normalizeParts(entry, id, sessionId, new Map(), issues);
    partCount += parts.length;
    const message: MessageDetail = {
      id,
      session_id: sessionId,
      type: entry.type,
      seq,
      time_created: entry.time_created ?? now,
      time_updated: entry.time_updated ?? entry.time_created ?? now,
      data: entry.data,
      parts,
    };
    inserted.push({ draft: entry, message });
  }

  if (deletedIds.size > 0) {
    const remaining = allSeqRows.filter((row) => !deletedIds.has(row.id)).length;
    if (remaining === 0) {
      issues.push(makeIssue("draft.session.empty", "warning", "messages", "This write deletes every message", "The session will be empty but still exists. Its title and settings remain.", "Archive the session instead if you want it out of the way.", "apply"));
    }
  }

  // Sequential operations keep deletes before inserts and avoid seq reuse.
  ops.push(...deleteOps, ...updateOps);
  for (const pending of inserted) {
    ops.push({ op: "message.insert", message: pending.message, client_key: pending.draft.client_key });
  }

  for (const message of touched.values()) {
    if (deletedIds.has(message.id)) continue;
    issues.push(...validateMessage(message, seqMap, { isNew: false, sessionId }));
  }
  for (const pending of inserted) {
    issues.push(...validateMessage(pending.message, seqMap, { isNew: true, sessionId }));
  }

  if (touchSession && ops.length > 0) {
    const now = Date.now();
    if (sessionBefore.time_updated !== now) {
      ops.push({
        op: "session.set",
        field: "time_updated",
        before: sessionBefore.time_updated,
        after: now,
        before_raw: null,
        after_raw: null,
      });
      sessionAfter.time_updated = now;
    }
  }

  // ---- validation on the resulting state ---------------------------------
  const parentExists = sessionAfter.parent_id
    ? Boolean(db.prepare("SELECT 1 FROM session_v2 WHERE id = ?").get(sessionAfter.parent_id))
    : undefined;
  const slugCount = (db
    .prepare("SELECT COUNT(*) AS c FROM session_v2 WHERE project_id = ? AND slug = ? AND id <> ?")
    .get(sessionAfter.project_id, sessionAfter.slug, sessionId) as { c: number }).c + 1;

  issues.push(
    ...validateSessionValues(sessionAfter, {
      projectExists: projectExistsAfter,
      parentExists,
      sessionCountBySlug: slugCount,
      projectCount: sessionCount,
    }),
  );
  issues.push(...validateProjectValues(projectAfter, directoriesAfter, sessionCount));
  issues.push(...validateInstructions(instructionsAfter));

  const busy = isSessionBusy(sessionBefore);
  if (conflict) {
    issues.push(makeIssue("base.conflict", "error", "session", "The session changed on disk since you loaded it", "Another process wrote to this session after it was opened here. Recast refuses to overwrite those changes silently.", "Reload the session and re-apply your staged edits, or discard them.", "apply"));
  }

  // ---- diff ---------------------------------------------------------------
  const diff = buildDiff(ops);

  const projectLevelChange =
    diff.project.length > 0 || diff.directories_added.length > 0 || diff.directories_removed.length > 0;
  if (projectLevelChange) {
    const otherBusy = countBusySessionsInProject(sessionAfter.project_id, sessionId);
    if (otherBusy > 0) {
      issues.push(makeIssue(
        "project.busy",
        "warning",
        "project",
        `${otherBusy} other session${otherBusy === 1 ? " is" : "s are"} working in this project`,
        "Project and folder changes apply to every session in the project, including turns that are still running.",
        "Wait for those turns to finish, or acknowledge the warning to write anyway.",
        "apply",
      ));
    }
  }

  return {
    ops,
    diff,
    issues: dedupeIssues(issues),
    stats: {
      messages: touched.size + inserted.length,
      parts: partCount,
      changed_rows: ops.length,
    },
    session_after: sessionAfter,
    project_after: projectAfter,
    directories_after: directoriesAfter,
    instructions_after: instructionsAfter,
    current_hash,
    conflict,
    busy,
    insert_ids: insertIds,
    has_errors: issues.some((entry) => entry.severity === "error"),
  };
}

function dedupeIssues(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  const out: Issue[] = [];
  for (const entry of issues) {
    const key = `${entry.severity}:${entry.path}:${entry.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  const order: Record<Issue["severity"], number> = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity] || a.path.localeCompare(b.path));
}

function buildDiff(ops: Op[]): DiffSummary {  const summary: DiffSummary = {
    session: [],
    project: [],
    directories_added: [],
    directories_removed: [],
    instructions: [],
    messages_updated: [],
    messages_inserted: [],
    messages_deleted: [],
    total: 0,
  };

  for (const op of ops) {
    switch (op.op) {
      case "session.set": {
        const meta = SESSION_FIELD_MAP.get(String(op.field));
        summary.session.push(fieldDiff(`session.${op.field}`, meta?.label ?? String(op.field), op.before, op.after, meta?.risk ?? "medium"));
        break;
      }
      case "project.set": {
        const label = String(op.field).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
        const risk: FieldDiff["risk"] = ["worktree", "commands", "sandboxes"].includes(String(op.field)) ? "high" : "low";
        summary.project.push(fieldDiff(`project.${op.field}`, label, op.before, op.after, risk));
        break;
      }
      case "dir.add":
        summary.directories_added.push(op.row.directory);
        break;
      case "dir.remove":
        summary.directories_removed.push(op.row.directory);
        break;
      case "entry.set":
        summary.instructions.push(
          fieldDiff(`instructions.${op.key}`, op.key, op.before?.value ?? null, op.after?.value ?? null, "medium"),
        );
        break;
      case "state.set":
        summary.instructions.push(
          fieldDiff("instructions.state", "Instruction state", op.before ? (op.before as unknown as Json) : null, op.after ? (op.after as unknown as Json) : null, "medium"),
        );
        break;
      case "message.set": {
        const fields = changedFields(op.before, op.after);
        summary.messages_updated.push({ id: op.id, label: messageLabel(op.after), fields, preview: messagePreview(op.after) });
        break;
      }
      case "message.insert":
        summary.messages_inserted.push({ id: op.message.id, label: messageLabel(op.message), fields: ["message"], client_key: op.client_key, preview: messagePreview(op.message) });
        break;
      case "message.delete":
        summary.messages_deleted.push({ id: op.message.id, label: messageLabel(op.message), fields: ["message"] });
        break;
    }
  }
  summary.total =
    summary.session.length +
    summary.project.length +
    summary.directories_added.length +
    summary.directories_removed.length +
    summary.instructions.length +
    summary.messages_updated.length +
    summary.messages_inserted.length +
    summary.messages_deleted.length;
  return summary;
}

export function diffFromOps(ops: Op[]): DiffSummary {
  return buildDiff(ops);
}
