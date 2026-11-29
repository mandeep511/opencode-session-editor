import type { SessionListItem } from "../shared/types";

export type SessionSort = "updated" | "title" | "created" | "messages";
export type ProjectSort = "name" | "recent" | "sessions";

export const SESSION_SORTS: readonly SessionSort[] = ["updated", "title", "created", "messages"];
export const PROJECT_SORTS: readonly ProjectSort[] = ["name", "recent", "sessions"];

const byTitle = (a: SessionListItem, b: SessionListItem): number =>
  (a.title || "Untitled session").localeCompare(b.title || "Untitled session", undefined, {
    sensitivity: "base",
    numeric: true,
  });

/**
 * Every session list is a view over the same rows, so sorting is a pure
 * projection: the caller keeps its own array and this returns a new ordering.
 * Ties fall back to recency so two sessions that share a title never jump
 * around between renders.
 */
export function sortSessions(list: readonly SessionListItem[], sort: SessionSort): SessionListItem[] {
  const copy = [...list];
  if (sort === "title") return copy.sort((a, b) => byTitle(a, b) || b.time_updated - a.time_updated);
  if (sort === "created") return copy.sort((a, b) => b.time_created - a.time_created);
  if (sort === "messages") {
    return copy.sort((a, b) => b.message_count - a.message_count || b.time_updated - a.time_updated);
  }
  return copy.sort((a, b) => b.time_updated - a.time_updated);
}

interface ProjectLike {
  label: string;
  updated: number;
  sessions: readonly SessionListItem[];
}

const byLabel = (a: ProjectLike, b: ProjectLike): number =>
  a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true });

/** Folders are the outer layer; sessions keep their own independent order. */
export function sortProjects<T extends ProjectLike>(groups: readonly T[], sort: ProjectSort): T[] {
  const copy = [...groups];
  if (sort === "recent") return copy.sort((a, b) => b.updated - a.updated || byLabel(a, b));
  if (sort === "sessions") return copy.sort((a, b) => b.sessions.length - a.sessions.length || byLabel(a, b));
  return copy.sort(byLabel);
}
