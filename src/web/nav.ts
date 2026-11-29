import { useSyncExternalStore } from "react";
import type { AgentSource } from "../shared/agents";
import { actions, editsEmpty, getState } from "./store";
import { libraryActions, libraryState } from "./library";

export interface Route {
  source: AgentSource;
  sessionId: string | null;
}

export interface PendingNavigation {
  route: Route;
  mode: "push" | "replace" | "pop";
  nextIndex: number | null;
  changes: number;
}

interface NavigationState {
  route: Route;
  index: number;
  maxIndex: number;
  pending: PendingNavigation | null;
}

const ROUTE_KEY = "recast-route";
const AGENTS: AgentSource[] = ["all", "opencode", "claude", "codex"];

function decodeId(value: string | undefined): string | null {
  if (!value) return null;
  try { return decodeURIComponent(value); } catch { return value; }
}

function parsePath(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/all") return { source: "all", sessionId: null };
  const match = /^\/(opencode|claude|codex)(?:\/([^/]+))?$/.exec(path);
  if (!match?.[1]) return { source: "all", sessionId: null };
  return { source: match[1] as AgentSource, sessionId: decodeId(match[2]) };
}

function routeUrl(route: Route): string {
  if (route.source === "all") return "/";
  return `/${route.source}${route.sessionId ? `/${encodeURIComponent(route.sessionId)}` : ""}`;
}

function sameRoute(a: Route, b: Route): boolean {
  return a.source === b.source && a.sessionId === b.sessionId;
}

function readStoredRoute(): Route | null {
  try {
    const raw = localStorage.getItem(ROUTE_KEY);
    if (!raw) return null;
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    const route = parsePath(url.pathname);
    if (!AGENTS.includes(route.source)) return null;
    return route.sessionId || route.source !== "all" ? route : null;
  } catch {
    return null;
  }
}

function storeRoute(route: Route): void {
  try { localStorage.setItem(ROUTE_KEY, routeUrl(route)); } catch { /* storage may be unavailable */ }
}

function dirtyChanges(): number {
  let changes = 0;
  const opencode = getState();
  if (!editsEmpty(opencode.edits)) changes += Math.max(1, opencode.validation?.diff.total ?? 0);
  const library = libraryState();
  changes += Object.keys(library.edits).length;
  if (library.titleDraft !== undefined && library.titleDraft !== library.active?.title) changes += 1;
  return changes;
}

function initialState(): NavigationState {
  const parsed = parsePath(window.location.pathname);
  const stored = window.location.pathname === "/" || window.location.pathname === "/all" ? readStoredRoute() : null;
  return {
    route: stored ?? parsed,
    index: 0,
    maxIndex: 0,
    pending: null,
  };
}

let state: NavigationState = initialState();
let ignorePop = false;

function emit(): void {
  for (const listener of listeners) listener();
}

const listeners = new Set<() => void>();

function setState(patch: Partial<NavigationState>): void {
  state = { ...state, ...patch };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNavigation<T>(selector: (value: NavigationState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

function applyRoute(route: Route): void {
  if (route.source === "opencode") {
    libraryActions.setSource("opencode");
    if (route.sessionId) actions.selectSession(route.sessionId);
    else actions.goHome();
    return;
  }
  libraryActions.setSource(route.source);
  if (route.sessionId) {
    void libraryActions.select(`${route.source}:${route.sessionId}`);
  } else {
    libraryActions.closeSession();
  }
}

function writeHistory(route: Route, replace: boolean): void {
  const index = replace ? state.index : state.index + 1;
  const maxIndex = replace ? index : Math.max(state.maxIndex, index);
  const historyState: Record<string, unknown> = { ...((window.history.state ?? {}) as Record<string, unknown>), recast: { index, route } };
  if (replace) window.history.replaceState(historyState, "", routeUrl(route));
  else window.history.pushState(historyState, "", routeUrl(route));
  state = { ...state, route, index, maxIndex, pending: null };
  storeRoute(route);
  emit();
  applyRoute(route);
}

function commit(route: Route, mode: PendingNavigation["mode"], nextIndex: number | null): void {
  if (!editsEmpty(getState().edits)) actions.discardAndGoHome();
  libraryActions.discard();
  if (mode === "pop") {
    state = { ...state, route, index: nextIndex ?? state.index, pending: null };
    storeRoute(route);
    emit();
    applyRoute(route);
    return;
  }
  writeHistory(route, mode === "replace");
}

/**
 * The one navigation entrance. It guards staged work before the URL moves, so
 * browser Back and an in-app row click behave the same way.
 */
export function navigate(route: Route, options: { replace?: boolean } = {}): void {
  if (state.pending) return;
  if (sameRoute(route, state.route)) return;
  const changes = dirtyChanges();
  if (changes > 0) {
    setState({
      pending: {
        route,
        mode: options.replace ? "replace" : "push",
        nextIndex: null,
        changes,
      },
    });
    return;
  }
  writeHistory(route, Boolean(options.replace));
}

export function confirmPending(): void {
  const pending = state.pending;
  if (!pending) return;
  commit(pending.route, pending.mode, pending.nextIndex);
}

export function cancelPending(): void {
  const pending = state.pending;
  if (!pending) return;
  if (pending.mode === "pop" && pending.nextIndex !== null) {
    const delta = state.index - pending.nextIndex;
    setState({ pending: null });
    if (delta !== 0) {
      ignorePop = true;
      window.history.go(delta);
    }
    return;
  }
  if (pending.mode === "pop") {
    window.history.replaceState({ ...((window.history.state ?? {}) as Record<string, unknown>), recast: { index: state.index, route: state.route } }, "", routeUrl(state.route));
  }
  setState({ pending: null });
}

export function back(): void {
  if (state.index <= 0) return;
  window.history.back();
}

export function forward(): void {
  if (state.index >= state.maxIndex) return;
  window.history.forward();
}

function onPopState(event: PopStateEvent): void {
  if (ignorePop) {
    ignorePop = false;
    return;
  }
  if (state.pending) return;
  const next = parsePath(window.location.pathname);
  const recast = (event.state as { recast?: { index?: number } } | null)?.recast;
  const nextIndex = typeof recast?.index === "number" ? recast.index : null;
  const changes = dirtyChanges();
  if (changes > 0 && !sameRoute(next, state.route)) {
    setState({ pending: { route: next, mode: "pop", nextIndex, changes } });
    return;
  }
  state = {
    ...state,
    route: next,
    index: nextIndex ?? state.index,
    maxIndex: Math.max(state.maxIndex, nextIndex ?? state.maxIndex),
    pending: null,
  };
  storeRoute(next);
  emit();
  applyRoute(next);
}

export function initNavigation(): void {
  const stored = readStoredRoute();
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const route = path === "/" || path === "/all" ? stored ?? state.route : parsePath(path);
  state = { ...state, route };
  window.history.replaceState({ ...((window.history.state ?? {}) as Record<string, unknown>), recast: { index: 0, route } }, "", routeUrl(route));
  storeRoute(route);
  window.addEventListener("popstate", onPopState);
  applyRoute(route);
}

export function navigationState(): NavigationState {
  return state;
}
