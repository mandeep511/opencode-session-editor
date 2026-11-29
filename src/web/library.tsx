import { useSyncExternalStore } from "react";
import type {
  AgentApplyRequest,
  AgentApplyResult,
  AgentBackup,
  AgentInfo,
  AgentSessionDetail,
  AgentSessionRow,
  AgentSource,
  AgentsResponse,
} from "../shared/agents";
import { api, ClientError, errorMessage, jsonBody } from "./api";
import { actions as recast } from "./store";

export interface AgentEditKey {
  messageId: string;
  partId: string;
}

export type AgentView = "list" | "tree";

export interface LibraryState {
  source: AgentSource;
  agents: AgentInfo[];
  agentsLoading: boolean;
  agentsError: string | null;
  sessions: AgentSessionRow[];
  sessionsLoading: boolean;
  sessionsError: string | null;
  query: string;
  agentView: AgentView;
  agentProjectFilter: string | null;
  agentCollapsed: string[];
  active: AgentSessionDetail | null;
  activeKey: string | null;
  detailLoading: boolean;
  detailError: string | null;
  earlierLoading: boolean;
  edits: Record<string, string>;
  titleDraft: string | null | undefined;
  allowRunning: boolean;
  applying: boolean;
  applyError: string | null;
  lastSaved: AgentApplyResult | null;
  showSubagents: boolean;
  detailsOpen: boolean;
  backups: AgentBackup[];
  backupsLoading: boolean;
  backupsOpen: boolean;
}

const SOURCE_KEY = "recast-agent-source";
const LAST_KEY = "recast-agent-last";
const SUBAGENT_KEY = "recast-agent-subagents";
const VIEW_KEY = "recast-agent-view";
const COLLAPSED_KEY = "recast-agent-collapsed";
const SOURCES: AgentSource[] = ["all", "opencode", "claude", "codex"];

function storedSource(): AgentSource {
  try {
    const saved = localStorage.getItem(SOURCE_KEY);
    if (saved && (SOURCES as string[]).includes(saved)) return saved as AgentSource;
  } catch {
    // storage may be unavailable
  }
  return "all";
}

function storedShowSubagents(): boolean {
  try { return localStorage.getItem(SUBAGENT_KEY) === "1"; } catch { return false; }
}

function storedAgentView(): AgentView {
  try {
    const value = localStorage.getItem(VIEW_KEY);
    if (value === "list" || value === "tree") return value;
  } catch {
    // storage may be unavailable
  }
  return "tree";
}

function storedCollapsed(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

function storeLast(key: string | null): void {
  try {
    if (key) localStorage.setItem(LAST_KEY, key);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    // storage may be unavailable
  }
}

function initial(): LibraryState {
  return {
    source: storedSource(),
    agents: [],
    agentsLoading: true,
    agentsError: null,
    sessions: [],
    sessionsLoading: false,
    sessionsError: null,
    query: "",
    agentView: storedAgentView(),
    agentProjectFilter: null,
    agentCollapsed: storedCollapsed(),
    active: null,
    activeKey: null,
    detailLoading: false,
    detailError: null,
    earlierLoading: false,
    edits: {},
    titleDraft: undefined,
    allowRunning: false,
    applying: false,
    applyError: null,
    lastSaved: null,
    showSubagents: storedShowSubagents(),
    detailsOpen: true,
    backups: [],
    backupsLoading: false,
    backupsOpen: false,
  };
}

let state: LibraryState = initial();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<LibraryState> | ((current: LibraryState) => Partial<LibraryState>)): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  let changed = false;
  for (const key of Object.keys(next) as (keyof LibraryState)[]) {
    if (next[key] !== state[key]) { changed = true; break; }
  }
  if (!changed) return;
  state = { ...state, ...next };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLibrary<T>(selector: (value: LibraryState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

export function libraryState(): LibraryState {
  return state;
}

export function editKey(messageId: string, partId: string): string {
  return `${messageId}\u0000${partId}`;
}

function partValue(messageId: string, partId: string, current: LibraryState = state): string | undefined {
  return current.edits[editKey(messageId, partId)];
}

export function effectivePartText(message: { id: string; parts: { id: string; text?: string }[] }, part: { id: string; text?: string }): string {
  const edited = partValue(message.id, part.id);
  return edited === undefined ? part.text ?? "" : edited;
}

export function isPartEdited(messageId: string, partId: string, original: string): boolean {
  const edited = partValue(messageId, partId);
  return edited !== undefined && edited !== original;
}

export function changeCount(current: LibraryState = state): number {
  if (!current.active) return 0;
  let count = 0;
  for (const message of current.active.messages) {
    for (const part of message.parts) {
      if (part.type !== "text") continue;
      if (isPartEdited(message.id, part.id, part.text ?? "")) count += 1;
    }
  }
  if (current.titleDraft !== undefined && current.titleDraft !== current.active.title) count += 1;
  return count;
}

function visibleSessions(current: LibraryState = state): AgentSessionRow[] {
  const query = current.query.trim().toLowerCase();
  const sessions = current.source === "all" || current.source === "claude" || current.source === "codex"
    ? current.sessions.filter((row) => current.source === "all" || row.agent === current.source)
    : [];
  return sessions
    .filter((row) => current.showSubagents || !row.subagent)
    .filter((row) => {
      if (!query) return true;
      return `${row.title}\n${row.project}\n${row.directory}\n${row.preview}`.toLowerCase().includes(query);
    })
    .sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
}

export function visibleAgentSessions(current: LibraryState = state): AgentSessionRow[] {
  return visibleSessions(current);
}

async function loadAgents(): Promise<void> {
  setState({ agentsLoading: true, agentsError: null });
  try {
    const response = await api<AgentsResponse>("/agents");
    setState({ agents: response.agents, agentsLoading: false });
  } catch (error) {
    setState({ agentsLoading: false, agentsError: errorMessage(error) });
  }
}

async function loadSessions(): Promise<void> {
  if (state.source === "opencode") return;
  setState({ sessionsLoading: true, sessionsError: null });
  try {
    const targets = state.source === "all" ? (["claude", "codex"] as const) : ([state.source] as const);
    const responses = await Promise.all(targets.map((agent) =>
      api<{ sessions: AgentSessionRow[] }>(`/agents/${agent}/sessions`),
    ));
    const sessions = responses.flatMap((response) => response.sessions);
    const counts = new Map<string, number>();
    for (const row of sessions) {
      if (row.subagent) continue;
      counts.set(row.agent, (counts.get(row.agent) ?? 0) + 1);
    }
    setState({
      sessions,
      sessionsLoading: false,
      agents: state.agents.map((agent) => ({
        ...agent,
        session_count: counts.get(agent.id) ?? agent.session_count,
      })),
    });
  } catch (error) {
    setState({ sessionsLoading: false, sessionsError: errorMessage(error) });
  }
}

function sourceTitle(source: AgentSource): string {
  if (source === "claude") return "Recast — Claude Code";
  if (source === "codex") return "Recast — Codex";
  if (source === "opencode") return "Recast — OpenCode";
  return "Recast — all sessions";
}

async function select(key: string, page?: { offset: number; limit: number }): Promise<void> {
  const [agent, ...rest] = key.split(":");
  const id = rest.join(":");
  if (agent !== "claude" && agent !== "codex") return;
  setState({
    activeKey: key,
    detailLoading: true,
    detailError: null,
    edits: {},
    titleDraft: undefined,
    applyError: null,
    lastSaved: null,
    earlierLoading: false,
  });
  storeLast(key);
  try {
    const query = page ? `?offset=${page.offset}&limit=${page.limit}` : "";
    const detail = await api<AgentSessionDetail>(`/agents/${agent}/sessions/${encodeURIComponent(id)}${query}`);
    if (state.activeKey !== key) return;
    document.title = detail.title ? `${detail.title} — Recast` : sourceTitle(agent === "claude" ? "claude" : "codex");
    setState({ active: detail, detailLoading: false });
  } catch (error) {
    if (state.activeKey !== key) return;
    setState({
      active: null,
      detailLoading: false,
      detailError: error instanceof ClientError ? `${error.message} ${error.hint ?? ""}`.trim() : errorMessage(error),
    });
  }
}

async function loadEarlier(): Promise<void> {
  const active = state.active;
  if (!active || active.window.offset <= 0 || state.earlierLoading) return;
  const offset = Math.max(0, active.window.offset - active.window.limit);
  setState({ earlierLoading: true });
  try {
    const page = await api<AgentSessionDetail>(
      `/agents/${active.agent}/sessions/${encodeURIComponent(active.id)}?offset=${offset}&limit=${active.window.limit}`,
    );
    if (state.activeKey !== active.key) return;
    setState({
      active: {
        ...active,
        base_hash: page.base_hash,
        messages: [...page.messages, ...active.messages],
        window: { offset: page.window.offset, limit: active.window.limit, total: page.window.total },
      },
      earlierLoading: false,
    });
  } catch (error) {
    setState({ earlierLoading: false, applyError: errorMessage(error) });
  }
}

async function bootstrap(): Promise<void> {
  await Promise.all([loadAgents(), loadSessions()]);
}

function openSession(key: string): void {
  const [agent] = key.split(":");
  if (agent !== "claude" && agent !== "codex") return;
  if (state.source !== agent) {
    try { localStorage.setItem(SOURCE_KEY, agent); } catch { /* storage may be unavailable */ }
    setState({ source: agent, query: "", active: null, activeKey: null, edits: {}, titleDraft: undefined });
    if (state.sessions.length === 0) void loadSessions();
  }
  void select(key);
}

function setSource(source: AgentSource): void {
  try { localStorage.setItem(SOURCE_KEY, source); } catch { /* storage may be unavailable */ }
  document.title = sourceTitle(source);
  const activeAgent = state.active?.agent;
  const keep = state.active && (source === "all" || activeAgent === source);
  setState({
    source,
    query: "",
    active: keep ? state.active : null,
    activeKey: keep ? state.activeKey : null,
    edits: {},
    titleDraft: undefined,
    applyError: null,
    agentProjectFilter: null,
  });
  if (source !== "opencode" && state.sessions.length === 0) void loadSessions();
}

function setQuery(query: string): void {
  setState({ query });
}

function stageText(messageId: string, partId: string, value: string): void {
  const active = state.active;
  if (!active) return;
  const message = active.messages.find((entry) => entry.id === messageId);
  const part = message?.parts.find((entry) => entry.id === partId);
  if (!part) return;
  const key = editKey(messageId, partId);
  const next = { ...state.edits };
  if (value === (part.text ?? "")) delete next[key];
  else next[key] = value;
  setState({ edits: next, lastSaved: null, applyError: null });
}

function stageTitle(value: string | null): void {
  if (!state.active) return;
  setState({
    titleDraft: value !== null && value === state.active.title ? undefined : value,
    lastSaved: null,
    applyError: null,
  });
}

function discard(): void {
  setState({ edits: {}, titleDraft: undefined, allowRunning: false, applyError: null });
}

function setAllowRunning(value: boolean): void {
  setState({ allowRunning: value });
}

function setShowSubagents(value: boolean): void {
  try { localStorage.setItem(SUBAGENT_KEY, value ? "1" : "0"); } catch { /* storage may be unavailable */ }
  setState({ showSubagents: value });
}

function setAgentView(view: AgentView): void {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage may be unavailable */ }
  setState({ agentView: view });
}

function setAgentProjectFilter(filter: string | null): void {
  setState({ agentProjectFilter: filter });
}

function toggleAgentProject(id: string): void {
  const next = state.agentCollapsed.includes(id)
    ? state.agentCollapsed.filter((value) => value !== id)
    : [...state.agentCollapsed, id];
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
  setState({ agentCollapsed: next });
}

function setAllAgentProjectsCollapsed(collapsed: boolean, ids: string[]): void {
  const next = collapsed ? ids : [];
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
  setState({ agentCollapsed: next });
}

function setDetailsOpen(value: boolean): void {
  setState({ detailsOpen: value });
}

async function apply(): Promise<boolean> {
  const active = state.active;
  if (!active) return false;
  const edits: AgentApplyRequest["edits"] = [];
  for (const message of active.messages) {
    for (const part of message.parts) {
      if (part.type !== "text") continue;
      if (!isPartEdited(message.id, part.id, part.text ?? "")) continue;
      edits.push({
        message_id: message.id,
        part_id: part.id,
        value: state.edits[editKey(message.id, part.id)] ?? part.text ?? "",
      });
    }
  }
  const title = state.titleDraft === undefined ? undefined : state.titleDraft;
  if (edits.length === 0 && title === undefined) return false;
  setState({ applying: true, applyError: null });
  const body: AgentApplyRequest = {
    base_hash: active.base_hash,
    title,
    edits,
    allow_running: state.allowRunning,
    confirmation: active.title,
    message: `Edit ${edits.length} message${edits.length === 1 ? "" : "s"}${title !== undefined ? " and the title" : ""}`,
  };
  try {
    const result = await api<AgentApplyResult>(
      `/agents/${active.agent}/sessions/${encodeURIComponent(active.id)}/apply`,
      { ...jsonBody(body) },
    );
    setState({ applying: false, edits: {}, titleDraft: undefined, allowRunning: false });
    recast.notify("ok", `Saved ${result.written} change${result.written === 1 ? "" : "s"} in ${active.agent === "claude" ? "Claude Code" : "Codex"}`, result.note ?? undefined);
    await select(active.key, { offset: active.window.offset, limit: Math.min(500, Math.max(active.window.limit, active.messages.length)) });
    setState({ lastSaved: result });
    void loadAgents();
    return true;
  } catch (error) {
    setState({
      applying: false,
      applyError: error instanceof ClientError ? `${error.message} ${error.hint ?? ""}`.trim() : errorMessage(error),
    });
    return false;
  }
}

async function refresh(): Promise<void> {
  await Promise.all([loadAgents(), loadSessions()]);
  if (state.active) await select(state.active.key);
}

async function loadBackups(): Promise<void> {
  setState({ backupsLoading: true });
  try {
    const response = await api<{ backups: AgentBackup[] }>("/agents/backups");
    setState({ backups: response.backups, backupsLoading: false });
  } catch (error) {
    setState({ backupsLoading: false, applyError: errorMessage(error) });
  }
}

async function restoreBackup(id: string, allowRunning = false): Promise<boolean> {
  try {
    await api("/agents/backups/restore", { ...jsonBody({ id, allow_running: allowRunning }) });
    recast.notify("ok", "Backup restored", "Recast took a fresh safety copy before restoring.");
    setState({ backupsOpen: false });
    await refresh();
    return true;
  } catch (error) {
    recast.notify("error", "Restore failed", error instanceof ClientError ? error.hint : undefined);
    return false;
  }
}

export const libraryActions = {
  bootstrap,
  refresh,
  setSource,
  setQuery,
  select,
  openSession,
  loadEarlier,
  stageText,
  stageTitle,
  discard,
  setAllowRunning,
  setShowSubagents,
  setAgentView,
  setAgentProjectFilter,
  toggleAgentProject,
  setAllAgentProjectsCollapsed,
  setDetailsOpen,
  apply,
  loadBackups,
  setBackupsOpen: (open: boolean) => {
    setState({ backupsOpen: open });
    if (open) void loadBackups();
  },
  clearSaved: () => setState({ lastSaved: null, applyError: null }),
  closeSession: () => {
    setState({ active: null, activeKey: null, edits: {}, titleDraft: undefined, applyError: null, allowRunning: false });
    document.title = sourceTitle(state.source);
  },
  restoreBackup,
};
