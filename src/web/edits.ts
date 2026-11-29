import type {
  Draft,
  DraftMessage,
  Instructions,
  Json,
  Project,
  ProjectDirectory,
} from "../shared/types";

/**
 * The editable overlay for one session.
 *
 * Snapshots are structurally shared: a new version copies only the maps and the
 * array it can touch. Every message draft is cloned by the store before an
 * updater runs, so an old snapshot never observes a later mutation. This keeps
 * undo history cheap without cloning megabytes of JSON on every keystroke.
 */
export interface Edits {
  session: Record<string, Json>;
  project: Record<string, Json>;
  directories: ProjectDirectory[] | null;
  instructions: Instructions | null;
  messages: Record<string, DraftMessage>;
  deleted: string[];
}

export function emptyEdits(): Edits {
  return { session: {}, project: {}, directories: null, instructions: null, messages: {}, deleted: [] };
}

export function editsEmpty(edits: Edits): boolean {
  return (
    Object.keys(edits.session).length === 0 &&
    Object.keys(edits.project).length === 0 &&
    edits.directories === null &&
    edits.instructions === null &&
    Object.keys(edits.messages).length === 0 &&
    edits.deleted.length === 0
  );
}

export function buildDraft(edits: Edits): Draft {
  const draft: Draft = {
    session: edits.session,
    messages: Object.values(edits.messages),
    deleted_message_ids: [...edits.deleted],
  };
  if (Object.keys(edits.project).length > 0 || edits.directories !== null) {
    draft.project = {
      ...(edits.project as Partial<Project>),
      ...(edits.directories !== null ? { directories: edits.directories } : {}),
    };
  }
  if (edits.instructions !== null) draft.instructions = edits.instructions;
  return draft;
}

/** Copy-on-write shell for one staged mutation. Nested values are shared. */
export function copyEditsForStage(edits: Edits): Edits {
  return {
    session: { ...edits.session },
    project: { ...edits.project },
    directories: edits.directories,
    instructions: edits.instructions,
    messages: { ...edits.messages },
    deleted: [...edits.deleted],
  };
}

function shallowRecordEqual<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Equality for a staged snapshot. Message drafts are compared by reference
 * because stageMessage replaces a draft only when its content changed. This is
 * O(number of keys) instead of serialising the whole edit set.
 */
export function editsEquivalent(a: Edits, b: Edits): boolean {
  return (
    a.directories === b.directories &&
    a.instructions === b.instructions &&
    shallowRecordEqual(a.session, b.session) &&
    shallowRecordEqual(a.project, b.project) &&
    shallowRecordEqual(a.messages, b.messages) &&
    a.deleted.length === b.deleted.length &&
    a.deleted.every((value, index) => value === b.deleted[index])
  );
}
