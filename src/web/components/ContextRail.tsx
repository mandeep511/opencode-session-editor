import type { Issue } from "../../shared/types";
import { useActions, useAppState } from "../store";
import { Icon } from "../icons";
import {
  formatBytes,
  formatCost,
  formatDateTime,
  formatCount,
  modelLabel,
  projectLabel,
  relativeTime,
  shortHash,
  truncate,
} from "../format";

const NO_ISSUES: Issue[] = [];

export function ContextRail() {
  const manifest = useAppState((state) => state.manifest);
  const commits = useAppState((state) => state.history.commits);
  const issues = useAppState((state) =>
    state.validation ? state.validation.issues : state.manifest ? state.manifest.issues : NO_ISSUES,
  );
  const latestBackup = useAppState((state) => state.boot?.health.latest_backup ?? null);
  const opencodeRunning = useAppState((state) => state.boot?.health.opencode_running ?? false);
  const activity = useAppState((state) => state.activity);
  const branch = useAppState((state) => state.applyForm.branch);
  const actions = useActions();

  if (!manifest) {
    return (
      <aside className="context-rail" aria-label="Session context">
        <div className="context-empty">
          <span className="context-mark">R</span>
          <p>Select a session to see its ledger.</p>
        </div>
      </aside>
    );
  }

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const session = manifest.session;

  return (
    <aside className="context-rail" aria-label="Session context">
      <section className="context-section">
        <h2 className="context-title">Session</h2>
        <dl className="context-facts">
          <div><dt>Project</dt><dd>{projectLabel(manifest.project.name, manifest.project.worktree)}</dd></div>
          <div><dt>Folder</dt><dd className="mono" title={session.directory}>{truncate(session.directory, 34)}</dd></div>
          <div><dt>Model</dt><dd>{truncate(modelLabel(session.model), 30)}</dd></div>
          <div><dt>Cost</dt><dd>{formatCost(session.cost)}</dd></div>
          <div><dt>Messages</dt><dd>{formatCount(manifest.counts.messages)}</dd></div>
          <div><dt>Updated</dt><dd>{relativeTime(session.time_updated)}</dd></div>
        </dl>
        <button className="context-link" onClick={() => actions.setFields("session")}>
          Session fields <Icon name="arrow-right" size={12} />
        </button>
      </section>

      <section className="context-section">
        <div className="context-head-row">
          <h2 className="context-title">Commits</h2>
          <span className="context-badge">{formatCount(commits.length)}</span>
        </div>
        {commits.length === 0 ? (
          <p className="context-quiet">No writes on <span className="mono">{branch || "main"}</span> yet.</p>
        ) : (
          <ol className="context-commits">
            {commits.slice(0, 4).map((commit) => (
              <li key={commit.id}>
                <span className="context-commit-dot" />
                <div>
                  <div className="context-commit-line">
                    <span className="mono">{shortHash(commit.id)}</span>
                    <span>{relativeTime(commit.created_at)}</span>
                  </div>
                  <p>{commit.message}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <button className="context-link" onClick={() => actions.openInspector("history")}>
          Open history <Icon name="arrow-right" size={12} />
        </button>
      </section>

      <section className="context-section">
        <h2 className="context-title">Checks</h2>
        <div className="context-checks">
          <button data-tone={errors > 0 ? "danger" : warnings > 0 ? "warn" : "ok"} onClick={() => actions.openInspector("checks")}>
            <Icon name={errors > 0 || warnings > 0 ? "alert" : "check"} size={14} />
            <span>
              {errors > 0
                ? `${errors} blocking`
                : warnings > 0
                  ? `${warnings} warning${warnings === 1 ? "" : "s"}`
                  : "All checks pass"}
            </span>
          </button>
        </div>
      </section>

      <section className="context-section">
        <h2 className="context-title">Safety</h2>
        <p className="context-quiet">
          {activity?.busy ?? manifest.busy
            ? "OpenCode is working on this session. Writes are held until the turn finishes."
            : `OpenCode is ${opencodeRunning ? "running; writes use a live patch" : "closed; file swap is available"}.`}
        </p>
        <button className="context-link" onClick={() => actions.setBackupsOpen(true)}>
          {latestBackup
            ? `Snapshot · ${formatBytes(latestBackup.size)} · ${formatDateTime(latestBackup.created_at)}`
            : "No snapshot yet"}
          <Icon name="arrow-right" size={12} />
        </button>
      </section>
    </aside>
  );
}
