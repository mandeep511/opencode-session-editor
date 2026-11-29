import fs from "node:fs";
import path from "node:path";
import type { AgentInfo, AgentId, AgentLocation, AgentsResponse } from "../../shared/agents";
import type { Paths } from "../config";
import { inspectSchema, listSessions, countRows } from "../db";
import { claudeStats } from "./claude";
import { codexStats, codexStoreRoots } from "./codex";
import { agentPaths, newestNumbered } from "./paths";
import { agentProcesses } from "./processes";

export interface AgentsContext {
  paths: Paths;
  dbPath: string;
}

let cache: { at: number; value: AgentsResponse } | null = null;
const TTL = 4_000;

function location(input: {
  label: string;
  path: string;
  kind: AgentLocation["kind"];
  note?: string;
}): AgentLocation {
  let exists = false;
  let writable = false;
  let bytes: number | null = null;
  try {
    const stat = fs.statSync(input.path);
    exists = true;
    bytes = stat.isFile() ? stat.size : null;
    fs.accessSync(input.path, fs.constants.W_OK);
    writable = true;
  } catch {
    exists = false;
  }
  return { label: input.label, path: input.path, kind: input.kind, exists, writable, bytes, note: input.note };
}

function desktopLocations(dirs: string[], store: boolean): AgentLocation[] {
  const out: AgentLocation[] = [];
  for (const dir of dirs.slice(0, 2)) {
    const packaged = store && dir.toLowerCase().indexOf("packages") >= 0;
    out.push(location({
      label: packaged ? "Desktop data (Store package)" : "Desktop data",
      path: dir,
      kind: "directory",
    }));
  }
  return out;
}

function opencodeInfo(ctx: AgentsContext, processed: ReturnType<typeof agentProcesses>): AgentInfo {
  const dbPath = ctx.dbPath;
  const exists = fs.existsSync(dbPath);
  let sessions = 0;
  let projects = 0;
  let compatible = false;
  let version: string | null = null;
  try {
    const schema = inspectSchema();
    compatible = schema.compatible;
    version = schema.opencode_version;
    if (exists && compatible) {
      const counts = countRows();
      sessions = counts.sessions;
      projects = counts.projects;
    }
  } catch {
    // Missing database is a normal state, not an error.
  }
  const processes = processed.opencode;
  const desktop = opencodeDesktop();  const locations = [
    location({ label: "Session database", path: dbPath, kind: "database", note: "SQLite, WAL mode" }),
    location({ label: "Data directory", path: path.dirname(dbPath), kind: "directory" }),
  ];
  return {
    id: "opencode",
    name: "OpenCode",
    short: "OC",
    tagline: "The live session database.",
    status: !exists ? "missing" : compatible ? "ready" : "incompatible",
    write_mode: compatible && exists ? "full" : "read-only",
    locations,
    session_count: sessions,
    project_count: projects,
    running: processes.length > 0,
    processes: processes.map((process) => process.name),
    detected: {
      cli: Boolean(agentPaths().cli.opencode),
      desktop: Boolean(desktop),
      ide: false,
      store: false,
    },
    capabilities: {
      browse: exists && compatible,
      edit_title: true,
      edit_messages: true,
      edit_tools: true,
      edit_memories: true,
      history: true,
      restore: true,
    },
    notes: [
      "Live edits run in one SQLite transaction with row and quick_check verification.",
      "Snapshots, commits, and inverse patches are kept in the Recast workspace.",
    ],
    version: version ?? null,
    last_activity: latestOpencodeActivity(),
  };
}

function opencodeDesktop(): string | null {
  if (process.platform !== "win32") return null;
  const candidates = [
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "ai.opencode.desktop", "OpenCode.exe"),
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "OpenCode", "OpenCode.exe"),
    path.join(process.env.PROGRAMFILES ?? "", "OpenCode", "OpenCode.exe"),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

function latestOpencodeActivity(): number | null {
  try {
    const rows = listSessions("", 1);
    return rows[0]?.time_updated ?? null;
  } catch {
    return null;
  }
}

function claudeInfo(paths: ReturnType<typeof agentPaths>, processed: ReturnType<typeof agentProcesses>, backupsRoot: string): AgentInfo {
  const ctx = { home: paths.claudeHome, desktopDirs: paths.claudeDesktop, backupsRoot };
  const stats = claudeStats(ctx);
  const exists = fs.existsSync(paths.claudeHome);
  const jobs = processed.claude;
  const desktopDirs = paths.claudeDesktop.filter((dir) => fs.existsSync(dir));
  const store = paths.claudePackages.length > 0;
  const locations = [
    location({ label: "Transcripts", path: path.join(paths.claudeHome, "projects"), kind: "directory", note: "One JSONL file per session" }),
    location({ label: "CLI profile", path: paths.claudeHome, kind: "directory" }),
    ...desktopLocations(desktopDirs, store),
  ];
  const notes = [
    "Titles come from Claude's own custom-title record; edits append a new record.",
    "Message text is editable. Signed thinking and tool payloads stay read-only.",
    "Each write keeps a copy of the transcript next to the Desktop record, when one exists.",
  ];
  if (store) notes.push("A Microsoft Store Claude package was detected. Its sandboxed profile is included when it holds sessions.");
  if (store) {
    let packagedData = false;
    for (const dir of paths.claudeDesktop) {
      if (!/packages/i.test(dir)) continue;
      if (fs.existsSync(path.join(dir, "claude-code-sessions")) || fs.existsSync(path.join(dir, "config.json"))) packagedData = true;
    }
    notes.push(packagedData
      ? "The Store package has its own Desktop profile under %LOCALAPPDATA%\\Packages."
      : "The Store package stores transcripts in the shared ~/.claude profile, not inside the package sandbox.");
  }
  return {
    id: "claude",
    name: "Claude Code",
    short: "CC",
    tagline: "CLI, Desktop, and IDE transcripts.",
    status: exists ? "ready" : "missing",
    write_mode: exists ? "limited" : "read-only",
    locations,
    session_count: stats.sessions,
    project_count: stats.projects,
    running: jobs.length > 0,
    processes: jobs.map((process) => process.name),
    detected: {
      cli: Boolean(paths.cli.claude) || exists,
      desktop: desktopDirs.some((dir) => fs.existsSync(path.join(dir, "claude-code-sessions"))) || desktopDirs.length > 0,
      ide: false,
      store,
    },
    capabilities: {
      browse: exists,
      edit_title: exists,
      edit_messages: exists,
      edit_tools: false,
      edit_memories: false,
      history: false,
      restore: true,
    },
    notes,
    version: stats.version,
    last_activity: stats.last_activity,
  };
}

function codexInfo(paths: ReturnType<typeof agentPaths>, processed: ReturnType<typeof agentProcesses>, backupsRoot: string): AgentInfo {
  const ctx = { home: paths.codexHome, desktopDirs: paths.codexDesktop, backupsRoot };
  const stats = codexStats(ctx);
  const roots = codexStoreRoots(ctx);
  const exists = fs.existsSync(paths.codexHome) || roots.length > 0;
  const jobs = processed.codex;
  const store = paths.codexPackages.length > 0;
  const state = roots[0] ?? paths.codexHome;
  const stateDb = newestNumbered(state, "state_", ".sqlite") ?? path.join(state, "state_5.sqlite");
  const historyDb = newestNumbered(state, "thread_history_", ".sqlite") ?? path.join(state, "thread_history_1.sqlite");
  const locations = [
    location({ label: "State database", path: stateDb, kind: "database", note: "Threads, projects, titles" }),
    location({ label: "History index", path: historyDb, kind: "database", note: "Turns and transcript items" }),
    location({ label: "Rollout archive", path: path.join(state, "sessions"), kind: "directory", note: "Append-only JSONL (.jsonl or .jsonl.zst)" }),
    location({ label: "Codex home", path: paths.codexHome, kind: "directory" }),
    ...desktopLocations(paths.codexDesktop, store),
  ];
  const notes = [
    "Codex keeps an append-only rollout and a searchable SQLite history index.",
    "Recast updates both when the rollout is an uncompressed .jsonl, and the index alone otherwise.",
    "Subagent threads are marked so they do not read as separate projects.",
  ];
  if (store) notes.push("A Microsoft Store Codex/OpenAI package was detected. Its sandboxed profile is included when it holds sessions.");
  if (store) {
    let packagedData = false;
    for (const dir of paths.codexDesktop) {
      if (!/packages/i.test(dir)) continue;
      if (fs.existsSync(path.join(dir, "state_5.sqlite")) || fs.existsSync(path.join(dir, "sessions"))) packagedData = true;
    }
    notes.push(packagedData
      ? "The Store package has its own Codex profile under %LOCALAPPDATA%\\Packages."
      : "The Store package writes agent data to ~/.codex; the package sandbox only holds Electron state.");
  }
  return {
    id: "codex",
    name: "Codex",
    short: "CX",
    tagline: "Threads, rollouts, and subagent runs.",
    status: exists ? "ready" : "missing",
    write_mode: exists ? "limited" : "read-only",
    locations,
    session_count: stats.sessions,
    project_count: stats.projects,
    subagent_count: stats.subagents,
    running: jobs.length > 0,
    processes: jobs.map((process) => process.name),
    detected: {
      cli: Boolean(paths.cli.codex) || fs.existsSync(paths.codexHome),
      desktop: paths.codexDesktop.some((dir) => fs.existsSync(dir)) || store,
      ide: false,
      store,
    },
    capabilities: {
      browse: exists,
      edit_title: exists,
      edit_messages: exists,
      edit_tools: false,
      edit_memories: false,
      history: false,
      restore: true,
    },
    notes,
    version: stats.version,
    last_activity: stats.last_activity,
  };
}

export function buildAgents(ctx: AgentsContext, force = false): AgentsResponse {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.value;
  const paths = agentPaths();
  const processed = agentProcesses();
  const backupsRoot = ctx.paths.backupsDir;
  const agents = [
    opencodeInfo(ctx, processed),
    claudeInfo(paths, processed, backupsRoot),
    codexInfo(paths, processed, backupsRoot),
  ];
  const value: AgentsResponse = {
    agents,
    scanned_at: Date.now(),
    home: paths.home,
    platform: process.platform,
  };
  cache = { at: Date.now(), value };
  return value;
}

export function invalidateAgentsCache(): void {
  cache = null;
}

export function agentContext(agent: AgentId, paths: Paths): {
  home: string;
  desktopDirs: string[];
  backupsRoot: string;
} {
  const resolved = agentPaths();
  return {
    home: agent === "claude" ? resolved.claudeHome : resolved.codexHome,
    desktopDirs: agent === "claude" ? resolved.claudeDesktop : resolved.codexDesktop,
    backupsRoot: paths.backupsDir,
  };
}
