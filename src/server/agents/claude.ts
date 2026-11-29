import fs from "node:fs";
import path from "node:path";
import type {
  AgentApplyRequest,
  AgentApplyResult,
  AgentCapabilities,
  AgentMessage,
  AgentPart,
  AgentSessionDetail,
  AgentSessionRow,
  AgentWarning,
} from "../../shared/agents";
import type { Json } from "../../shared/types";
import { createFileBackup, pruneAgentBackups } from "./backup";import { agentProcesses } from "./processes";
import { atomicWrite, clampText, numberOrNull, readText, sha256, stringOrNull } from "./util";

export interface ClaudeContext {
  home: string;
  desktopDirs: string[];
  backupsRoot: string;
}

interface ClaudeMeta {
  path: string;
  id: string;
  title: string;
  project: string;
  directory: string;
  created_at: number | null;
  updated_at: number | null;
  message_count: number;
  model: string | null;
  archived: boolean;
  preview: string;
  entrypoint: string | null;
  git_branch: string | null;
  version: string | null;
  malformed: number;
  desktop_path: string | null;
  desktop_title: string | null;
  size: number;
  mtime: number;
}

interface DesktopEntry {
  path: string;
  cliSessionId: string;
  title: string | null;
  titleSource: "user" | "auto" | null;
  cwd: string | null;
  updated: number | null;
  archived: boolean;
  model: string | null;
  source: string;
}

interface ParsedFile {
  meta: ClaudeMeta;
  lines: string[];
}

const metaCache = new Map<string, { mtime: number; size: number; meta: ClaudeMeta }>();
const parsedCache = new Map<string, { mtime: number; size: number; parsed: ParsedFile }>();
let desktopCache: { at: number; entries: DesktopEntry[] } | null = null;
let liveCache: { at: number; entries: Map<string, LiveSession> } | null = null;
const DESKTOP_TTL = 20_000;

interface LiveSession {
  pid: number;
  status: string;
  waiting: string | null;
  updated: number | null;
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Claude writes a small registry file for every live session. It is a far more
 * precise signal than "a Claude process exists", and it is the same check the
 * CLI uses before it resumes a transcript.
 */
function liveSessions(home: string): Map<string, LiveSession> {
  if (liveCache && Date.now() - liveCache.at < 3_000) return liveCache.entries;
  const out = new Map<string, LiveSession>();
  const dir = path.join(home, "sessions");
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { /* no live sessions */ }
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    try {
      const raw = JSON.parse(readText(path.join(dir, name))) as Record<string, unknown>;
      const sessionId = stringOrNull(raw.sessionId);
      const pid = numberOrNull(raw.pid) ?? Number(name.slice(0, -5));
      if (!sessionId || !pidAlive(pid)) continue;
      out.set(sessionId, {
        pid,
        status: stringOrNull(raw.status) ?? "unknown",
        waiting: stringOrNull(raw.waitingFor),
        updated: numberOrNull(raw.updatedAt),
      });
    } catch {
      // A half-written registry file means nothing; the next read will see it.
    }
  }
  liveCache = { at: Date.now(), entries: out };
  return out;
}

function timestampOf(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function walkDesktop(dirs: string[]): DesktopEntry[] {
  const out: DesktopEntry[] = [];
  const visit = (dir: string, depth: number): void => {
    if (depth < 0) return;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names) {
      const full = path.join(dir, name);
      let stat: fs.Stats;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.isDirectory()) {
        if (name === "node_modules" || name === "Cache" || name === "Code Cache") continue;
        visit(full, depth - 1);
        continue;
      }
      if (!/^local_[^/\\]+\.json$/i.test(name)) continue;
      try {
        const raw = JSON.parse(readText(full)) as Record<string, unknown>;
        const cli = stringOrNull(raw.cliSessionId);
        if (!cli) continue;
        out.push({
          path: full,
          cliSessionId: cli,
          title: stringOrNull(raw.title),
          titleSource: raw.titleSource === "user" ? "user" : raw.titleSource === "auto" ? "auto" : null,
          cwd: stringOrNull(raw.cwd),
          updated: numberOrNull(raw.lastActivityAt) ?? numberOrNull(raw.lastFocusedAt),
          archived: raw.isArchived === true,
          model: stringOrNull(raw.model),
          source: "desktop",
        });
      } catch {
        // A half-written desktop record is not a reason to hide the transcript.
      }
    }
  };
  for (const dir of dirs) {
    // Desktop stores sessions three levels deep: sessions/<account>/<workspace>/local_*.json
    const candidate = path.join(dir, "claude-code-sessions");
    if (fs.existsSync(candidate)) visit(candidate, 3);
  }
  return out;
}

function desktopEntries(dirs: string[]): DesktopEntry[] {
  if (desktopCache && Date.now() - desktopCache.at < DESKTOP_TTL) return desktopCache.entries;
  const entries = walkDesktop(dirs);
  desktopCache = { at: Date.now(), entries };
  return entries;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
  }
  return parts.join("\n\n");
}

function parseSession(file: string, projectDir: string, desktop: DesktopEntry | undefined): ParsedFile {
  const stat = fs.statSync(file);
  const cached = parsedCache.get(file);
  if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size) return cached.parsed;
  const raw = readText(file);
  const lines = raw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  let title = "";
  let aiTitle = "";
  const desktopTitle = desktop?.title ?? "";
  let directory = desktop?.cwd ?? "";
  let project = projectDir;
  let created: number | null = null;
  let updated: number | null = null;
  let model: string | null = desktop?.model ?? null;
  let entrypoint: string | null = null;
  let gitBranch: string | null = null;
  let version: string | null = null;
  let firstUser = "";
  let lastPrompt = "";
  let messageCount = 0;
  let malformed = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      malformed += 1;
      continue;
    }
    const type = typeof record.type === "string" ? record.type : "";
    if (!created) created = timestampOf(record.timestamp);
    const at = timestampOf(record.timestamp);
    if (at && (!updated || at > updated)) updated = at;
    if (typeof record.cwd === "string" && record.cwd.trim()) directory = record.cwd;
    if (typeof record.gitBranch === "string" && record.gitBranch.trim()) gitBranch = record.gitBranch;
    if (typeof record.version === "string" && record.version.trim()) version = record.version;
    if (typeof record.entrypoint === "string" && record.entrypoint.trim()) entrypoint = record.entrypoint;
    if (type === "custom-title" && typeof record.customTitle === "string" && record.customTitle.trim()) {
      title = record.customTitle.trim();
    } else if (type === "ai-title" && typeof record.aiTitle === "string" && record.aiTitle.trim()) {
      aiTitle = record.aiTitle.trim();
    } else if (type === "last-prompt" && typeof record.lastPrompt === "string") {
      lastPrompt = record.lastPrompt;
    } else if (type === "user" || type === "assistant") {
      if (record.isSidechain === true) continue;
      const message = record.message as Record<string, unknown> | undefined;
      if (!message) continue;
      messageCount += 1;
      if (typeof message.model === "string" && message.model.trim()) model = message.model;
      if (!firstUser && type === "user") {
        const text = textFromContent(message.content).trim();
        if (text && !/^<(command-name|local-command|task-notification)/i.test(text)) firstUser = text;
      }
    }
  }

  if (directory) project = lastSegment(directory) || project;
  else project = lastSegment(project) || project;
  const fallbackTitle = clampText(firstUser || lastPrompt || "Untitled session", 90);
  const desktopUserTitle = desktop?.titleSource === "user" ? desktop.title : null;
  const meta: ClaudeMeta = {
    path: file,
    id: path.basename(file, ".jsonl"),
    title: title || desktopUserTitle || aiTitle || desktopTitle || fallbackTitle,
    project,
    directory: directory || project,
    created_at: created ?? (desktop?.updated ?? null) ?? stat.birthtimeMs,
    updated_at: updated ?? desktop?.updated ?? stat.mtimeMs,
    message_count: messageCount,
    model,
    archived: desktop?.archived ?? false,
    preview: clampText(lastPrompt || firstUser, 200),
    entrypoint,
    git_branch: gitBranch,
    version,
    malformed,
    desktop_path: desktop?.path ?? null,
    desktop_title: desktopTitle || null,
    size: stat.size,
    mtime: stat.mtimeMs,
  };
  const parsed = { meta, lines };
  parsedCache.set(file, { mtime: stat.mtimeMs, size: stat.size, parsed });
  metaCache.set(file, { mtime: stat.mtimeMs, size: stat.size, meta });
  return parsed;
}

function indexProject(dir: string): string | null {
  try {
    const index = JSON.parse(readText(path.join(dir, "sessions-index.json"))) as {
      entries?: { fullPath?: string; sessionId?: string; projectPath?: string }[];
    };
    for (const entry of index.entries ?? []) {
      if (entry.projectPath && entry.projectPath.trim()) return entry.projectPath;
    }
  } catch {
    // Indexes are an optional accelerator.
  }
  return null;
}

function projectFallback(name: string): string {
  // Claude encodes cwd by replacing path separators with dashes. It is only a
  // label; the first record's cwd replaces it as soon as we read the file.
  if (process.platform === "win32") {
    const drive = /^([a-zA-Z])--(.*)$/.exec(name);
    if (drive?.[1] && drive[2]) return `${drive[1].toUpperCase()}:\\${drive[2].replace(/-/g, "\\")}`;
  }
  return name.replace(/-/g, "/");
}

function lastSegment(value: string): string {
  const parts = value.split(/[\\/]/);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index]) return parts[index]!;
  }
  return "";
}

export function listClaudeSessions(ctx: ClaudeContext, query = ""): AgentSessionRow[] {
  const root = path.join(ctx.home, "projects");
  let projectDirs: string[] = [];
  try {
    projectDirs = fs.readdirSync(root).map((name) => path.join(root, name));
  } catch {
    return [];
  }
  const desktops = desktopEntries(ctx.desktopDirs);
  const byCli = new Map(desktops.map((entry) => [entry.cliSessionId, entry]));
  const live = liveSessions(ctx.home);
  const rows: AgentSessionRow[] = [];
  const needle = query.trim().toLowerCase();

  for (const dir of projectDirs) {
    let stat: fs.Stats;
    try { stat = fs.statSync(dir); } catch { continue; }
    if (!stat.isDirectory()) continue;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    const indexedProject = indexProject(dir);
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(dir, name);
      const id = path.basename(name, ".jsonl");
      try {
        const parsed = parseSession(file, indexedProject ? indexedProject : projectFallback(path.basename(dir)), byCli.get(id));
        const meta = parsed.meta;
        const row: AgentSessionRow = {
          key: `claude:${meta.id}`,
          agent: "claude",
          id: meta.id,
          title: meta.title,
          project: meta.project,
          directory: meta.directory,
          created_at: meta.created_at,
          updated_at: meta.updated_at,
          message_count: meta.message_count,
          model: meta.model,
          archived: meta.archived,
          path: file,
          preview: meta.preview,
          busy: live.has(meta.id),
          editable: true,
        };
        if (needle) {
          const haystack = `${row.title}\n${row.project}\n${row.directory}\n${row.preview}`.toLowerCase();
          if (!haystack.includes(needle)) continue;
        }
        rows.push(row);
      } catch {
        // A file that disappears between readdir and read is not an error.
      }
    }
  }
  return rows.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
}

export function claudeStats(ctx: ClaudeContext): { sessions: number; projects: number; last_activity: number | null; version: string | null } {
  const sessions = listClaudeSessions(ctx);
  const projects = new Set(sessions.map((session) => session.project.toLowerCase()));
  return {
    sessions: sessions.length,
    projects: projects.size,
    last_activity: sessions[0]?.updated_at ?? null,
    version: sessions.find((session) => session.id) ? null : null,
  };
}

export function claudeMetaFor(ctx: ClaudeContext, id: string): ClaudeMeta | null {
  const rows = listClaudeSessions(ctx);
  const row = rows.find((entry) => entry.id === id);
  if (!row) return null;
  const cached = metaCache.get(row.path);
  if (cached) return cached.meta;
  const desktops = desktopEntries(ctx.desktopDirs);
  const desktop = desktops.find((entry) => entry.cliSessionId === id);
  return parseSession(row.path, row.project, desktop).meta;
}

function part(id: string, value: Omit<AgentPart, "id" | "editable"> & { editable?: boolean }): AgentPart {
  return {
    id,
    editable: value.type === "text" ? value.editable !== false : false,
    ...value,
  };
}

function buildMessage(record: Record<string, unknown>, line: number): AgentMessage | null {
  const type = typeof record.type === "string" ? record.type : "";
  const message = record.message as Record<string, unknown> | undefined;
  const created = timestampOf(record.timestamp);
  if (type === "system") {
    const text = textFromContent(message?.content ?? record.content);
    if (!text.trim()) return null;
    return {
      id: `line:${line}`,
      role: "system",
      created_at: created,
      label: "System",
      parts: [part("whole", { type: "notice", text: text.slice(0, 4000) })],
      editable: false,
    };
  }
  if (type !== "user" && type !== "assistant") return null;
  if (record.isSidechain === true) return null;
  if (!message) return null;
  const content = message.content;
  const parts: AgentPart[] = [];
  if (typeof content === "string") {
    if (content.trim()) {
      parts.push(part("whole", { type: "text", text: content, editable: type === "user" }));
    }
  } else if (Array.isArray(content)) {
    content.forEach((block, index) => {
      if (!block || typeof block !== "object") return;
      const item = block as Record<string, unknown>;
      if (item.type === "text" && typeof item.text === "string") {
        parts.push(part(`b:${index}`, { type: "text", text: item.text, editable: true }));
      } else if (item.type === "thinking" && typeof item.thinking === "string") {
        if (item.thinking.trim()) {
          parts.push(part(`b:${index}`, { type: "thinking", text: item.thinking, meta: "Signed thinking — shown for context, not editable" }));
        }
      } else if (item.type === "redacted_thinking") {
        parts.push(part(`b:${index}`, { type: "thinking", text: "This reasoning block is encrypted by Claude.", meta: "Redacted thinking" }));
      } else if (item.type === "tool_use") {
        parts.push(part(`b:${index}`, {
          type: "tool",
          name: stringOrNull(item.name) ?? "tool",
          input: (item.input ?? null) as Json,
          state: "ok",
          meta: stringOrNull(item.id) ?? undefined,
        }));
      } else if (item.type === "tool_result") {
        const result = item.content;
        const pieces: string[] = [];
        if (typeof result === "string") pieces.push(result);
        else if (Array.isArray(result)) {
          for (const entry of result) {
            if (!entry || typeof entry !== "object") continue;
            const text = (entry as Record<string, unknown>).text;
            if (typeof text === "string" && text) pieces.push(text);
          }
        } else if (result !== undefined) {
          pieces.push(JSON.stringify(result));
        }
        const text = pieces.join("\n");
        parts.push(part(`b:${index}`, {
          type: "tool-result",
          text: text.slice(0, 20_000),
          state: item.is_error === true ? "error" : "ok",
          meta: stringOrNull(item.tool_use_id) ?? undefined,
        }));
      } else if (item.type === "image") {
        parts.push(part(`b:${index}`, { type: "image", text: "Image attachment", meta: stringOrNull((item.source as Record<string, unknown> | undefined)?.media_type) ?? undefined }));
      }
    });
  }
  if (parts.length === 0) return null;
  const hasUserText = parts.some((entry) => entry.type === "text");
  const onlyToolResult = parts.length > 0 && parts.every((entry) => entry.type === "tool-result");
  const role = type === "assistant" ? "assistant" : onlyToolResult ? "tool" : "user";
  return {
    id: `line:${line}`,
    role,
    created_at: created,
    label: role === "assistant" ? "Claude" : role === "tool" ? "Tool result" : "You",
    parts,
    editable: type === "user" && hasUserText,
    meta: {
      ...(typeof record.gitBranch === "string" ? { branch: record.gitBranch } : {}),
      ...(typeof record.version === "string" ? { version: record.version } : {}),
      ...(typeof record.entrypoint === "string" ? { entrypoint: record.entrypoint } : {}),
      ...(stringOrNull(message.model) ? { model: stringOrNull(message.model) } : {}),
    },
  };
}

function desktopMap(ctx: ClaudeContext): Map<string, DesktopEntry> {
  return new Map(desktopEntries(ctx.desktopDirs).map((entry) => [entry.cliSessionId, entry]));
}

export function readClaudeSession(
  ctx: ClaudeContext,
  id: string,
  page: { offset: number | null; limit: number } = { offset: null, limit: 300 },
): AgentSessionDetail | null {
  const meta = claudeMetaFor(ctx, id);
  if (!meta) return null;
  const raw = readText(meta.path);
  const lines = raw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const messages: AgentMessage[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line || !line.trim()) continue;
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      const message = buildMessage(record, index);
      if (message) messages.push(message);
    } catch {
      // Malformed lines are reported, preserved, and skipped.
    }
  }
  const desktop = desktopMap(ctx).get(id);
  const desktopRaw = desktop ? readText(desktop.path) : "";
  const processes = agentProcesses().claude;
  const live = liveSessions(ctx.home).get(id);
  const warnings: AgentWarning[] = [];
  const recent = Date.now() - meta.mtime < 120_000;
  if (live) {
    warnings.push({
      tone: "danger",
      title: live.waiting ? `Claude is waiting for ${live.waiting}` : "Claude has this session open",
      detail: `Live session ${live.pid}, status ${live.status}. Recast will not write unless you explicitly allow it. Claude can append or compact the transcript while it runs.`,
    });
  } else if (processes.length > 0) {
    warnings.push({
      tone: recent ? "warn" : "info",
      title: recent ? "Claude may be active" : "Claude is running",
      detail: recent
        ? "The transcript changed less than two minutes ago. This session is not in Claude's live registry, but it may have just closed."
        : "Other Claude sessions are running. This transcript is not live, so a write is safe.",
    });
  }
  if (meta.malformed > 0) {
    warnings.push({
      tone: "warn",
      title: `${meta.malformed} line${meta.malformed === 1 ? "" : "s"} are not valid JSON`,
      detail: "Those lines are preserved byte for byte. Only the messages you edit are rewritten.",
    });
  }
  if (desktop) {
    warnings.push({
      tone: "info",
      title: "Claude Desktop record found",
      detail: "The transcript lives in ~/.claude. Recast also updates the Desktop title record so both views agree.",
    });
  }
  const capabilities: AgentCapabilities = {
    browse: true,
    edit_title: true,
    edit_messages: true,
    edit_tools: false,
    edit_memories: false,
    history: false,
    restore: true,
  };
  const totalParts = messages.reduce((total, message) => total + message.parts.length, 0);
  const limit = Math.max(1, Math.min(page.limit, 500));
  const offset = Math.max(0, Math.min(page.offset ?? Math.max(0, messages.length - limit), Math.max(0, messages.length - limit)));
  const windowMessages = messages.slice(offset, offset + limit);
  return {
    key: `claude:${id}`,
    agent: "claude",
    id,
    title: meta.title,
    project: meta.project,
    directory: meta.directory,
    model: meta.model,
    created_at: meta.created_at,
    updated_at: meta.updated_at,
    base_hash: sha256(`${sha256(raw)}|${desktopRaw ? sha256(desktopRaw) : ""}`),
    path: meta.path,
    messages: windowMessages,
    counts: {
      messages: messages.length,
      parts: totalParts,
    },
    window: { offset, limit, total: messages.length },
    warnings,
    write_mode: "limited",
    capabilities,
    running: processes.length > 0 || Boolean(live),
    archived: meta.archived,
    source_kind: desktop ? "desktop" : meta.entrypoint === "claude-vscode" ? "ide" : "cli",
    meta: {
      storage: "JSONL transcript",
      transcript: meta.path,
      bytes: meta.size,
      session_id: id,
      live: live ? { pid: live.pid, status: live.status, waiting: live.waiting } : null,
      ...(desktop ? { desktop_record: desktop.path } : {}),
      ...(meta.git_branch ? { branch: meta.git_branch } : {}),
      ...(meta.version ? { claude_version: meta.version } : {}),
      ...(meta.entrypoint ? { entrypoint: meta.entrypoint } : {}),
      malformed_lines: meta.malformed,
    },
  };
}

function setTitle(ctx: ClaudeContext, id: string, title: string): string | null {
  const desktop = desktopMap(ctx).get(id);
  if (!desktop) return null;
  const raw = JSON.parse(readText(desktop.path)) as Record<string, unknown>;
  raw.title = title;
  raw.titleSource = "user";
  atomicWrite(desktop.path, `${JSON.stringify(raw)}\n`);
  return desktop.path;
}

export function applyClaude(
  ctx: ClaudeContext,
  id: string,
  request: AgentApplyRequest,
): AgentApplyResult {
  const started = Date.now();
  const meta = claudeMetaFor(ctx, id);
  if (!meta) throw new Error("That Claude Code session no longer exists.");
  const before = readText(meta.path);
  const desktop = desktopMap(ctx).get(id);
  const desktopBefore = desktop ? readText(desktop.path) : "";
  const hashBefore = sha256(`${sha256(before)}|${desktopBefore ? sha256(desktopBefore) : ""}`);
  if (request.base_hash !== hashBefore) {
    throw Object.assign(new Error("The transcript changed since you opened it."), {
      code: "AGENT_CONFLICT",
      hint: "Reload the session, then reapply your edit.",
    });
  }
  const live = liveSessions(ctx.home).get(id);
  if (live && !request.allow_running) {
    throw Object.assign(new Error("Claude has this session open."), {
      code: "AGENT_BUSY",
      hint: "Close the session or wait for the turn to finish. Tick “Write anyway” only if you accept that Claude may overwrite the edit.",
    });
  }
  if (request.edits.length === 0 && request.title == null) {
    throw Object.assign(new Error("There is nothing to write."), { code: "EMPTY_EDIT" });
  }

  const lines = before.split(/\r?\n/);
  const newline = before.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailing = lines.length > 0 && lines[lines.length - 1] === "";
  if (hadTrailing) lines.pop();
  let written = 0;
  for (const edit of request.edits) {
    const match = /^line:(\d+)$/.exec(edit.message_id);
    if (!match?.[1]) continue;
    const index = Number(match[1]);
    if (!Number.isInteger(index) || index < 0 || index >= lines.length) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(lines[index] ?? "") as Record<string, unknown>;
    } catch {
      continue;
    }
    const message = record.message as Record<string, unknown> | undefined;
    if (!message) continue;
    const content = message.content;
    if (edit.part_id === "whole" && typeof content === "string") {
      if (content === edit.value) continue;
      message.content = edit.value;
      lines[index] = JSON.stringify(record);
      written += 1;
      continue;
    }
    const partMatch = /^b:(\d+)$/.exec(edit.part_id);
    if (!partMatch?.[1] || !Array.isArray(content)) continue;
    const partIndex = Number(partMatch[1]);
    const block = content[partIndex] as Record<string, unknown> | undefined;
    if (!block || block.type !== "text" || typeof block.text !== "string") continue;
    if (block.text === edit.value) continue;
    block.text = edit.value;
    lines[index] = JSON.stringify(record);
    written += 1;
  }

  let titleChanged = false;
  if (request.title != null) {
    const title = request.title.trim();
    if (title && title !== meta.title) {
      // Claude reads the last custom-title record. Appending keeps the old one
      // as history instead of rewriting a line that may be referenced.
      lines.push(JSON.stringify({ type: "custom-title", customTitle: title, sessionId: id }));
      titleChanged = true;
      written += 1;
    }
  }
  if (written === 0) {
    throw Object.assign(new Error("Those edits are already in the transcript."), { code: "NO_CHANGES" });
  }

  const next = `${lines.join(newline)}${hadTrailing ? newline : ""}`;
  // Verify every line before touching the real file.
  for (const line of lines) {
    if (!line.trim()) continue;
    JSON.parse(line);
  }
  const backup = createFileBackup({
    backupsRoot: ctx.backupsRoot,
    agent: "claude",
    sessionId: id,
    reason: "session edit",
    files: [
      { source: meta.path, name: `${id}.jsonl` },
      ...(desktop ? [{ source: desktop.path, name: "desktop.json" }] : []),
    ],
  });

  atomicWrite(meta.path, next);
  if (request.title != null && request.title.trim() && request.title.trim() !== meta.title) {
    try { setTitle(ctx, id, request.title.trim()); } catch {
      // The transcript title is already durable. A stale Desktop badge is a
      // cosmetic mismatch, not a reason to fail the whole write.
    }
  }

  const after = readText(meta.path);
  const afterLines = after.split(/\r?\n/);
  if (afterLines.length > 0 && afterLines[afterLines.length - 1] === "") afterLines.pop();
  try {
    for (const line of afterLines) {
      if (!line.trim()) continue;
      JSON.parse(line);
    }
    if (afterLines.length !== lines.length) throw new Error("the line count changed");
  } catch (error) {
    try {
      fs.copyFileSync(path.join(backup.path, `${id}.jsonl`), meta.path);
      if (desktop) fs.copyFileSync(path.join(backup.path, "desktop.json"), desktop.path);
    } catch {
      // The snapshot path is still returned by the error below.
    }
    parsedCache.delete(meta.path);
    metaCache.delete(meta.path);
    desktopCache = null;
    throw Object.assign(new Error(`Verification failed after writing: ${(error as Error).message}. The snapshot was restored.`), {
      code: "VERIFY_FAILED",
      hint: `If the transcript still looks wrong, restore ${backup.path} manually.`,
    });
  }
  const hashAfter = sha256(`${sha256(after)}|${desktop ? sha256(readText(desktop.path)) : ""}`);
  parsedCache.delete(meta.path);
  metaCache.delete(meta.path);
  desktopCache = null;
  pruneAgentBackups(ctx.backupsRoot, "claude", id);

  return {
    agent: "claude",
    session_id: id,
    written,
    title_changed: titleChanged,
    backup,
    hash_before: hashBefore,
    hash_after: hashAfter,
    bytes_before: Buffer.byteLength(before),
    bytes_after: Buffer.byteLength(after),
    verified: true,
    duration_ms: Date.now() - started,
    warnings: live ? [{
      tone: "warn",
      title: "The session was live",
      detail: "The edited transcript is on disk. Claude may keep the old text in memory until the session is reopened.",
    }] : [],
    note: desktop ? "Updated the transcript and the Claude Desktop title record." : null,
  };
}

export function claudeSessionPath(ctx: ClaudeContext, id: string): string | null {
  return claudeMetaFor(ctx, id)?.path ?? null;
}

export function claudeDesktopPath(ctx: ClaudeContext, id: string): string | null {
  return desktopMap(ctx).get(id)?.path ?? null;
}
