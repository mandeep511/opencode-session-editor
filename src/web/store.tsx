import { useRef, useSyncExternalStore } from "react";
import type {
  ApplyOptions,
  ApplyResult,
  BackupInfo,
  BranchInfo,
  CommitSummary,
  DraftMessage,
  DraftPart,
  Instructions,
  JobRecord,
  Json,
  MessageDetail,
  ProjectDirectory,
  ProjectSummary,
  ServerStatus,
  SessionActivity,
  SessionListItem,
  SessionManifest,
  ValidationResult,
} from "../shared/types";
import { api, ClientError, errorMessage, jsonBody } from "./api";
import { buildComposedMessage, type ComposeInput } from "./compose";
import { buildDraft, copyEditsForStage, editsEmpty, editsEquivalent, emptyEdits, type Edits } from "./edits";
import { sameJson } from "./format";
import { PROJECT_SORTS, SESSION_SORTS, type ProjectSort, type SessionSort } from "./sort";

export { buildDraft, editsEmpty, emptyEdits };
export type { Edits };

export interface ApplyForm {
  message: string;
  branch: string;
  mode: "auto" | "live" | "swap";
  backup_policy: ApplyOptions["backup_policy"];
  allow_warnings: boolean;
  allow_busy: boolean;
  touch_session: boolean;
  verify_integrity: boolean;
  confirmation: string;
}

export interface ActivityState extends SessionActivity {
  checked_at: number;
}

export type ApplyPhase =
  | { phase: "closed" }
  | { phase: "review" }
  | { phase: "running"; job: JobRecord | null }
  | { phase: "done"; result: ApplyResult }
  | { phase: "error"; error: ClientError | Error };

export type FieldsPanel = "session" | "project" | "instructions" | null;
export type Theme = "light" | "dark";
export type SessionView = "list" | "tree";
export type InspectorTab = "changes" | "checks" | "history";

export interface AppState {
  boot: ServerStatus | null;
  bootError: string | null;
  booting: boolean;
  sessions: SessionListItem[];
  sessionsLoading: boolean;
  projects: ProjectSummary[];
  query: string;
  projectFilter: string | null;
  view: SessionView;
  collapsedProjects: string[];
  listSort: SessionSort;
  treeSessionSort: SessionSort;
  treeProjectSort: ProjectSort;
  activeId: string | null;
  pendingSelect: string | null;
  manifest: SessionManifest | null;
  activity: ActivityState | null;
  messages: MessageDetail[];
  windowStart: number;
  totalMessages: number;
  loadingSession: boolean;
  sessionError: string | null;
  edits: Edits;
  past: Edits[];
  future: Edits[];
  validation: ValidationResult | null;
  validating: boolean;
  history: { commits: CommitSummary[]; branches: BranchInfo[] };
  tab: InspectorTab;
  inspectorOpen: boolean;
  theme: Theme;
  apply: ApplyPhase;
  applyForm: ApplyForm;
  settingsOpen: boolean;
  backupsOpen: boolean;
  paletteOpen: boolean;
  fields: FieldsPanel;
  focusMessage: string | null;
  toast: { id: number; kind: "ok" | "error" | "info"; message: string; hint?: string } | null;
  lastSaved: ApplyResult | null;
  backups: BackupInfo[];
  backupsLoading: boolean;
  backupsStats: { commits: number; objects: number; size: number } | null;
  backupsDir: string | null;
}

const PAGE = 60;
const THEME_KEY = "recast-theme";
const VIEW_KEY = "recast-session-view";
const LIST_SORT_KEY = "recast-sort-list";
const TREE_SESSION_SORT_KEY = "recast-sort-tree-sessions";
const TREE_PROJECT_SORT_KEY = "recast-sort-tree-projects";

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function initialView(): SessionView {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "list" || saved === "tree") return saved;
  } catch {
    // storage may be unavailable; the default still works
  }
  return "tree";
}

function storedChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    if (saved && (allowed as readonly string[]).includes(saved)) return saved as T;
  } catch {
    // storage may be unavailable; the default still works
  }
  return fallback;
}

function storeChoice(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage may be unavailable */ }
}

function forgetChoice(key: string): void {
  try { localStorage.removeItem(key); } catch { /* storage may be unavailable */ }
}

function defaultApplyForm(branch: string): ApplyForm {
  return {
    message: "",
    branch,
    mode: "auto",
    backup_policy: "every-apply",
    allow_warnings: false,
    allow_busy: false,
    touch_session: false,
    verify_integrity: true,
    confirmation: "",
  };
}

const initialThemeValue = initialTheme();
const initialViewValue = initialView();
const initialListSort = storedChoice(LIST_SORT_KEY, SESSION_SORTS, "updated");
const initialTreeSessionSort = storedChoice(TREE_SESSION_SORT_KEY, SESSION_SORTS, "updated");
const initialTreeProjectSort = storedChoice(TREE_PROJECT_SORT_KEY, PROJECT_SORTS, "name");

let state: AppState = {
  boot: null,
  bootError: null,
  booting: true,
  sessions: [],
  sessionsLoading: false,
  projects: [],
  query: "",
  projectFilter: null,
  view: initialViewValue,
  collapsedProjects: [],
  listSort: initialListSort,
  treeSessionSort: initialTreeSessionSort,
  treeProjectSort: initialTreeProjectSort,
  activeId: null,
  pendingSelect: null,
  manifest: null,
  activity: null,
  messages: [],
  windowStart: 0,
  totalMessages: 0,
  loadingSession: false,
  sessionError: null,
  edits: emptyEdits(),
  past: [],
  future: [],
  validation: null,
  validating: false,
  history: { commits: [], branches: [] },
  tab: "changes",
  inspectorOpen: false,
  theme: initialThemeValue,
  apply: { phase: "closed" },
  applyForm: defaultApplyForm("main"),
  settingsOpen: false,
  backupsOpen: false,
  paletteOpen: false,
  fields: null,
  focusMessage: null,
  toast: null,
  lastSaved: null,
  backups: [],
  backupsLoading: false,
  backupsStats: null,
  backupsDir: null,
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getState(): AppState {
  return state;
}

function setState(patch: Partial<AppState> | ((current: AppState) => Partial<AppState>)): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  let changed = false;
  for (const key of Object.keys(next) as (keyof AppState)[]) {
    if (next[key] !== state[key]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  state = { ...state, ...next };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppState<T>(selector: (current: AppState) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  const selectorRef = useRef(selector);
  const equalRef = useRef(isEqual);
  selectorRef.current = selector;
  equalRef.current = isEqual;
  const cache = useRef<{ state: AppState; selector: (current: AppState) => T; value: T } | null>(null);
  const getSnapshot = useRef(() => {
    const current = state;
    const activeSelector = selectorRef.current;
    const previous = cache.current;
    if (previous && previous.state === current && previous.selector === activeSelector) return previous.value;
    const next = activeSelector(current);
    if (previous && equalRef.current(previous.value, next)) {
      cache.current = { state: current, selector: activeSelector, value: previous.value };
      return previous.value;
    }
    cache.current = { state: current, selector: activeSelector, value: next };
    return next;
  }).current;
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export const selectHasEdits = (current: AppState): boolean => !editsEmpty(current.edits);
export function useHasEdits(): boolean {
  return useAppState(selectHasEdits);
}

function applyThemeToDom(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

applyThemeToDom(initialThemeValue);

let requestSeq = 0;
let validateSeq = 0;
let validateTimer: number | null = null;
let searchTimer: number | null = null;
let activityTimer: number | null = null;
let toastSeq = 0;

function notify(kind: "ok" | "error" | "info", message: string, hint?: string): void {
  toastSeq += 1;
  const id = toastSeq;
  setState({ toast: { id, kind, message, hint } });
  window.setTimeout(() => {
    if (getState().toast?.id === id) setState({ toast: null });
  }, kind === "error" ? 9000 : 4500);
}

function scheduleValidation(): void {
  if (validateTimer !== null) window.clearTimeout(validateTimer);
  const current = getState();
  if (!current.activeId || !current.manifest) return;
  if (editsEmpty(current.edits) && !current.applyForm.touch_session) {
    setState({ validation: null, validating: false });
    return;
  }
  setState({ validating: true });
  const seq = ++validateSeq;
  const sessionId = current.activeId;
  const baseHash = current.manifest.base_hash;
  const draft = buildDraft(current.edits);
  const touchSession = current.applyForm.touch_session;
  validateTimer = window.setTimeout(() => {
    void (async () => {
      try {
        const result = await api<ValidationResult>("/validate", {
          ...jsonBody({ session_id: sessionId, base_hash: baseHash, draft, touch_session: touchSession }),
        });
        if (seq !== validateSeq) return;
        setState({ validation: result, validating: false });
      } catch (error) {
        if (seq !== validateSeq) return;
        setState({
          validating: false,
          validation: getState().validation
            ? {
                ...getState().validation!,
                ok: false,
                issues: [
                  ...getState().validation!.issues,
                  {
                    id: "validate.failed",
                    severity: "error",
                    path: "session",
                    title: "Validation could not run",
                    detail: errorMessage(error),
                    fix: "Reload the session and try again.",
                    source: "apply",
                  },
                ],
              }
            : null,
        });
      }
    })();
  }, 420);
}

async function loadSessions(query: string): Promise<void> {
  setState({ sessionsLoading: true });
  try {
    const data = await api<{ sessions: SessionListItem[] }>(`/sessions?q=${encodeURIComponent(query)}`);
    setState({ sessions: data.sessions, sessionsLoading: false });
  } catch (error) {
    setState({ sessionsLoading: false });
    notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
  }
}

async function loadHistory(sessionId: string): Promise<void> {
  try {
    const data = await api<{ commits: CommitSummary[]; branches: BranchInfo[] }>(`/session/${sessionId}/history`);
    if (getState().activeId !== sessionId) return;
    setState({ history: { commits: data.commits, branches: data.branches } });
  } catch {
    // History is supporting information; a failure does not block editing.
  }
}

function stopActivityWatch(): void {
  if (activityTimer !== null) {
    window.clearInterval(activityTimer);
    activityTimer = null;
  }
}

/**
 * Activity is derived from OpenCode's busy/idle markers, not from a local
 * guess. The poll only runs while the apply review is open, so an idle editor
 * costs nothing.
 */
function applyActivity(data: SessionActivity): void {
  const id = getState().activeId;
  if (!id) return;
  const patch: Partial<AppState> = {
    activity: { ...data, checked_at: Date.now() },
  };
  const sessions = getState().sessions;
  const index = sessions.findIndex((session) => session.id === id);
  if (index >= 0 && sessions[index]!.busy !== data.busy) {
    const next = [...sessions];
    next[index] = { ...next[index]!, busy: data.busy };
    patch.sessions = next;
  }
  if (!data.busy && getState().applyForm.allow_busy) {
    patch.applyForm = { ...getState().applyForm, allow_busy: false };
  }
  setState(patch);
}

async function refreshActivity(): Promise<void> {
  const id = getState().activeId;
  if (!id) return;
  try {
    const data = await api<SessionActivity>(`/session/${id}/activity`);
    if (getState().activeId !== id) return;
    applyActivity(data);
  } catch {
    // Activity is advisory. A failed poll keeps the last known state.
  }
}

function startActivityWatch(): void {
  stopActivityWatch();
  if (!getState().activeId) return;
  activityTimer = window.setInterval(() => {
    void refreshActivity();
  }, 5000);
}

async function fetchWindow(sessionId: string, start: number, limit: number) {
  return api<{ messages: MessageDetail[]; total: number; offset: number }>(
    `/session/${sessionId}/messages?offset=${start}&limit=${limit}`,
  );
}

/** Keep the selected row visible when the layout or its ordering changes. */
function revealActiveSession(): void {
  window.requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(".session-item[data-active], .tree-session[data-active]")
      ?.scrollIntoView({ block: "nearest" });
  });
}

async function loadSession(sessionId: string, keepEdits: boolean): Promise<void> {
  const sequence = ++requestSeq;
  stopActivityWatch();
  setState({
    activeId: sessionId,
    activity: null,
    loadingSession: true,
    sessionError: null,
    manifest: keepEdits ? getState().manifest : null,
    messages: keepEdits ? getState().messages : [],
    windowStart: keepEdits ? getState().windowStart : 0,
    totalMessages: keepEdits ? getState().totalMessages : 0,
    pendingSelect: null,
    apply: { phase: "closed" },
    applyForm: {
      ...getState().applyForm,
      message: "",
      confirmation: "",
      allow_warnings: false,
      allow_busy: false,
    },
    focusMessage: null,
    lastSaved: null,
    ...(keepEdits ? {} : { edits: emptyEdits(), past: [], future: [], validation: null, tab: "changes" as const }),
  });
  try {
    const manifest = await api<SessionManifest>(`/session/${sessionId}`);
    if (sequence !== requestSeq) return;
    const total = manifest.counts.messages;
    const start = Math.max(0, total - PAGE);
    const page = await fetchWindow(sessionId, start, PAGE);
    if (sequence !== requestSeq) return;
    setState({
      manifest,
      activity: {
        busy: manifest.busy,
        busy_since: manifest.busy_since,
        other_busy_in_project: manifest.other_busy_in_project,
        checked_at: Date.now(),
      },
      messages: page.messages,
      windowStart: page.offset,
      totalMessages: page.total,
      loadingSession: false,
      sessionError: null,
    });
    document.title = `${manifest.session.title || manifest.session.slug} — Recast`;
    void loadHistory(sessionId);
    revealActiveSession();
    startActivityWatch();
    if (!keepEdits) {
      window.requestAnimationFrame(() => {
        const scroller = document.querySelector<HTMLElement>(".transcript");
        if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 4) return;
        const isMobileViewport = window.matchMedia("(max-width: 900px)").matches;
        if (isMobileViewport || scroller.scrollHeight > scroller.clientHeight * 1.35) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      });
    } else if (!editsEmpty(getState().edits)) {
      scheduleValidation();
    }
  } catch (error) {
    if (sequence !== requestSeq) return;
    setState({ loadingSession: false, sessionError: errorMessage(error) });
    notify("error", "Could not open that session", error instanceof ClientError ? error.hint : undefined);
  }
}

async function refreshAll(): Promise<void> {
  setState({ booting: true, bootError: null });
  try {
    const boot = await api<ServerStatus>("/status");
    const projects = boot.schema.compatible ? (await api<{ projects: ProjectSummary[] }>("/projects")).projects : [];
    const sessions = boot.schema.compatible
      ? (await api<{ sessions: SessionListItem[] }>("/sessions?q=")).sessions
      : [];
    const firstBoot = getState().boot === null;
    setState({
      boot,
      booting: false,
      bootError: null,
      projects,
      sessions,
      applyForm: {
        ...getState().applyForm,
        ...(firstBoot ? { branch: boot.config.default_branch, backup_policy: boot.config.backup_policy } : {}),
      },
    });
    const active = getState().activeId;
    if (active && (sessions.some((session) => session.id === active) || getState().manifest?.session.id === active)) {
      void loadSession(active, true);
    }
  } catch (error) {
    setState({ booting: false, bootError: errorMessage(error) });
  }
}

async function pollJob(jobId: string): Promise<JobRecord> {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const job = await api<JobRecord>(`/jobs/${jobId}`);
    setState({ apply: { phase: "running", job } });
    if (job.state === "done" || job.state === "error") return job;
    await new Promise((resolve) => window.setTimeout(resolve, 320));
  }
  throw new Error("The write did not finish within two minutes. Check Backups before retrying.");
}

function stageEdits(mutator: (edits: Edits) => void): void {
  const current = getState().edits;
  const next = copyEditsForStage(current);
  mutator(next);
  if (editsEquivalent(next, current)) return;
  setState({
    edits: next,
    past: [...getState().past.slice(-59), current],
    future: [],
    lastSaved: null,
  });
  scheduleValidation();
}

function toDraftPart(part: MessageDetail["parts"][number]): DraftPart {
  return {
    ordinal: part.ordinal,
    type: part.type,
    call_id: part.call_id,
    time_created: part.time_created,
    time_updated: part.time_updated,
    data: part.data,
  };
}

function draftFor(message: MessageDetail): DraftMessage {
  return {
    id: message.id,
    client_key: message.id,
    type: message.type,
    seq: message.seq,
    time_created: message.time_created,
    time_updated: message.time_updated,
    data: message.data,
    parts: message.parts.map(toDraftPart),
  };
}

function sameDraft(draft: DraftMessage, original: MessageDetail): boolean {
  if (draft.type !== original.type) return false;
  if ((draft.seq ?? original.seq) !== original.seq) return false;
  if (!sameJson(draft.data, original.data)) return false;
  const parts = draft.parts.map((part, index) => ({
    ordinal: index,
    type: part.type,
    call_id: part.call_id,
    time_created: part.time_created ?? original.parts[index]?.time_created,
    time_updated: part.time_updated ?? original.parts[index]?.time_updated,
    data: part.data,
  }));
  const originalParts = original.parts.map((part) => ({
    ordinal: part.ordinal,
    type: part.type,
    call_id: part.call_id,
    time_created: part.time_created,
    time_updated: part.time_updated,
    data: part.data,
  }));
  return sameJson(parts, originalParts);
}

function defaultCommitMessage(current: AppState, total: number): string {
  const title = current.manifest?.session.title || current.manifest?.session.slug || "session";
  if (total <= 0) return `Edit ${title}`;
  return `Edit ${total} ${total === 1 ? "change" : "changes"} in ${title}`;
}

async function loadBackups(): Promise<void> {
  setState({ backupsLoading: true });
  try {
    const data = await api<{
      backups: BackupInfo[];
      stats: { commits: number; objects: number; size: number };
      backups_dir: string;
    }>("/backups");
    setState({ backups: data.backups, backupsStats: data.stats, backupsDir: data.backups_dir, backupsLoading: false });
  } catch (error) {
    setState({ backupsLoading: false });
    notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
  }
}

export interface Actions {
  bootstrap: () => Promise<void>;
  refreshAll: () => Promise<void>;
  setQuery: (query: string) => void;
  setProjectFilter: (filter: string | null) => void;
  setView: (view: SessionView) => void;
  setListSort: (sort: SessionSort) => void;
  setTreeSessionSort: (sort: SessionSort) => void;
  setTreeProjectSort: (sort: ProjectSort) => void;
  resetSorts: () => void;
  toggleProject: (id: string) => void;
  setAllProjectsCollapsed: (collapsed: boolean) => void;
  selectSession: (id: string) => void;
  confirmSelect: () => void;
  cancelSelect: () => void;
  goHome: () => void;
  discardAndGoHome: () => void;
  reloadSession: (keepEdits: boolean) => Promise<void>;
  refreshHistory: () => Promise<void>;
  refreshActivity: () => Promise<void>;
  loadEarlier: () => Promise<void>;
  loadLater: () => Promise<void>;
  jumpToMessage: (id: string) => Promise<void>;
  focusPath: (path: string) => void;
  stageSession: (field: string, value: Json) => void;
  discardSession: (field: string) => void;
  stageProject: (field: string, value: Json) => void;
  discardProject: (field: string) => void;
  stageDirectories: (directories: ProjectDirectory[]) => void;
  discardDirectories: () => void;
  stageInstructions: (instructions: Instructions) => void;
  discardInstructions: () => void;
  stageMessage: (id: string, updater: (draft: DraftMessage) => DraftMessage) => void;
  discardMessage: (id: string) => void;
  deleteMessage: (id: string) => void;
  undeleteMessage: (id: string) => void;
  appendMessage: (input: ComposeInput) => void;
  replaceNewMessage: (clientKey: string, input: ComposeInput) => void;
  undo: () => void;
  redo: () => void;
  setApplyForm: (patch: Partial<ApplyForm>) => void;
  openApply: () => void;
  closeApply: () => void;
  apply: () => Promise<void>;
  setTab: (tab: InspectorTab) => void;
  openInspector: (tab?: InspectorTab) => void;
  closeInspector: () => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setSettingsOpen: (open: boolean) => void;
  setBackupsOpen: (open: boolean) => void;
  refreshBackups: () => Promise<void>;
  setPaletteOpen: (open: boolean) => void;
  setFields: (panel: FieldsPanel) => void;
  createBranch: (name: string) => Promise<void>;
  restoreCommit: (id: string) => Promise<void>;
  createBackup: () => Promise<BackupInfo | null>;
  restoreBackup: (id: string, confirmation: string) => Promise<void>;
  saveConfig: (patch: Record<string, unknown>) => Promise<boolean>;
  restartOpenCode: () => Promise<void>;
  notify: (kind: "ok" | "error" | "info", message: string, hint?: string) => void;
  clearToast: () => void;
  dismissLastSaved: () => void;
}

export const actions: Actions = {
  bootstrap: refreshAll,
  refreshAll,

  setQuery: (query) => {
    setState({ query });
    if (searchTimer !== null) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      void loadSessions(query);
    }, 230);
  },

  setProjectFilter: (filter) => setState({ projectFilter: filter }),

  setView: (view) => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage may be unavailable */ }
    setState({ view });
    revealActiveSession();
  },

  setListSort: (sort) => {
    storeChoice(LIST_SORT_KEY, sort);
    setState({ listSort: sort });
  },

  setTreeSessionSort: (sort) => {
    storeChoice(TREE_SESSION_SORT_KEY, sort);
    setState({ treeSessionSort: sort });
  },

  setTreeProjectSort: (sort) => {
    storeChoice(TREE_PROJECT_SORT_KEY, sort);
    setState({ treeProjectSort: sort });
  },

  resetSorts: () => {
    forgetChoice(LIST_SORT_KEY);
    forgetChoice(TREE_SESSION_SORT_KEY);
    forgetChoice(TREE_PROJECT_SORT_KEY);
    setState({ listSort: "updated", treeSessionSort: "updated", treeProjectSort: "name" });
  },

  toggleProject: (id) => {
    const collapsed = getState().collapsedProjects;
    setState({
      collapsedProjects: collapsed.includes(id)
        ? collapsed.filter((value) => value !== id)
        : [...collapsed, id],
    });
  },

  setAllProjectsCollapsed: (collapsed) => {
    const ids = [...new Set(getState().sessions.map((session) => session.project_id))];
    setState({ collapsedProjects: collapsed ? ids : [] });
  },

  selectSession: (id) => {
    const current = getState();
    if (id === current.activeId) return;
    if (!editsEmpty(current.edits)) {
      setState({ pendingSelect: id });
      return;
    }
    void loadSession(id, false);
  },

  confirmSelect: () => {
    const id = getState().pendingSelect;
    if (!id) return;
    setState({ edits: emptyEdits(), past: [], future: [], pendingSelect: null });
    void loadSession(id, false);
  },

  cancelSelect: () => setState({ pendingSelect: null }),

  goHome: () => {
    if (!editsEmpty(getState().edits)) return;
    stopActivityWatch();
    setState({
      activeId: null,
      manifest: null,
      activity: null,
      messages: [],
      windowStart: 0,
      totalMessages: 0,
      history: { commits: [], branches: [] },
      validation: null,
      inspectorOpen: false,
      fields: null,
      loadingSession: false,
      sessionError: null,
    });
    document.title = "Recast — edit OpenCode sessions safely";
  },

  discardAndGoHome: () => {
    setState({ edits: emptyEdits(), past: [], future: [], validation: null });
    actions.goHome();
  },

  reloadSession: async (keepEdits) => {
    const id = getState().activeId;
    if (!id) return;
    await loadSession(id, keepEdits);
  },

  refreshHistory: async () => {
    const id = getState().activeId;
    if (id) await loadHistory(id);
  },

  refreshActivity: refreshActivity,

  loadEarlier: async () => {
    const current = getState();
    if (!current.activeId || current.windowStart <= 0) return;
    const start = Math.max(0, current.windowStart - PAGE);
    const limit = current.windowStart - start;
    try {
      const data = await fetchWindow(current.activeId, start, limit);
      setState({ messages: [...data.messages, ...getState().messages], windowStart: start, totalMessages: data.total });
    } catch (error) {
      notify("error", errorMessage(error));
    }
  },

  loadLater: async () => {
    const current = getState();
    if (!current.activeId) return;
    const offset = current.windowStart + current.messages.length;
    if (offset >= current.totalMessages) return;
    try {
      const data = await fetchWindow(current.activeId, offset, PAGE);
      setState({ messages: [...getState().messages, ...data.messages], totalMessages: data.total });
    } catch (error) {
      notify("error", errorMessage(error));
    }
  },

  jumpToMessage: async (id) => {
    const current = getState();
    if (!current.activeId) return;
    try {
      const located = await api<{ offset: number }>(
        `/session/${current.activeId}/locate?message_id=${encodeURIComponent(id)}`,
      );
      const start = Math.max(0, located.offset - 6);
      const data = await fetchWindow(current.activeId, start, PAGE);
      setState({ messages: data.messages, windowStart: data.offset, totalMessages: data.total, focusMessage: id });
      window.setTimeout(() => {
        const el = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 60);
    } catch (error) {
      notify("error", errorMessage(error));
    }
  },

  focusPath: (path) => {
    if (path.startsWith("session")) setState({ fields: "session" });
    else if (path.startsWith("project") || path.startsWith("directory")) setState({ fields: "project" });
    else if (path.startsWith("instructions")) setState({ fields: "instructions" });
    else {
      const match = path.match(/^messages\.([A-Za-z0-9_]+)/);
      if (match?.[1] && !match[1].startsWith("new")) void actions.jumpToMessage(match[1]);
      const newMatch = path.match(/^messages\.new\.([^.\s]+)/);
      if (newMatch?.[1]) {
        const el = document.querySelector(`[data-draft-key="${CSS.escape(newMatch[1])}"]`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
  },

  stageSession: (field, value) => {
    const manifest = getState().manifest;
    if (!manifest) return;
    stageEdits((edits) => {
      const original = (manifest.session as unknown as Record<string, Json>)[field];
      if (sameJson(original, value)) delete edits.session[field];
      else edits.session[field] = value;
    });
  },

  discardSession: (field) => stageEdits((edits) => { delete edits.session[field]; }),

  stageProject: (field, value) => {
    const manifest = getState().manifest;
    if (!manifest) return;
    stageEdits((edits) => {
      const original = (manifest.project as unknown as Record<string, Json>)[field];
      if (sameJson(original, value)) delete edits.project[field];
      else edits.project[field] = value;
    });
  },

  discardProject: (field) => stageEdits((edits) => { delete edits.project[field]; }),
  stageDirectories: (directories) => stageEdits((edits) => { edits.directories = directories; }),
  discardDirectories: () => stageEdits((edits) => { edits.directories = null; }),
  stageInstructions: (instructions) => stageEdits((edits) => { edits.instructions = instructions; }),
  discardInstructions: () => stageEdits((edits) => { edits.instructions = null; }),

  stageMessage: (id, updater) => {
    const current = getState();
    const existing = current.edits.messages[id];
    const loaded = current.messages.find((message) => message.id === id);
    if (!existing && !loaded) return;
    const next = updater(structuredClone(existing ?? draftFor(loaded!)));
    stageEdits((edits) => {
      if (next.id && loaded && sameDraft(next, loaded)) delete edits.messages[id];
      else edits.messages[id] = next;
    });
  },

  discardMessage: (id) => stageEdits((edits) => { delete edits.messages[id]; }),

  deleteMessage: (id) => stageEdits((edits) => {
    const draft = edits.messages[id];
    if (draft && draft.id === null) delete edits.messages[id];
    else {
      delete edits.messages[id];
      if (!edits.deleted.includes(id)) edits.deleted.push(id);
    }
  }),

  undeleteMessage: (id) => stageEdits((edits) => { edits.deleted = edits.deleted.filter((value) => value !== id); }),

  appendMessage: (input) => {
    const now = Date.now();
    const key = `new_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const draft = buildComposedMessage(input, now, key);
    stageEdits((edits) => { edits.messages[key] = draft; });
    notify("info", "Message staged", "Review it in Changes before applying.");
  },

  replaceNewMessage: (clientKey, input) => {
    const existing = getState().edits.messages[clientKey];
    if (!existing || existing.id !== null) return;
    const draft = buildComposedMessage(input, Date.now(), clientKey);
    stageEdits((edits) => { edits.messages[clientKey] = draft; });
    notify("info", "Staged message updated", "Review it in Changes before applying.");
  },

  undo: () => {
    const current = getState();
    if (current.past.length === 0) return;
    const previous = current.past[current.past.length - 1]!;
    setState({
      edits: previous,
      past: current.past.slice(0, -1),
      future: [current.edits, ...current.future].slice(0, 60),
    });
    scheduleValidation();
  },

  redo: () => {
    const current = getState();
    if (current.future.length === 0) return;
    const next = current.future[0]!;
    setState({
      edits: next,
      past: [...current.past, current.edits].slice(-60),
      future: current.future.slice(1),
    });
    scheduleValidation();
  },

  setApplyForm: (patch) => {
    setState({ applyForm: { ...getState().applyForm, ...patch } });
    if (Object.prototype.hasOwnProperty.call(patch, "touch_session")) scheduleValidation();
  },

  openApply: () => {
    const current = getState();
    if (!current.manifest) return;
    if (editsEmpty(current.edits) && !current.applyForm.touch_session) return;
    const total = current.validation?.diff.total ?? 0;
    setState({
      apply: { phase: "review" },
      applyForm: {
        ...current.applyForm,
        message: current.applyForm.message || defaultCommitMessage(current, total),
        allow_warnings: false,
        allow_busy: false,
        confirmation: "",
      },
    });
    void refreshActivity();
    startActivityWatch();
  },

  closeApply: () => {
    startActivityWatch();
    setState({
      apply: { phase: "closed" },
      applyForm: {
        ...getState().applyForm,
        allow_warnings: false,
        allow_busy: false,
        confirmation: "",
      },
    });
  },

  apply: async () => {
    const current = getState();
    if (!current.manifest || !current.activeId) return;
    const form = current.applyForm;
    const sessionId = current.activeId;
    const draft = buildDraft(current.edits);
    stopActivityWatch();
    setState({ apply: { phase: "running", job: null } });
    try {
      const response = await api<{ job_id: string }>("/apply", {
        ...jsonBody({
          session_id: sessionId,
          base_hash: current.manifest.base_hash,
          message: form.message || defaultCommitMessage(current, current.validation?.diff.total ?? 0),
          branch: form.branch || "main",
          draft,
          options: {
            mode: form.mode,
            backup_policy: form.backup_policy,
            allow_warnings: form.allow_warnings,
            allow_busy: form.allow_busy,
            touch_session: form.touch_session,
            verify_integrity: form.verify_integrity,
            confirmation: form.confirmation,
          },
        }),
      });
      const job = await pollJob(response.job_id);
      if (job.state === "error") {
        startActivityWatch();
        setState({ apply: { phase: "error", error: new ClientError(422, job.error ?? { message: "The write failed." }) } });
        return;
      }
      const result = job.result!;
      setState({
        apply: { phase: "done", result },
        lastSaved: result,
        edits: emptyEdits(),
        past: [],
        future: [],
        validation: null,
        applyForm: { ...getState().applyForm, message: "", confirmation: "", allow_busy: false },
      });
      await loadSession(sessionId, false);
      setState({ apply: { phase: "done", result }, lastSaved: result });
      await loadSessions(getState().query);
      const status = await api<ServerStatus>("/status");
      setState({ boot: status });
    } catch (error) {
      startActivityWatch();
      setState({ apply: { phase: "error", error: error as Error } });
    }
  },

  setTab: (tab) => {
    setState({ tab });
    if (tab === "history") void actions.refreshHistory();
  },

  openInspector: (tab) => {
    setState({ inspectorOpen: true, ...(tab ? { tab } : {}) });
    if (tab === "history") void actions.refreshHistory();
  },

  closeInspector: () => setState({ inspectorOpen: false }),

  setTheme: (theme) => {
    applyThemeToDom(theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage may be unavailable */ }
    setState({ theme });
  },

  toggleTheme: () => actions.setTheme(getState().theme === "light" ? "dark" : "light"),

  setSettingsOpen: (open) => setState({ settingsOpen: open }),

  setBackupsOpen: (open) => {
    setState({ backupsOpen: open });
    if (open) void loadBackups();
  },

  refreshBackups: loadBackups,

  setPaletteOpen: (open) => setState({ paletteOpen: open }),
  setFields: (panel) => setState({ fields: panel }),

  createBranch: async (name) => {
    const current = getState();
    if (!current.activeId) return;
    try {
      await api(`/session/${current.activeId}/branches`, { ...jsonBody({ name }) });
      notify("ok", `Branch ${name} created`);
      await loadHistory(current.activeId);
    } catch (error) {
      notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
    }
  },

  restoreCommit: async (id) => {
    const current = getState();
    if (!current.activeId || !current.manifest) return;
    setState({ apply: { phase: "running", job: null } });
    try {
      const result = await api<ApplyResult>(`/session/${current.activeId}/restore-commit`, {
        ...jsonBody({
          commit_id: id,
          branch: current.applyForm.branch || "main",
          message: `Restore to ${id.slice(0, 12)}`,
          options: {
            mode: current.applyForm.mode,
            backup_policy: current.applyForm.backup_policy,
            verify_integrity: current.applyForm.verify_integrity,
          },
        }),
      });
      setState({ apply: { phase: "done", result }, edits: emptyEdits(), past: [], future: [], validation: null });
      await loadSession(current.activeId, false);
      setState({ apply: { phase: "done", result } });
    } catch (error) {
      setState({ apply: { phase: "error", error: error as Error } });
    }
  },

  createBackup: async () => {
    try {
      const info = await api<BackupInfo>("/backups", { ...jsonBody({ reason: "manual snapshot" }) });
      notify("ok", "Snapshot created", `${Math.round(info.size / 1024 / 1024)} MB · ${info.integrity === "ok" ? "verified" : "check failed"}`);
      const status = await api<ServerStatus>("/status");
      setState({ boot: status });
      await loadBackups();
      return info;
    } catch (error) {
      notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
      return null;
    }
  },

  restoreBackup: async (id, confirmation) => {
    try {
      await api(`/backups/${id}/restore`, { ...jsonBody({ confirmation }) });
      notify("ok", "Database restored", "OpenCode was closed for the swap. Start it again to continue.");
      await refreshAll();
      await loadBackups();
    } catch (error) {
      notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
    }
  },

  saveConfig: async (patch) => {
    try {
      await api("/config", { method: "PUT", body: JSON.stringify(patch) });
      const status = await api<ServerStatus>("/status");
      setState({
        boot: status,
        applyForm: { ...getState().applyForm, backup_policy: status.config.backup_policy },
      });
      notify("ok", "Settings saved");
      await refreshAll();
      return true;
    } catch (error) {
      notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
      return false;
    }
  },

  restartOpenCode: async () => {
    try {
      const result = await api<{ layout?: string }>("/opencode/restart", { ...jsonBody({ confirmation: "RESTART" }) });
      notify(
        "info",
        "OpenCode is restarting",
        result.layout === "bun"
          ? "The desktop window and its CLI service will reopen in a moment."
          : "This window will disconnect when OpenCode closes.",
      );
    } catch (error) {
      notify("error", errorMessage(error), error instanceof ClientError ? error.hint : undefined);
    }
  },

  notify,
  clearToast: () => setState({ toast: null }),
  dismissLastSaved: () => setState({ lastSaved: null }),
};

export const useActions = (): Actions => actions;
