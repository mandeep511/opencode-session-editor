import { useState } from "react";
import { useActions, useAppState } from "../store";
import { Icon, RecastMark } from "../icons";
import { formatBytes, formatDateTime } from "../format";
import { useLibrary } from "../library";
import { navigate } from "../nav";
import { SourcePicker } from "./SourcePicker";

export function ConnectScreen() {
  const boot = useAppState((state) => state.boot);
  const actions = useActions();
  const agents = useLibrary((state) => state.agents);
  const [path, setPath] = useState(boot?.config.db_path ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    const ok = await actions.saveConfig({ db_path: path });
    setSaving(false);
    if (ok) await actions.refreshAll();
  };

  if (!boot) return null;
  const health = boot.health;
  const schema = boot.schema;

  return (
    <div className="connect-shell">
      <header className="connect-top">
        <span className="brand-mark"><RecastMark size={24} /></span>
        <span className="brand-name">Recast</span>
        <span className="connect-version">v{boot.version}</span>
        <div className="connect-source-switch"><SourcePicker /></div>
      </header>

      <div className="connect-grid">
        <section className="connect-copy">
          <h1>
            {health.db_exists ? "This database cannot be edited safely yet." : "No OpenCode database found."}
          </h1>
          <p>
            Recast edits the live <code>opencode.db</code> that OpenCode uses. It refuses to guess, and it never creates a
            database for you. Point it at the file OpenCode already made.
          </p>

          <dl className="connect-facts">
            <div>
              <dt>Expected file</dt>
              <dd className="mono">{health.db_path}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{describeStatus(health, schema)}</dd>
            </div>
            <div>
              <dt>Journal mode</dt>
              <dd>{health.journal_mode === "unknown" ? "not readable" : health.journal_mode.toUpperCase()}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{health.db_exists ? formatBytes(health.db_size) : "file missing"}</dd>
            </div>
          </dl>

          {!schema.compatible && (
            <div className="connect-schema">
              <h2>Schema check</h2>
              <p>
                Recast only writes schemas it recognises. This database is missing{" "}
                {schema.missing_tables.length + schema.missing_columns.length} expected part
                {schema.missing_tables.length + schema.missing_columns.length === 1 ? "" : "s"}.
              </p>
              {schema.missing_tables.length > 0 && (
                <p className="mono small">Missing tables: {schema.missing_tables.join(", ")}</p>
              )}
              {schema.missing_columns.length > 0 && (
                <p className="mono small">Missing columns: {schema.missing_columns.join(", ")}</p>
              )}
              <p className="muted">
                Open the original OpenCode database, or update Recast for this OpenCode version. Nothing has been changed.
              </p>
            </div>
          )}

          {schema.extra_columns.length > 0 && (
            <p className="connect-note">
              Newer columns were found and left untouched: <span className="mono">{schema.extra_columns.join(", ")}</span>
            </p>
          )}

          <div className="connect-safety">
            <Icon name="shield" size={17} />
            <p>
              Recast writes inside one SQLite transaction, verifies the rows afterwards, and keeps a full snapshot before
              each write. A failed check rolls the write back.
            </p>
          </div>
        </section>

        <section className="connect-panel">
          <h2>Database path</h2>
          <p className="muted">
            Default on this machine: <span className="mono">{"%USERPROFILE%\\.local\\share\\opencode\\opencode.db"}</span>
          </p>
          <label className="field">
            <span className="field-label">File</span>
            <input
              className="input mono"
              value={path}
              onChange={(event) => setPath(event.target.value)}
              spellCheck={false}
              aria-describedby="connect-path-hint"
            />
            <span className="field-hint" id="connect-path-hint">
              Use the existing file. Recast verifies it is a readable OpenCode database before accepting it.
            </span>
          </label>
          {error && <p className="field-error">{error}</p>}
          <div className="connect-actions">
            <button className="btn btn-primary" onClick={() => void save()} disabled={saving || !path.trim()}>
              {saving ? "Checking…" : "Use this database"}
            </button>
            <button className="btn" onClick={() => void actions.refreshAll()}>
              <Icon name="refresh" size={15} /> Retry
            </button>
          </div>

          {agents.some((agent) => agent.id !== "opencode" && agent.session_count > 0) && (
            <button className="connect-other" onClick={() => navigate({ source: "all", sessionId: null })}>
              <span>
                <strong>Browse your other agents</strong>
                <span className="muted small">Claude Code and Codex history is still available.</span>
              </span>
              <Icon name="arrow-right" size={16} />
            </button>
          )}

          {health.latest_backup && (
            <div className="connect-backup">
              <Icon name="layers" size={16} />
              <div>
                <strong>Latest snapshot</strong>
                <p className="muted small">
                  {formatDateTime(health.latest_backup.created_at)} · {formatBytes(health.latest_backup.size)} ·{" "}
                  {health.latest_backup.integrity === "ok" ? "verified" : "needs attention"}
                </p>
              </div>
            </div>
          )}

          <ol className="connect-steps">
            <li>Open OpenCode once so it creates the database.</li>
            <li>Quit OpenCode if you want to use file swap instead of live patch.</li>
            <li>Return here and press Retry.</li>
          </ol>
        </section>
      </div>
    </div>
  );
}

function describeStatus(
  health: { db_exists: boolean; writable: boolean; integrity: string },
  schema: { compatible: boolean },
): string {
  if (!health.db_exists) return "The file does not exist at this path.";
  if (!health.writable) return "The file is not writable by this user.";
  if (!schema.compatible) return "Readable, but the schema is not supported.";
  if (health.integrity === "failed") return "Readable, but quick_check failed.";
  return "Ready to open.";
}
