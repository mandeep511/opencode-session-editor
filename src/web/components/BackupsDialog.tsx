import { useState } from "react";
import { useActions, useAppState } from "../store";
import { Icon } from "../icons";
import { formatBytes, formatDateTime, truncate } from "../format";

export function BackupsDialog() {
  const backups = useAppState((state) => state.backups);
  const loading = useAppState((state) => state.backupsLoading);
  const stats = useAppState((state) => state.backupsStats);
  const backupsDir = useAppState((state) => state.backupsDir);
  const boot = useAppState((state) => state.boot);
  const actions = useActions();
  const [creating, setCreating] = useState(false);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [restoring, setRestoring] = useState(false);

  const running = boot!.health.opencode_running;
  const directory = backupsDir ?? boot!.data_dir;

  return (
    <div className="scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.setBackupsOpen(false); }}>
      <section className="dialog backups-dialog" role="dialog" aria-modal="true" aria-labelledby="backups-title">
        <header className="dialog-head">
          <div>
            <h2 id="backups-title">Snapshots</h2>
            <p className="muted">
              Full copies of <span className="mono">{boot!.health.db_path}</span>. Restoring swaps the file and requires OpenCode to be closed.
            </p>
          </div>
          <button className="icon-btn" onClick={() => actions.setBackupsOpen(false)} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>

        <div className="backups-body">
          <div className="backups-toolbar">
            <div className="backup-stats">
              <span>{loading && backups.length === 0 ? "Loading…" : `${backups.length} snapshots`}</span>
              <span className="muted">{stats ? `${stats.commits} commits · ${formatBytes(stats.size)} of history` : ""}</span>
            </div>
            <button
              className="btn btn-small"
              disabled={creating}
              onClick={() => {
                void (async () => {
                  setCreating(true);
                  await actions.createBackup();
                  setCreating(false);
                })();
              }}
            >
              <Icon name="download" size={14} /> {creating ? "Creating…" : "Create snapshot"}
            </button>
          </div>

          {running && (
            <div className="backup-warning">
              <Icon name="info" size={15} />
              <span>OpenCode is running. Live patching works, but restoring a snapshot is disabled until OpenCode is closed.</span>
            </div>
          )}

          <div className="backup-list">
            {loading && backups.length === 0 && Array.from({ length: 4 }, (_, slot) => <div className="skeleton-row" key={`skeleton-${slot}`} />)}
            {backups.map((backup, position) => (
              <div className="backup-row" key={backup.id} data-selected={restoreId === backup.id || undefined}>
                <div className="backup-main">
                  <div className="backup-line">
                    <span className="mono backup-id">{backup.id.slice(0, 18)}</span>
                    {position === 0 && <span className="chip chip-quiet">latest</span>}
                    <span className="chip" data-tone={backup.integrity === "ok" ? "ok" : "danger"}>
                      {backup.integrity === "ok" ? "verified" : backup.integrity}
                    </span>
                  </div>
                  <p className="backup-reason">{backup.reason}</p>
                  <p className="backup-meta">
                    {formatDateTime(backup.created_at)} · {formatBytes(backup.size)}
                    {backup.session_id ? ` · ${truncate(backup.session_id, 24)}` : ""}
                  </p>
                </div>
                <div className="backup-actions">
                  <button
                    className="link-btn"
                    onClick={() => { void navigator.clipboard.writeText(backup.path); actions.notify("ok", "Snapshot path copied"); }}
                  >
                    Copy path
                  </button>
                  <button
                    className="btn btn-small"
                    onClick={() => { setRestoreId(backup.id); setConfirmation(""); }}
                    disabled={running || backup.integrity !== "ok"}
                  >
                    Restore
                  </button>
                </div>

                {restoreId === backup.id && (
                  <div className="restore-panel">
                    <p>
                      <strong>Replace the live database with this snapshot?</strong> Recast will first take a snapshot of the
                      current database, then swap files. Rows written after this snapshot will be gone from OpenCode.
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
                      <button className="btn btn-small btn-quiet" onClick={() => setRestoreId(null)}>Cancel</button>
                      <button
                        className="btn btn-small btn-danger"
                        disabled={confirmation !== "RESTORE" || restoring}
                        onClick={() => {
                          void (async () => {
                            setRestoring(true);
                            await actions.restoreBackup(backup.id, confirmation);
                            setRestoring(false);
                            setRestoreId(null);
                          })();
                        }}
                      >
                        {restoring ? "Restoring…" : "Restore database"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {!loading && backups.length === 0 && (
              <div className="panel-empty">
                <Icon name="layers" size={22} />
                <h2>No snapshots yet</h2>
                <p>Create one before a risky edit, or let Recast take one on the next apply.</p>
              </div>
            )}
          </div>

          <div className="backups-foot">
            <span className="muted small">Snapshots live in</span>
            <code className="mono">{directory}</code>
            <button
              className="link-btn"
              onClick={() => { void navigator.clipboard.writeText(directory); actions.notify("ok", "Snapshots folder copied"); }}
            >
              Copy
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
