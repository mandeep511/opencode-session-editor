import { useState } from "react";
import { useActions, useAppState } from "../store";
import { Icon } from "../icons";

export function SettingsDrawer() {
  const boot = useAppState((state) => state.boot);
  const theme = useAppState((state) => state.theme);
  const actions = useActions();
  const config = boot!.config;
  const [form, setForm] = useState({
    db_path: config.db_path,
    author: config.author,
    default_branch: config.default_branch,
    backup_policy: config.backup_policy,
    backup_retention: config.backup_retention,
    swap_allowed: config.swap_allowed,
    require_integrity_check: config.require_integrity_check,
  });
  const [saving, setSaving] = useState(false);
  const [restartConfirm, setRestartConfirm] = useState(false);

  return (
    <div className="scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.setSettingsOpen(false); }}>
      <section className="drawer settings-drawer" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="drawer-head">
          <div>
            <h2 id="settings-title">Settings</h2>
            <p className="muted">Local only. Nothing leaves this machine.</p>
          </div>
          <button className="icon-btn" onClick={() => actions.setSettingsOpen(false)} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>

        <div className="drawer-body">
          <section className="field-group">
            <h3>Database</h3>
            <label className="field">
              <span className="field-label">OpenCode database path</span>
              <input
                className="input mono"
                value={form.db_path}
                onChange={(event) => setForm({ ...form, db_path: event.target.value })}
                spellCheck={false}
              />
              <span className="field-hint">
                Point this at the real <span className="mono">opencode.db</span>. Recast verifies it before accepting the change.
              </span>
            </label>
            <div className="readonly-row">
              <div>
                <span className="field-label">Workspace</span>
                <code className="mono">{boot!.data_dir}</code>
              </div>
              <div>
                <span className="field-label">Mode</span>
                <span>{boot!.health.writable ? "writable" : "read-only"}</span>
              </div>
              <div>
                <span className="field-label">OpenCode</span>
                <span>{boot!.health.opencode_running ? "running" : "closed"}</span>
              </div>
            </div>
          </section>

          <section className="field-group">
            <h3>History and safety</h3>
            <label className="field">
              <span className="field-label">Commit author</span>
              <input
                className="input"
                value={form.author}
                onChange={(event) => setForm({ ...form, author: event.target.value })}
              />
              <span className="field-hint">Shown on commits in the History panel.</span>
            </label>
            <label className="field">
              <span className="field-label">Default branch</span>
              <input
                className="input mono"
                value={form.default_branch}
                onChange={(event) => setForm({ ...form, default_branch: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Snapshot policy</span>
              <select
                className="input"
                value={form.backup_policy}
                onChange={(event) => setForm({ ...form, backup_policy: event.target.value as typeof form.backup_policy })}
              >
                <option value="every-apply">Full snapshot on every write</option>
                <option value="daily">One full snapshot per day</option>
                <option value="destructive">Only before deletes or project changes</option>
                <option value="never">No full snapshot (inverse commit only)</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Keep this many snapshots</span>
              <input
                className="input mono"
                type="number"
                min={1}
                max={100}
                value={form.backup_retention}
                onChange={(event) => setForm({ ...form, backup_retention: Number(event.target.value) })}
              />
              <span className="field-hint">Referenced snapshots are never pruned, and the latest is always kept.</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={form.require_integrity_check}
                onChange={(event) => setForm({ ...form, require_integrity_check: event.target.checked })}
              />
              <span>Run SQLite quick_check after every live write</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={form.swap_allowed}
                onChange={(event) => setForm({ ...form, swap_allowed: event.target.checked })}
              />
              <span>Allow atomic file swap when OpenCode is closed</span>
            </label>
          </section>

          <section className="field-group">
            <h3>Appearance</h3>
            <label className="field">
              <span className="field-label">Theme</span>
              <select className="input" value={theme} onChange={(event) => actions.setTheme(event.target.value as "light" | "dark")}>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </section>

          <section className="field-group">
            <h3>OpenCode</h3>
            <p className="field-hint">
              Recast patches the live database while OpenCode runs. The running process may keep old rows in memory, so a
              reload is often needed to see edits.
            </p>
            {restartConfirm ? (
              <div className="danger-box">
                <p>
                  Restarting closes this OpenCode window and all child sessions. This conversation will disconnect. The
                  database is already written; the restart only refreshes the UI.
                </p>
                <div className="banner-actions">
                  <button className="btn btn-small btn-danger" onClick={() => { setRestartConfirm(false); void actions.restartOpenCode(); }}>
                    Restart OpenCode
                  </button>
                  <button className="btn btn-small btn-quiet" onClick={() => setRestartConfirm(false)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="btn btn-danger" onClick={() => setRestartConfirm(true)}>
                <Icon name="refresh" size={15} /> Restart OpenCode
              </button>
            )}
          </section>
        </div>

        <footer className="drawer-foot">
          <span className="muted small">Settings are stored in {boot!.data_dir}\\config.json</span>
          <button className="btn btn-quiet" onClick={() => actions.setSettingsOpen(false)}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={saving || !form.db_path.trim()}
            onClick={() => {
              void (async () => {
                setSaving(true);
                const ok = await actions.saveConfig(form);
                setSaving(false);
                if (ok) actions.setSettingsOpen(false);
              })();
            }}
          >
            {saving ? "Saving…" : "Save settings"}
          </button>
        </footer>
      </section>
    </div>
  );
}
