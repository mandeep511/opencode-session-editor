import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type {
  AgentApplyRequest,
  AgentApplyResult,
  AgentBackup,
  AgentCapabilities,
  AgentMessage,
  AgentPart,
  AgentSessionDetail,
  AgentSessionRow,
  AgentWarning,
} from "../../shared/agents";
import type { Json } from "../../shared/types";
import { createFileBackup, pruneAgentBackups } from "./backup";
import { newestNumbered } from "./paths";
import { agentProcesses } from "./processes";
import { atomicWrite, clampText, readText, sha256, stringOrNull } from "./util";

export interface CodexContext {
  home: string;
  desktopDirs: string[];
  backupsRoot: string;
}

interface CodexStore {
  root: string;
  stateDb: string | null;
  historyDb: string | null;
  sessionIndex: string | null;
}

interface ThreadRow {
  id: string;
  rollout_path: string;
  created_at: number;
  updated_at: number;
  source: string;
  model_provider: string;
  cwd: string;
  title: string;
  tokens_used: number;
  archived: number;
  archived_at: number | null;
  git_branch: string | null;
  cli_version: string;
  first_user_message: string;
  model: string | null;
  reasoning_effort: string | null;
  created_at_ms: number | null;
  updated_at_ms: number | null;
  thread_source: string | null;
  preview: string;
  name: string | null;
  is_pinned: number;
  project_id: string | null;
  originator: string | null;
  sandbox_policy: string;
  approval_mode: string;
  agent_nickname: string | null;
  agent_role: string | null;
  memory_mode: string;
  [key: string]: unknown;
}

interface ItemRow {
  thread_id: string;
  turn_id: string;
  item_id: string;
  rollout_ordinal: number;
  created_at_ms: number;
  item_json: string;
  item_type: string;
  updated_at_ordinal: number;
  started_at_ms: number | null;
  completed_at_ms: number | null;
}

interface ThreadStore {
  state: string;
  history: string;
  sessionIndex: string | null;
  thread: ThreadRow;
  project: string | null;
  items: ItemRow[];
}

let storeCache: { at: number; stores: CodexStore[] } | null = null;
const STORE_TTL = 10_000;

function usableDatabase(file: string | null): string | null {
  if (!file) return null;
  try {
    const fd = fs.openSync(file, "r");
    fs.closeSync(fd);
    return file;
  } catch {
    return null;
  }
}

function discoverStores(ctx: CodexContext, force = false): CodexStore[] {
  if (!force && storeCache && Date.now() - storeCache.at < STORE_TTL) return storeCache.stores;
  const roots = [ctx.home, ...ctx.desktopDirs];
  const out: CodexStore[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    if (!root || seen.has(root)) continue;
    seen.add(root);
    const candidates = [root, path.join(root, ".codex")];
    for (const candidate of candidates) {
      let stat: fs.Stats;
      try { stat = fs.statSync(candidate); } catch { continue; }
      if (!stat.isDirectory()) continue;
      const stateDb = usableDatabase(newestNumbered(candidate, "state_", ".sqlite"));
      const historyDb = usableDatabase(newestNumbered(candidate, "thread_history_", ".sqlite"));
      if (!stateDb && !historyDb) continue;
      const index = path.join(candidate, "session_index.jsonl");
      out.push({
        root: candidate,
        stateDb,
        historyDb,
        sessionIndex: fs.existsSync(index) ? index : null,
      });
    }
  }
  storeCache = { at: Date.now(), stores: out };
  return out;
}

function openReadOnly(file: string): Database.Database {
  return new Database(file, { readonly: true, fileMustExist: true, timeout: 4_000 });
}

function threadColumns(db: Database.Database): Set<string> {
  try {
    return new Set(db.prepare("PRAGMA table_info(threads)").all().map((row) => String((row as { name: unknown }).name)));
  } catch {
    return new Set();
  }
}

function threadRows(store: CodexStore): ThreadRow[] {
  if (!store.stateDb) return [];
  let db: Database.Database | null = null;
  try {
    db = openReadOnly(store.stateDb);
    if (!threadColumns(db).has("id")) return [];
    const rows = db.prepare("SELECT * FROM threads").all() as ThreadRow[];
    return rows;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

function itemCounts(store: CodexStore): Map<string, number> {
  const out = new Map<string, number>();
  if (!store.historyDb) return out;
  let db: Database.Database | null = null;
  try {
    db = openReadOnly(store.historyDb);
    const rows = db.prepare(
      "SELECT thread_id, COUNT(*) AS c FROM thread_items WHERE item_type IN ('userMessage','agentMessage') GROUP BY thread_id",
    ).all() as { thread_id: string; c: number }[];
    for (const row of rows) out.set(row.thread_id, Number(row.c) || 0);
  } catch {
    // Counts are informational; a schema change must not hide the session.
  } finally {
    db?.close();
  }
  return out;
}

function busyThreads(store: CodexStore): Set<string> {
  const out = new Set<string>();
  if (!store.historyDb) return out;
  let db: Database.Database | null = null;
  try {
    db = openReadOnly(store.historyDb);
    const rows = db.prepare("SELECT DISTINCT thread_id FROM thread_turns WHERE status = 'inProgress'").all() as { thread_id: string }[];
    for (const row of rows) out.add(row.thread_id);
  } catch {
    // ignore
  } finally {
    db?.close();
  }
  return out;
}

function projectRows(store: CodexStore): Map<string, { name: string; path: string | null }> {
  const out = new Map<string, { name: string; path: string | null }>();
  if (!store.stateDb) return out;
  let db: Database.Database | null = null;
  try {
    db = openReadOnly(store.stateDb);
    const projects = db.prepare("SELECT id, name FROM projects").all() as { id: string; name: string }[];
    const roots = db.prepare("SELECT project_id, path FROM project_roots ORDER BY position").all() as { project_id: string; path: string }[];
    const firstRoot = new Map<string, string>();
    for (const root of roots) if (!firstRoot.has(root.project_id)) firstRoot.set(root.project_id, root.path);
    for (const project of projects) out.set(project.id, { name: project.name, path: firstRoot.get(project.id) ?? null });
  } catch {
    // Older state databases may not have projects.
  } finally {
    db?.close();
  }
  return out;
}

function cleanCwd(cwd: string): string {
  return cwd.replace(/^\\\\\?\\/, "");
}

function isSubagent(thread: ThreadRow): boolean {
  const source = typeof thread.source === "string" ? thread.source : "";
  return /"subagent"/.test(source) || /"thread_spawn"/.test(source) || Boolean(thread.agent_nickname);
}

function titleOf(thread: ThreadRow): string {
  const raw = stringOrNull(thread.name) ?? stringOrNull(thread.title) ?? stringOrNull(thread.first_user_message) ?? "Untitled thread";
  return clampText(raw, 90);
}

function timeMs(thread: ThreadRow, field: "created" | "updated"): number | null {
  const ms = field === "created" ? thread.created_at_ms : thread.updated_at_ms;
  if (typeof ms === "number" && Number.isFinite(ms)) return ms;
  const seconds = field === "created" ? thread.created_at : thread.updated_at;
  return typeof seconds === "number" && Number.isFinite(seconds) ? seconds * 1000 : null;
}

export function listCodexSessions(ctx: CodexContext, query = ""): AgentSessionRow[] {
  const stores = discoverStores(ctx);
  const needle = query.trim().toLowerCase();
  const rows: AgentSessionRow[] = [];
  const seen = new Set<string>();
  for (const store of stores) {
    const counts = itemCounts(store);
    const busy = busyThreads(store);
    const projects = projectRows(store);
    for (const thread of threadRows(store)) {
      if (seen.has(thread.id)) continue;
      seen.add(thread.id);
      const project = thread.project_id ? projects.get(thread.project_id) : undefined;
      const directory = cleanCwd(thread.cwd ?? "");
      const row: AgentSessionRow = {
        key: `codex:${thread.id}`,
        agent: "codex",
        id: thread.id,
        title: titleOf(thread),
        project: project?.name || (directory ? path.basename(directory) : "Codex"),
        directory: directory || project?.path || "",
        created_at: timeMs(thread, "created"),
        updated_at: timeMs(thread, "updated"),
        message_count: counts.get(thread.id) ?? 0,
        model: stringOrNull(thread.model),
        archived: Number(thread.archived) === 1,
        path: thread.rollout_path ?? "",
        preview: clampText(stringOrNull(thread.preview) ?? thread.first_user_message ?? "", 200),
        busy: busy.has(thread.id),
        editable: true,
        subagent: isSubagent(thread),
      };
      if (needle) {
        const haystack = `${row.title}\n${row.project}\n${row.directory}\n${row.preview}`.toLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      rows.push(row);
    }
  }
  return rows.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
}

export function codexStats(ctx: CodexContext): { sessions: number; projects: number; last_activity: number | null; version: string | null; subagents: number } {
  const rows = listCodexSessions(ctx);
  const main = rows.filter((row) => !row.subagent);
  const projects = new Set(main.map((row) => row.project.toLowerCase()));
  let version: string | null = null;
  for (const store of discoverStores(ctx)) {
    const threads = threadRows(store);
    version = threads.find((thread) => thread.cli_version)?.cli_version ?? version;
  }
  return {
    sessions: main.length,
    projects: projects.size,
    last_activity: main[0]?.updated_at ?? null,
    version,
    subagents: rows.length - main.length,
  };
}

function findThread(ctx: CodexContext, id: string): ThreadStore | null {
  for (const store of discoverStores(ctx)) {
    if (!store.stateDb || !store.historyDb) continue;
    let state: Database.Database | null = null;
    let history: Database.Database | null = null;
    try {
      state = openReadOnly(store.stateDb);
      const thread = state.prepare("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | undefined;
      if (!thread) continue;
      const project = thread.project_id
        ? (projectRows(store).get(thread.project_id)?.name ?? null)
        : null;
      history = openReadOnly(store.historyDb);
      const items = history.prepare(
        "SELECT thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type, updated_at_ordinal, started_at_ms, completed_at_ms FROM thread_items WHERE thread_id = ? ORDER BY rollout_ordinal",
      ).all(id) as ItemRow[];
      return { state: store.stateDb, history: store.historyDb, sessionIndex: store.sessionIndex, thread, project, items };
    } catch {
      // try the next store
    } finally {
      state?.close();
      history?.close();
    }
  }
  return null;
}

function parseJson(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((block) => {
      if (typeof block === "string") return block;
      if (!block || typeof block !== "object") return "";
      const item = block as Record<string, unknown>;
      return typeof item.text === "string" ? item.text : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

function addPart(parts: AgentPart[], value: Omit<AgentPart, "editable"> & { editable?: boolean }): void {
  parts.push({ ...value, editable: value.type === "text" ? value.editable !== false : false });
}

function normalizeItem(item: ItemRow): AgentMessage | null {
  const data = parseJson(item.item_json);
  if (!data) return null;
  const type = stringOrNull(data.type) ?? item.item_type;
  const created = item.completed_at_ms ?? item.started_at_ms ?? item.created_at_ms ?? null;
  const parts: AgentPart[] = [];
  const base = {
    id: item.item_id,
    created_at: created,
    meta: { ordinal: item.rollout_ordinal, ...(item.turn_id ? { turn: item.turn_id } : {}) },
  };
  if (type === "userMessage") {
    const content = data.content;
    if (Array.isArray(content)) {
      content.forEach((block, index) => {
        if (!block || typeof block !== "object") return;
        const entry = block as Record<string, unknown>;
        if (typeof entry.text === "string") addPart(parts, { id: `b:${index}`, type: "text", text: entry.text, editable: true });
      });
    } else if (typeof content === "string") {
      addPart(parts, { id: "text", type: "text", text: content, editable: true });
    }
    if (parts.length === 0) return null;
    return { ...base, role: "user", label: "You", parts, editable: true };
  }
  if (type === "agentMessage") {
    const text = stringOrNull(data.text) ?? contentText(data.content);
    if (!text) return null;
    addPart(parts, { id: "text", type: "text", text, editable: true });
    const phase = stringOrNull(data.phase);
    return {
      ...base,
      role: "assistant",
      label: "Codex",
      parts,
      editable: true,
      meta: { ...base.meta, ...(phase ? { phase } : {}) },
    };
  }
  if (type === "reasoning") {
    const summary = Array.isArray(data.summary) ? data.summary.filter((entry): entry is string => typeof entry === "string") : [];
    const raw = Array.isArray(data.content) ? data.content.filter((entry): entry is string => typeof entry === "string") : [];
    const text = [...summary, ...raw].join("\n\n").trim();
    if (!text) return null;
    addPart(parts, { id: "summary", type: "thinking", text, meta: "Reasoning summary" });
    return { ...base, role: "assistant", label: "Reasoning", parts, editable: false };
  }
  if (type === "commandExecution") {
    const command = Array.isArray(data.command) ? data.command.join(" ") : stringOrNull(data.command) ?? "";
    const output = stringOrNull(data.aggregatedOutput) ?? stringOrNull(data.output) ?? "";
    addPart(parts, {
      id: "command",
      type: "tool",
      name: "shell",
      input: { command, cwd: stringOrNull(data.cwd) },
      output: output.slice(0, 30_000),
      state: data.status === "failed" ? "error" : data.status === "in_progress" ? "pending" : "ok",
      meta: typeof data.exitCode === "number" ? `exit ${data.exitCode}` : undefined,
    });
    return { ...base, role: "tool", label: "Command", parts, editable: false };
  }
  if (type === "mcpToolCall") {
    addPart(parts, {
      id: "call",
      type: "tool",
      name: `${stringOrNull(data.server) ?? "mcp"}.${stringOrNull(data.tool) ?? "tool"}`,
      input: (data.arguments ?? null) as Json,
      output: data.result ? JSON.stringify(data.result).slice(0, 30_000) : stringOrNull(data.error) ?? "",
      state: data.error ? "error" : "ok",
      meta: typeof data.durationMs === "number" ? `${data.durationMs} ms` : undefined,
    });
    return { ...base, role: "tool", label: "MCP tool", parts, editable: false };
  }
  if (type === "fileChange") {
    const changes = Array.isArray(data.changes) ? data.changes : [];
    for (const [index, change] of changes.entries()) {
      if (!change || typeof change !== "object") continue;
      const entry = change as Record<string, unknown>;
      const kind = entry.kind && typeof entry.kind === "object" ? stringOrNull((entry.kind as Record<string, unknown>).type) : null;
      addPart(parts, {
        id: `change:${index}`,
        type: "tool",
        name: kind ? `file ${kind}` : "file change",
        input: { path: stringOrNull(entry.path) },
        output: stringOrNull(entry.diff)?.slice(0, 20_000) ?? "",
        state: "ok",
      });
    }
    if (parts.length === 0) return null;
    return { ...base, role: "tool", label: "Files", parts, editable: false };
  }
  if (type === "webSearch") {
    addPart(parts, { id: "search", type: "tool", name: "web search", input: (data.action ?? data) as Json, output: contentText(data.results), state: "ok" });
    return { ...base, role: "tool", label: "Web search", parts, editable: false };
  }
  if (type === "imageGeneration") {
    addPart(parts, { id: "image", type: "tool", name: "image generation", input: { prompt: stringOrNull(data.revisedPrompt) ?? stringOrNull(data.prompt) ?? "" }, output: stringOrNull(data.status) ?? "", state: "ok" });
    return { ...base, role: "tool", label: "Image", parts, editable: false };
  }
  if (type === "imageView") {
    addPart(parts, { id: "image", type: "image", text: "Image viewed", meta: stringOrNull(data.path) ?? undefined });
    return { ...base, role: "tool", label: "Image", parts, editable: false };
  }
  if (type === "sleep") {
    const duration = typeof data.durationMs === "number" ? `${Math.round(data.durationMs / 1000)}s` : "a moment";
    addPart(parts, { id: "sleep", type: "notice", text: `Slept for ${duration}` });
    return { ...base, role: "system", label: "Sleep", parts, editable: false };
  }
  if (type === "contextCompaction") {
    addPart(parts, { id: "compact", type: "notice", text: "Context compacted" });
    return { ...base, role: "system", label: "Compaction", parts, editable: false };
  }
  if (type === "subAgentActivity" || type === "collabAgentToolCall") {
    addPart(parts, { id: "agent", type: "notice", text: stringOrNull(data.message) ?? stringOrNull(data.status) ?? "Subagent activity" });
    return { ...base, role: "system", label: "Subagent", parts, editable: false };
  }
  const notice = stringOrNull(data.text) ?? stringOrNull(data.message) ?? stringOrNull(data.status);
  if (!notice) return null;
  addPart(parts, { id: "notice", type: "notice", text: notice });
  return { ...base, role: "system", label: type, parts, editable: false };
}

function baseHash(store: ThreadStore): string {
  const stat = (file: string): string => {
    try {
      const info = fs.statSync(file);
      return `${info.mtimeMs}:${info.size}`;
    } catch {
      return "missing";
    }
  };
  const items = store.items.map((item) => `${item.item_id}:${item.item_json}`).join("\n");
  return sha256(`${stat(store.history)}|${stat(store.state)}|${store.thread.updated_at_ms ?? store.thread.updated_at}|${store.thread.name ?? ""}|${items}`);
}

function capabilitiesFor(): AgentCapabilities {
  return {
    browse: true,
    edit_title: true,
    edit_messages: true,
    edit_tools: false,
    edit_memories: false,
    history: false,
    restore: true,
  };
}

function rolloutMode(store: ThreadStore): "jsonl" | "compressed" | "missing" {
  const file = store.thread.rollout_path;
  try {
    if (file.endsWith(".jsonl") && fs.existsSync(file)) return "jsonl";
    if (file.endsWith(".zst") || fs.existsSync(`${file}.zst`)) return "compressed";
  } catch {
    // fall through
  }
  return "missing";
}

export function readCodexSession(
  ctx: CodexContext,
  id: string,
  page: { offset: number | null; limit: number } = { offset: null, limit: 300 },
): AgentSessionDetail | null {
  const store = findThread(ctx, id);
  if (!store) return null;
  const messages: AgentMessage[] = [];
  let malformed = 0;
  for (const item of store.items) {
    if (!parseJson(item.item_json)) { malformed += 1; continue; }
    const message = normalizeItem(item);
    if (message) messages.push(message);
  }
  const processes = agentProcesses().codex;
  const mode = rolloutMode(store);
  const warnings: AgentWarning[] = [];
  if (processes.length > 0) {
    warnings.push({
      tone: "warn",
      title: "Codex is running",
      detail: "Recast uses SQLite's own backup API and a transaction, but Codex may keep the old turn in memory until the thread is reopened.",
    });
  }
  if (mode === "missing") {
    warnings.push({
      tone: "warn",
      title: "The rollout archive is missing",
      detail: "Codex has a searchable history index but no rollout file at the recorded path. Edits update the index; Codex may rebuild it from another copy.",
    });
  } else if (mode === "compressed") {
    warnings.push({
      tone: "info",
      title: "The rollout is compressed",
      detail: "Recast edits Codex's history index and leaves the .jsonl.zst archive untouched. Codex may prefer the archive on a rebuild.",
    });
  }
  if (malformed > 0) {
    warnings.push({
      tone: "warn",
      title: `${malformed} history item${malformed === 1 ? "" : "s"} cannot be parsed`,
      detail: "They are not shown and will not be touched.",
    });
  }
  if (isSubagent(store.thread)) {
    warnings.push({
      tone: "info",
      title: "Subagent thread",
      detail: "This thread was spawned by another Codex agent. Editing it does not change its parent.",
    });
  }
  warnings.push({
    tone: "info",
    title: "Message edits are display-only",
    detail: "Codex rebuilds the model's context from the rollout archive. Editing a message here changes what Codex shows on this device, not what the next turn sends to the model.",
  });
  const directory = cleanCwd(store.thread.cwd ?? "");
  const totalParts = messages.reduce((total, message) => total + message.parts.length, 0);
  const limit = Math.max(1, Math.min(page.limit, 500));
  const offset = Math.max(0, Math.min(page.offset ?? Math.max(0, messages.length - limit), Math.max(0, messages.length - limit)));
  const windowMessages = messages.slice(offset, offset + limit);
  return {
    key: `codex:${id}`,
    agent: "codex",
    id,
    title: titleOf(store.thread),
    project: store.project ?? (directory ? path.basename(directory) : "Codex"),
    directory,
    model: stringOrNull(store.thread.model),
    created_at: timeMs(store.thread, "created"),
    updated_at: timeMs(store.thread, "updated"),
    base_hash: baseHash(store),
    path: store.thread.rollout_path,
    messages: windowMessages,
    counts: { messages: messages.length, parts: totalParts },
    window: { offset, limit, total: messages.length },
    warnings,
    write_mode: "limited",
    capabilities: capabilitiesFor(),
    running: processes.length > 0,
    archived: Number(store.thread.archived) === 1,
    source_kind: store.thread.originator === "Codex Desktop" ? "desktop" : store.thread.source === "vscode" ? "ide" : store.thread.source === "cli" ? "cli" : "unknown",
    meta: {
      storage: "SQLite history index",
      history_db: store.history,
      state_db: store.state,
      rollout: store.thread.rollout_path,
      rollout_mode: mode,
      tokens_used: Number(store.thread.tokens_used) || 0,
      ...(stringOrNull(store.thread.git_branch) ? { branch: store.thread.git_branch } : {}),
      ...(stringOrNull(store.thread.cli_version) ? { codex_version: store.thread.cli_version } : {}),
      ...(stringOrNull(store.thread.model_provider) ? { provider: store.thread.model_provider } : {}),
      ...(stringOrNull(store.thread.reasoning_effort) ? { reasoning: store.thread.reasoning_effort } : {}),
      ...(stringOrNull(store.thread.sandbox_policy) ? { sandbox: store.thread.sandbox_policy } : {}),
      subagent: isSubagent(store.thread),
      originator: stringOrNull(store.thread.originator) ?? "",
    },
  };
}

function setItemText(item: ItemRow, edit: { part_id: string; value: string }): string | null {
  const data = parseJson(item.item_json);
  if (!data) return null;
  const type = stringOrNull(data.type) ?? item.item_type;
  if (type === "agentMessage") {
    if (edit.part_id !== "text") return null;
    if (typeof data.text === "string" && data.text !== edit.value) {
      data.text = edit.value;
      return JSON.stringify(data);
    }
    const content = data.content;
    if (Array.isArray(content) && content[0] && typeof content[0] === "object") {
      const first = content[0] as Record<string, unknown>;
      if (typeof first.text === "string" && first.text !== edit.value) {
        first.text = edit.value;
        return JSON.stringify(data);
      }
    }
    return null;
  }
  if (type !== "userMessage") return null;
  const content = data.content;
  if (!Array.isArray(content)) return null;
  const match = /^b:(\d+)$/.exec(edit.part_id);
  if (!match?.[1]) return null;
  const index = Number(match[1]);
  const block = content[index] as Record<string, unknown> | undefined;
  if (!block || typeof block.text !== "string" || block.text === edit.value) return null;
  block.text = edit.value;
  return JSON.stringify(data);
}

function updateSessionIndex(file: string | null, id: string, title: string): void {
  if (!file) return;
  try {
    const lines = readText(file).split(/\r?\n/);
    const hadTrailing = lines.length > 0 && lines[lines.length - 1] === "";
    if (hadTrailing) lines.pop();
    let changed = false;
    for (let index = 0; index < lines.length; index += 1) {
      try {
        const record = JSON.parse(lines[index] ?? "") as Record<string, unknown>;
        if (record.id !== id) continue;
        if (record.thread_name === title) continue;
        record.thread_name = title;
        lines[index] = JSON.stringify(record);
        changed = true;
      } catch {
        // preserve unknown lines
      }
    }
    if (changed) atomicWrite(file, `${lines.join("\n")}${hadTrailing ? "\n" : ""}`);
  } catch {
    // The index is an accelerator; the thread row already carries the title.
  }
}

export async function applyCodex(
  ctx: CodexContext,
  id: string,
  request: AgentApplyRequest,
): Promise<AgentApplyResult> {
  const started = Date.now();
  const store = findThread(ctx, id);
  if (!store) throw Object.assign(new Error("That Codex thread no longer exists."), { code: "NOT_FOUND" });
  const hashBefore = baseHash(store);
  if (request.base_hash !== hashBefore) {
    throw Object.assign(new Error("The thread changed since you opened it."), {
      code: "AGENT_CONFLICT",
      hint: "Reload the thread, then reapply your edit.",
    });
  }
  const processes = agentProcesses().codex;
  if (processes.length > 0 && !request.allow_running) {
    throw Object.assign(new Error("Codex is running."), {
      code: "AGENT_BUSY",
      hint: "Quit Codex, or tick “Write anyway” after reading the warning.",
    });
  }
  const itemById = new Map(store.items.map((item) => [item.item_id, item]));
  const nextItems = new Map<string, string>();
  for (const edit of request.edits) {
    const item = itemById.get(edit.message_id);
    if (!item) continue;
    const next = setItemText(item, edit);
    if (!next) continue;
    nextItems.set(item.item_id, next);
  }
  const requestedTitle = request.title;
  const title = requestedTitle == null ? undefined : requestedTitle.trim() || null;
  const titleChanged = requestedTitle !== undefined && (title ?? "") !== titleOf(store.thread);
  if (nextItems.size === 0 && !titleChanged) {
    throw Object.assign(new Error("Those edits are already in the thread."), { code: "NO_CHANGES" });
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "recast-codex-"));
  const historyTemp = path.join(tempDir, "history.sqlite");
  const stateTemp = path.join(tempDir, "state.sqlite");
  let backup: AgentBackup | null = null;
  let historyDb: Database.Database | null = null;
  let stateDb: Database.Database | null = null;
  try {
    historyDb = new Database(store.history, { fileMustExist: true, timeout: 8_000 });
    stateDb = new Database(store.state, { fileMustExist: true, timeout: 8_000 });
    await historyDb.backup(historyTemp);
    await stateDb.backup(stateTemp);
    backup = createFileBackup({
      backupsRoot: ctx.backupsRoot,
      agent: "codex",
      sessionId: id,
      reason: "session edit",
      files: [
        ...(nextItems.size > 0
          ? [{ source: store.history, name: "thread_history.sqlite", prepare: (target: string) => fs.copyFileSync(historyTemp, target) }]
          : []),
        { source: store.state, name: "state.sqlite", prepare: (target) => fs.copyFileSync(stateTemp, target) },
        ...(store.sessionIndex && fs.existsSync(store.sessionIndex)
          ? [{ source: store.sessionIndex, name: "session_index.jsonl" }]
          : []),
      ],
    });

    const hdb = historyDb;
    const sdb = stateDb;

    // Codex treats the rollout as the model's history. `thread_items` is the
    // searchable display projection, so a text edit here changes what Codex
    // shows, not what the next turn sends to the model.
    hdb.transaction(() => {
      const update = hdb.prepare(
        `UPDATE thread_items
            SET item_json = ?,
                item_type = json_extract(?, '$.type'),
                updated_at_ordinal = (SELECT COALESCE(MAX(updated_at_ordinal), 0) + 1 FROM thread_items WHERE thread_id = ?)
          WHERE thread_id = ? AND item_id = ?`,
      );
      for (const [itemId, json] of nextItems) update.run(json, json, id, id, itemId);
    })();

    sdb.transaction(() => {
      const columns = threadColumns(sdb);
      if (!titleChanged) return;
      if (columns.has("name")) {
        sdb.prepare("UPDATE threads SET name = ? WHERE id = ?").run(title ?? null, id);
      } else if (columns.has("title")) {
        sdb.prepare("UPDATE threads SET title = ? WHERE id = ?").run(title ?? "", id);
      }
    })();

    if (titleChanged && title) updateSessionIndex(store.sessionIndex, id, title);
  } catch (error) {
    // Put the databases back exactly as they were.
    try { historyDb?.close(); } catch { /* ignore */ }
    try { stateDb?.close(); } catch { /* ignore */ }
    try {
      await restoreSqlite(historyTemp, store.history);
      await restoreSqlite(stateTemp, store.state);
    } catch { /* best effort */ }
    throw error;
  } finally {
    try { historyDb?.close(); } catch { /* ignore */ }
    try { stateDb?.close(); } catch { /* ignore */ }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  if (!backup) throw new Error("The write stopped before a backup was created.");

  const verify = findThread(ctx, id);
  if (!verify) throw new Error("Verification failed: the thread could not be read back.");
  for (const [itemId, json] of nextItems) {
    const row = verify.items.find((item) => item.item_id === itemId);
    if (!row || row.item_json !== json) throw new Error(`Verification failed for item ${itemId}.`);
  }
  if (titleChanged && title) {
    const titleNow = titleOf(verify.thread);
    if (titleNow !== title) throw new Error("Verification failed: the title did not persist.");
  }
  if (!quickCheck(store.state) || (nextItems.size > 0 && !quickCheck(store.history))) {
    throw new Error("Verification failed: a Codex database did not pass quick_check.");
  }
  pruneAgentBackups(ctx.backupsRoot, "codex", id);

  return {
    agent: "codex",
    session_id: id,
    written: nextItems.size + (titleChanged ? 1 : 0),
    title_changed: titleChanged,
    backup,
    hash_before: hashBefore,
    hash_after: baseHash(verify),
    bytes_before: fs.statSync(store.history).size,
    bytes_after: fs.statSync(store.history).size,
    verified: true,
    duration_ms: Date.now() - started,
    warnings: processes.length > 0 ? [{
      tone: "warn",
      title: "Codex was running",
      detail: "The display index is updated on disk. Reopen the thread to see the new text.",
    }] : [],
    note: nextItems.size > 0
      ? "Updated Codex's display index. The rollout and the model's context were not changed."
      : "Updated the thread name and the name index.",
  };
}

async function restoreSqlite(source: string, target: string): Promise<void> {
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try { await db.backup(target); } finally { db.close(); }
}

function quickCheck(file: string): boolean {
  let db: Database.Database | null = null;
  try {
    db = openReadOnly(file);
    const row = db.prepare("PRAGMA quick_check").get() as { quick_check?: string } | undefined;
    return row?.quick_check === "ok";
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export function codexThreadPath(ctx: CodexContext, id: string): string | null {
  return findThread(ctx, id)?.thread.rollout_path ?? null;
}

export function codexStoreRoots(ctx: CodexContext): string[] {
  return discoverStores(ctx).map((store) => store.root);
}
