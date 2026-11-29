import { useState } from "react";
import type { AgentBackup } from "../../shared/agents";
import { Icon } from "../icons";
import { formatBytes, formatDateTime, truncate } from "../format";
import { libraryActions, useLibrary } from "../library";
import { SourceMark } from "./SourceMark";

export function AgentBackupsDialog() {
  const backups = useLibrary((state) => state.backups);
  const loading = useLibrary((state) => state.backupsLoading);
  const agents = useLibrary((state) => state.agents);
  const [restore, setRestore] = useState<AgentBackup | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [allowRunning, setAllowRunning] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const running = restore ? Boolean(agents.find((agent) => agent.id === restore.agent)?.running) : false;

  return (
    <div className="scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) libraryActions.setBackupsOpen(false); }}>
      <section className="dialog backups-dialog agent-backups-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-backups-title">
        <header className="dialog-head">
          <div>
            <p className="dialog-eyebrow">Local safety copies</p>
            <h2 id="agent-backups-title">Agent snapshots</h2>
            <p className="muted">
              Every Claude Code and Codex write keeps the original files here. The latest eight per session are kept,
              and restoring always takes a fresh safety copy first.
            </p>
          </div>
          <button className="icon-btn" onClick={() => libraryActions.setBackupsOpen(false)} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>

        <div className="backups-body">
          <div className="backups-toolbar">
            <div className="backup-stats">
              <span>{loading && backups.length === 0 ? "Loading…" : `${backups.length} snapshot${backups.length === 1 ? "" : "s"}`}</span>
              <span className="muted">Claude Code and Codex only</span>
            </div>
            <button
              className="btn btn-small"
              onClick={() => { void libraryActions.refresh(); void libraryActions.loadBackups(); }}
            >
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>

          <div className="backup-list">
            {loading && backups.length === 0 && Array.from({ length: 4 }, (_, slot) => <div className="skeleton-row" key={slot} />)}
            {!loading && backups.length === 0 && (
              <div className="panel-empty">
                <Icon name="layers" size={22} />
                <h2>No agent snapshots yet</h2>
                <p>Save a title or message from Claude Code or Codex and the original files appear here.</p>
              </div>
            )}
            {backups.map((backup, position) => (
              <div className="backup-row" key={backup.id} data-selected={restore?.id === backup.id || undefined}>
                <div className="backup-main">
                  <div className="backup-line">
                    <SourceMark source={backup.agent} size={16} />
                    <span className="agent-backup-source">{backup.agent === "claude" ? "Claude Code" : "Codex"}</span>
                    {position === 0 && <span className="chip chip-quiet">latest</span>}
                    <span className="chip" data-tone={backup.integrity === "ok" ? "ok" : "danger"}>
                      {backup.integrity === "ok" ? "verified" : backup.integrity}
                    </span>
                  </div>
                  <p className="backup-reason">{backup.reason}</p>
                  <p className="backup-meta">
                    {formatDateTime(backup.created_at)} · {formatBytes(backup.size)}
                    {backup.session_id ? ` · ${truncate(backup.session_id, 26)}` : ""}
                  </p>
                </div>
                <div className="backup-actions">
                  <button
                    className="link-btn"
                    onClick={() => { void navigator.clipboard.writeText(backup.path); }}
                  >
                    Copy path
                  </button>
                  <button className="btn btn-small" onClick={() => { setRestore(backup); setConfirmation(""); setAllowRunning(false); }}>
                    Restore
                  </button>
                </div>

                {restore?.id === backup.id && (
                  <div className="restore-panel">
                    <p>
                      <strong>Restore this snapshot?</strong> Recast will first copy the current files aside, then put the
                      snapshot back. Any later edits to this session will be gone.
                    </p>
                    <label className="field confirm-field">
                      <span className="field-label">Type <span className="mono">RESTORE</span> to confirm</span>
                      <input
                        className="input mono"
                        value={confirmation}
                        onChange={(event) => setConfirmation(event.target.value)}
                        placeholder="RESTORE"
                        spellCheck={false}
                      />
                    </label>
                    <div className="banner-actions">
                      <button className="btn btn-small btn-quiet" onClick={() => setRestore(null)}>Cancel</button>
                      <button
                        className="btn btn-small btn-danger"
                        disabled={confirmation !== "RESTORE" || restoring || (running && !allowRunning)}
                        onClick={() => {
                          void (async () => {
                            setRestoring(true);
                            const ok = await libraryActions.restoreBackup(backup.id, allowRunning);
                            setRestoring(false);
                            if (ok) setRestore(null);
                          })();
                        }}
                      >
                        {restoring ? "Restoring…" : running && !allowRunning ? "Confirm the running agent" : "Restore snapshot"}
                      </button>
                    </div>
                    {running && (
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={allowRunning}
                          onChange={(event) => setAllowRunning(event.target.checked)}
                        />
                        <span>The agent is running. Restore anyway; reopen the session after it finishes.</span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="backups-foot">
            <span className="muted small">Snapshots live under</span>
            <code className="mono">backups/agents</code>
          </div>
        </div>
      </section>
    </div>
  );
}
