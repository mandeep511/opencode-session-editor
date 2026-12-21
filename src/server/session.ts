import type {
  Draft,
  Issue,
  Session,
  SessionActivity,
  SessionManifest,
  SessionParent,
  SessionSubagent,
  ValidationResult,
} from "../shared/types";
import {
  computeBaseHashCached,
  countBusySessionsInProject,
  countSession,
  getProjectRow,
  isSessionBusy,
  mapProject,
  mapSession,
  openRead,
  readInstructions,
  readProjectDirectories,
  requireSession,
} from "./db";
import { getHead, listBranches } from "./repo";
import { planDraft } from "./draft";
import { validateInstructions, validateProjectValues, validateSessionValues } from "./validate";

const JSON_SESSION_FIELDS = new Set(["metadata", "summary_diffs", "revert", "permission", "model"]);

export function buildManifest(sessionId: string, defaultBranch: string): SessionManifest {
  const raw = requireSession(sessionId);
  const parseErrors: string[] = [];
  const session = mapSession(raw, parseErrors);
  const rawProject = getProjectRow(session.project_id);
  if (!rawProject) {
    throw new Error(`Project ${session.project_id} is missing; the session is orphaned`);
  }
  const project = mapProject(rawProject, parseErrors);
  const directories = readProjectDirectories(session.project_id);
  const instructions = readInstructions(sessionId);
  const counts = countSession(sessionId);

  const session_raw: Record<string, string> = {};
  for (const field of JSON_SESSION_FIELDS) {
    const value = raw[field];
    if (typeof value !== "string" || value.trim() === "") continue;
    try { JSON.parse(value); } catch { session_raw[field] = value; }
  }

  const db = openRead();
  const parentExists = session.parent_id
    ? Boolean(db.prepare("SELECT 1 FROM session_v2 WHERE id = ?").get(session.parent_id))
    : undefined;
  const slugCount = (db
    .prepare("SELECT COUNT(*) AS c FROM session_v2 WHERE project_id = ? AND slug = ?")
    .get(session.project_id, session.slug) as { c: number }).c;
  const projectSessions = (db
    .prepare("SELECT COUNT(*) AS c FROM session_v2 WHERE project_id = ?")
    .get(session.project_id) as { c: number }).c;

  const issues: Issue[] = [
    ...validateSessionValues(session, {
      projectExists: true,
      parentExists,
      sessionCountBySlug: slugCount,
    }),
    ...validateProjectValues(project, directories, projectSessions),
    ...validateInstructions(instructions),
  ];
  for (const error of parseErrors) {
    issues.push({
      id: `parse.${error}`,
      severity: "warning",
      path: "session",
      title: "Stored JSON could not be parsed",
      detail: `${error}. The field is shown as empty until you repair it.`,
      fix: "Open the broken field, paste valid JSON, and apply the repair.",
      source: "session",
    });
  }

  const branches = listBranches(sessionId);
  const head = getHead(sessionId, defaultBranch);
  const busy = isSessionBusy(raw);
  const otherBusy = countBusySessionsInProject(session.project_id, sessionId);

  const parentRow = session.parent_id
    ? (db
        .prepare("SELECT id, title, slug FROM session_v2 WHERE id = ?")
        .get(session.parent_id) as { id: string; title: string | null; slug: string } | undefined)
    : undefined;
  const parentSession: SessionParent | null = parentRow
    ? { id: String(parentRow.id), title: parentRow.title ?? null, slug: String(parentRow.slug) }
    : null;
  const subagents: SessionSubagent[] = (
    db
      .prepare(
        `SELECT s.id, s.title, s.slug, s.agent, s.time_created, s.time_updated, s.time_busy, s.time_idle,
                (SELECT COUNT(*) FROM session_message m WHERE m.session_id = s.id) AS message_count
           FROM session_v2 s
          WHERE s.parent_id = ?
          ORDER BY s.time_created ASC, s.id ASC`,
      )
      .all(sessionId) as Record<string, unknown>[]
  ).map((row) => ({
    id: String(row.id),
    title: (row.title as string | null) ?? null,
    slug: String(row.slug),
    agent: (row.agent as string | null) ?? null,
    message_count: Number(row.message_count ?? 0),
    time_created: Number(row.time_created),
    time_updated: Number(row.time_updated),
    busy: isSessionBusy(row),
  }));

  return {
    session,
    project,
    project_directories: directories,
    instructions,
    counts,
    base_hash: computeBaseHashCached(sessionId),
    branches,
    head,
    issues: dedupe(issues),
    parsed_errors: parseErrors,
    busy,
    busy_since: busy ? Number(raw.time_busy) : null,
    other_busy_in_project: otherBusy,
    parent_session: parentSession,
    subagents,
    session_raw,
  };
}

export function readSessionActivity(sessionId: string): SessionActivity {
  const raw = requireSession(sessionId);
  const busy = isSessionBusy(raw);
  return {
    busy,
    busy_since: busy ? Number(raw.time_busy) : null,
    other_busy_in_project: countBusySessionsInProject(String(raw.project_id), sessionId),
  };
}

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((entry) => {
    const key = `${entry.severity}:${entry.path}:${entry.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function validateDraft(input: {
  sessionId: string;
  draft: Draft;
  baseHash: string;
  touchSession: boolean;
}): ValidationResult {
  const plan = planDraft({
    sessionId: input.sessionId,
    draft: input.draft,
    baseHash: input.baseHash,
    touchSession: input.touchSession,
  });
  let conflictDetail: string | null = null;
  if (plan.conflict) {
    conflictDetail =
      "OpenCode wrote to this session after Recast loaded it. Your staged values are still here; reload to see the newer rows, then reapply what you want.";
  }
  return {
    ok: !plan.has_errors,
    issues: plan.issues,
    diff: plan.diff,
    base_hash: input.baseHash,
    current_hash: plan.current_hash,
    conflict: plan.conflict,
    conflict_detail: conflictDetail,
    busy: plan.busy,
    stats: {
      messages: plan.stats.messages,
      parts: plan.stats.parts,
      changed_rows: plan.stats.changed_rows,
    },
  };
}

export function sessionLabel(session: Session): string {
  return session.title?.trim() || session.slug || session.id;
}
