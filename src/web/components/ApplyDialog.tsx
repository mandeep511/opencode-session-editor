import { useState } from "react";
import { useActions, useAppState } from "../store";
import { Icon } from "../icons";
import { formatBytes, formatCount, formatDateTime, relativeTime, shortHash, summarizeValue, truncate, fileName } from "../format";
import { errorHint, errorMessage } from "../api";
import type { DiffSummary, Issue } from "../../shared/types";

export function ApplyDialog() {
  const applyState = useAppState((state) => state.apply);
  const validation = useAppState((state) => state.validation);
  const manifest = useAppState((state) => state.manifest);
  const activity = useAppState((state) => state.activity);
  const boot = useAppState((state) => state.boot)!;
  const form = useAppState((state) => state.applyForm);
  const validating = useAppState((state) => state.validating);
  const actions = useActions();
  const [restartConfirm, setRestartConfirm] = useState(false);
  const [undoConfirm, setUndoConfirm] = useState(false);

  if (applyState.phase === "closed") return null;

  const diff = validation?.diff;
  const issues = validation?.issues ?? [];
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const destructive = (diff?.messages_deleted.length ?? 0) > 0;
  const needsConfirmation = destructive || form.mode === "swap";
  const busy = activity?.busy ?? manifest?.busy ?? false;
  const busySince = activity?.busy_since ?? manifest?.busy_since ?? null;
  const otherBusy = activity?.other_busy_in_project ?? manifest?.other_busy_in_project ?? 0;
  const projectLevelChange =
    (diff?.project.length ?? 0) > 0 ||
    (diff?.directories_added.length ?? 0) > 0 ||
    (diff?.directories_removed.length ?? 0) > 0;
  const canApply =
    errors.length === 0 &&
    (warnings.length === 0 || form.allow_warnings) &&
    (!busy || form.allow_busy) &&
    !validating &&
    (!needsConfirmation || form.confirmation.trim() === "APPLY");
  const preview = previewItems(diff);

  return (
    <div className="scrim" role="presentation">
      <div
        className="dialog apply-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="apply-title"
      >
        {applyState.phase === "review" && (
          <>
            <div className="dialog-head review-head">
              <div>
                <h2 id="apply-title">Apply changes</h2>
                <p className="muted">
                  {formatCount(diff?.total ?? 0)} {diff?.total === 1 ? "change" : "changes"} · nothing is written until you apply
                </p>
              </div>
              <button className="icon-btn" onClick={actions.closeApply} aria-label="Close" autoFocus>
                <Icon name="x" />
              </button>
            </div>

            <div className="apply-body apply-review">
              <div className="review-context">
                <span className="context-chip" title={boot.health.db_path}>
                  <Icon name="database" size={13} />
                  {fileName(boot.health.db_path)}
                </span>
                <span className="context-dot" aria-hidden="true" />
                <span>{boot.health.opencode_running ? "OpenCode open" : "OpenCode closed"}</span>
              </div>

              <div className="apply-activity" data-busy={busy || undefined}>
                <div className="apply-activity-head">
                  <span className="pulse" data-tone={busy ? undefined : "idle"} />
                  <strong>{busy ? "This session is working" : "Session is idle"}</strong>
                  <span className="apply-activity-time">
                    {busy && busySince
                      ? `since ${formatDateTime(busySince)}`
                      : activity
                        ? `checked ${relativeTime(activity.checked_at)}`
                        : ""}
                  </span>
                </div>
                {busy ? (
                  <>
                    <p>
                      OpenCode is mid-turn. A write now can be overwritten when the turn saves its next part.
                      Recast holds the write until the session is idle.
                    </p>
                    <div className="apply-activity-row">
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => void actions.refreshActivity()}>
                        Check again
                      </button>
                      <span>Rechecked every 5 seconds while this panel is open.</span>
                    </div>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={form.allow_busy}
                        onChange={(event) => actions.setApplyForm({ allow_busy: event.target.checked })}
                      />
                      <span>Write anyway. I understand the running turn may overwrite this.</span>
                    </label>
                  </>
                ) : (
                  <p>No turn is writing to this session. The change can land as a normal live patch.</p>
                )}
                {otherBusy > 0 && projectLevelChange && (
                  <p className="apply-activity-note">
                    {otherBusy} other session{otherBusy === 1 ? " is" : "s are"} working in this project. Project
                    fields and folders affect every session here.
                  </p>
                )}
                {busy && !boot.health.opencode_running && (
                  <p className="apply-activity-note">
                    OpenCode is not running, so this marker may be stale. Restart OpenCode, or use the override if
                    you are certain no turn is writing.
                  </p>
                )}
              </div>

              {errors.length > 0 && (
                <div className="apply-blockers compact">
                  <Icon name="alert" size={15} />
                  <div>
                    <strong>{errors.length} blocking issue{errors.length === 1 ? "" : "s"}</strong>
                    <p>{truncate(errors[0]!.title, 90)}. Fix these in Checks before writing.</p>
                  </div>
                </div>
              )}

              {validation?.conflict && (
                <div className="apply-conflict-actions">
                  <button className="btn btn-small" onClick={() => void actions.reloadSession(true)}>
                    Reload and keep edits
                  </button>
                  <button
                    className="btn btn-small btn-quiet"
                    onClick={() => {
                      actions.closeApply();
                      void actions.reloadSession(false);
                    }}
                  >
                    Discard edits
                  </button>
                </div>
              )}

              <ul className="change-preview">
                {preview.slice(0, 3).map((item) => (
                  <li key={`${item.label}:${item.detail}`}>
                    <span className="change-label">{item.label}</span>
                    <span className="change-detail">{item.detail}</span>
                  </li>
                ))}
                {preview.length > 3 && (
                  <li className="change-more">+{preview.length - 3} more, in the exact-field list below</li>
                )}
              </ul>

              {warnings.length > 0 && (
                <details className="warning-strip">
                  <summary>
                    <Icon name="alert" size={15} />
                    <span>{warnings.length} warning{warnings.length === 1 ? "" : "s"}</span>
                    <span className="warning-status">{form.allow_warnings ? "acknowledged" : "review"}</span>
                    <Icon name="chevron-down" size={13} />
                  </summary>
                  <div className="warning-body">
                    <ul>
                      {warnings.slice(0, 8).map((issue) => (
                        <li key={issue.id}>
                          <strong>{issue.title}</strong>
                          <span>{issue.detail}</span>
                        </li>
                      ))}
                    </ul>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={form.allow_warnings}
                        onChange={(event) => actions.setApplyForm({ allow_warnings: event.target.checked })}
                      />
                      <span>I reviewed these warnings and want to write anyway.</span>
                    </label>
                  </div>
                </details>
              )}

              <div className="commit-fields">
                <label className="field">
                  <span className="field-label">Commit message</span>
                  <input
                    className="input"
                    value={form.message}
                    placeholder="What changed"
                    onChange={(event) => actions.setApplyForm({ message: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Branch</span>
                  <input
                    className="input mono"
                    value={form.branch}
                    onChange={(event) => actions.setApplyForm({ branch: event.target.value })}
                    spellCheck={false}
                  />
                </label>
              </div>

              {needsConfirmation && (
                <label className="field confirm-field compact">
                  <span className="field-label">
                    Type <span className="mono">APPLY</span> to confirm {destructive ? "deleting messages" : "the file swap"}
                  </span>
                  <input
                    className="input mono"
                    value={form.confirmation}
                    onChange={(event) => actions.setApplyForm({ confirmation: event.target.value })}
                    placeholder="APPLY"
                    spellCheck={false}
                  />
                  <span className="field-hint">
                    {destructive
                      ? "The snapshot and inverse commit are the recovery path."
                      : "The previous file is restored automatically if verification fails."}
                  </span>
                </label>
              )}

              <details className="write-options">
                <summary>
                  Write options
                  <span className="options-summary">
                    {modeLabel(form.mode)} · {snapshotShort(form.backup_policy)} · quick_check{" "}
                    {form.verify_integrity ? "on" : "off"}
                  </span>
                  <Icon name="chevron-down" size={13} />
                </summary>
                <div className="write-options-body">
                  <div className="options-grid">
                    <label className="field">
                      <span className="field-label">Write mode</span>
                      <select
                        className="input"
                        value={form.mode === "swap" ? "swap" : "live"}
                        onChange={(event) => actions.setApplyForm({ mode: event.target.value as "live" | "swap" })}
                      >
                        <option value="live">Live patch — OpenCode can stay open</option>
                        <option value="swap" disabled={boot.health.opencode_running}>
                          Atomic file swap {boot.health.opencode_running ? "(close OpenCode first)" : ""}
                        </option>
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Safety snapshot</span>
                      <select
                        className="input"
                        value={form.backup_policy}
                        onChange={(event) => actions.setApplyForm({ backup_policy: event.target.value as typeof form.backup_policy })}
                      >
                        <option value="every-apply">Full snapshot on every write</option>
                        <option value="daily">One full snapshot per day</option>
                        <option value="destructive">Only before deletes or project changes</option>
                        <option value="never">No full snapshot</option>
                      </select>
                    </label>
                  </div>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={form.verify_integrity}
                      onChange={(event) => actions.setApplyForm({ verify_integrity: event.target.checked })}
                    />
                    <span>Run SQLite quick_check after the write</span>
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={form.touch_session}
                      onChange={(event) => actions.setApplyForm({ touch_session: event.target.checked })}
                    />
                    <span>Update the session's “updated at” timestamp</span>
                  </label>
                </div>
              </details>

              {(diff?.total ?? 0) > 1 && (
                <details className="apply-diff">
                  <summary>Review exact fields ({formatCount(diff?.total ?? 0)})</summary>
                  <div className="apply-diff-body">
                    {diff?.session.map((field) => (
                      <div key={field.path} className="mini-diff">
                        <span>{field.label}</span>
                        <code>{summarizeValue(field.before, 70)} → {summarizeValue(field.after, 70)}</code>
                      </div>
                    ))}
                    {diff?.project.map((field) => (
                      <div key={field.path} className="mini-diff">
                        <span>Project · {field.label}</span>
                        <code>{summarizeValue(field.before, 70)} → {summarizeValue(field.after, 70)}</code>
                      </div>
                    ))}
                    {diff?.messages_updated.map((message) => (
                      <div key={message.id} className="mini-diff">
                        <span>{message.label}</span>
                        <code>{message.fields.join(", ")}</code>
                      </div>
                    ))}
                    {diff?.messages_inserted.map((message) => (
                      <div key={message.id} className="mini-diff">
                        <span>{message.label}</span>
                        <code>new message</code>
                      </div>
                    ))}
                    {diff?.messages_deleted.map((message) => (
                      <div key={message.id} className="mini-diff">
                        <span>{message.label}</span>
                        <code>delete</code>
                      </div>
                    ))}
                    {diff?.instructions.map((field) => (
                      <div key={field.path} className="mini-diff">
                        <span>Memory · {field.label}</span>
                        <code>{summarizeValue(field.before, 60)} → {summarizeValue(field.after, 60)}</code>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>

            <div className="dialog-actions">
              <span className="dialog-note">The previous state is kept in Snapshots and in the commit's inverse.</span>
              <button className="btn" onClick={actions.closeApply}>Cancel</button>
              <button className="btn btn-primary" onClick={() => void actions.apply()} disabled={!canApply}>
                {busy && !form.allow_busy
                  ? "Waiting for session"
                  : validating
                    ? "Checking changes"
                    : busy
                      ? `Apply anyway · ${formatCount(diff?.total ?? 0)}`
                      : `Apply ${formatCount(diff?.total ?? 0)} ${diff?.total === 1 ? "change" : "changes"}`}
              </button>
            </div>
          </>
        )}

        {applyState.phase === "running" && (
          <div className="apply-progress">
            <div className="dialog-head">
              <div>
                <h2 id="apply-title">Writing to the database</h2>
                <p className="muted">Do not close this window or quit OpenCode until it finishes.</p>
              </div>
            </div>
            <div className="progress-track" aria-hidden="true">
              <span style={{ width: `${Math.max(4, applyState.job?.progress ?? 3)}%` }} />
            </div>
            <ol className="stage-list">
              {(applyState.job?.stages ?? []).length === 0 ? (
                <li data-current>
                  <span className="stage-dot" />
                  <span>starting</span>
                </li>
              ) : (
                applyState.job!.stages.map((stage, index, all) => (
                  <li key={`${stage.name}-${stage.at}`} data-current={index === all.length - 1 || undefined}>
                    <span className="stage-dot" />
                    <span>{stage.name}</span>
                    <span className="stage-time">
                      {new Date(stage.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                  </li>
                ))
              )}
            </ol>
            <p className="apply-progress-note">
              A failed verification rolls the whole transaction back. Recast never leaves a half-applied session.
            </p>
          </div>
        )}

        {applyState.phase === "done" && (
          <SuccessView
            onClose={actions.closeApply}
            restartConfirm={restartConfirm}
            setRestartConfirm={setRestartConfirm}
            undoConfirm={undoConfirm}
            setUndoConfirm={setUndoConfirm}
          />
        )}

        {applyState.phase === "error" && (
          <ErrorView
            onBack={() => {
              if (applyState.phase === "error") {
                actions.closeApply();
                window.setTimeout(() => actions.openApply(), 20);
              }
            }}
            onReload={() => void actions.reloadSession(true)}
          />
        )}
      </div>
    </div>
  );
}

function SuccessView({
  onClose,
  restartConfirm,
  setRestartConfirm,
  undoConfirm,
  setUndoConfirm,
}: {
  onClose: () => void;
  restartConfirm: boolean;
  setRestartConfirm: (value: boolean) => void;
  undoConfirm: boolean;
  setUndoConfirm: (value: boolean) => void;
}) {
  const applyState = useAppState((state) => state.apply);
  const actions = useActions();
  if (applyState.phase !== "done") return null;
  const result = applyState.result;
  const quickOk = result.verification.quick_check === "ok";
  const parent = result.commit.parent_id;

  return (
    <div className="apply-success">
      <div className="success-mark"><Icon name="check" size={22} /></div>
      <h2 id="apply-title">Changes applied</h2>
      <p className="muted">
        Commit <span className="mono">{shortHash(result.commit.id)}</span> · {formatCount(result.verification.rows_written)}{" "}
        {result.verification.rows_written === 1 ? "row" : "rows"} ·{" "}
        {quickOk ? "integrity verified" : result.verification.quick_check === "skipped" ? "integrity check skipped" : "integrity check failed"} ·{" "}
        {result.mode === "swap" ? "file swap" : "live patch"}
      </p>

      <dl className="apply-facts compact">
        <div>
          <dt>Commit</dt>
          <dd className="mono">{result.commit.id}</dd>
        </div>
        <div>
          <dt>Took</dt>
          <dd>{(result.duration_ms / 1000).toFixed(1)}s</dd>
        </div>
        <div>
          <dt>Snapshot</dt>
          <dd className="mono" title={result.backup?.path}>
            {result.backup ? fileName(result.backup.path) : "policy skipped a full snapshot"}
            {result.backup && (
              <button
                className="link-btn snapshot-copy"
                onClick={() => { void navigator.clipboard.writeText(result.backup!.path); actions.notify("ok", "Snapshot path copied"); }}
              >
                Copy path
              </button>
            )}
          </dd>
        </div>
      </dl>

      {(result.opencode_running || result.restart_suggested) && (
        <div className="restart-card">
          <Icon name="refresh" size={17} />
          <div>
            <strong>Reload OpenCode to see the edits</strong>
            <p>Its in-memory session list may still show the old rows. The database is already correct.</p>
            {restartConfirm ? (
              <div className="banner-actions">
                <button className="btn btn-small btn-danger" onClick={() => { setRestartConfirm(false); void actions.restartOpenCode(); }}>
                  Restart now
                </button>
                <button className="btn btn-small btn-quiet" onClick={() => setRestartConfirm(false)}>Cancel</button>
                <span className="muted small">This closes the current OpenCode window.</span>
              </div>
            ) : (
              <button className="btn btn-small" onClick={() => setRestartConfirm(true)}>
                Restart OpenCode for me
              </button>
            )}
          </div>
        </div>
      )}

      {parent && (
        undoConfirm ? (
          <div className="undo-confirm">
            <span>Undo this write by restoring the previous commit? A snapshot is taken first.</span>
            <div className="banner-actions">
              <button className="btn btn-small btn-primary" onClick={() => { setUndoConfirm(false); void actions.restoreCommit(parent); }}>Undo write</button>
              <button className="btn btn-small btn-quiet" onClick={() => setUndoConfirm(false)}>Keep it</button>
            </div>
          </div>
        ) : (
          <button className="link-btn" onClick={() => setUndoConfirm(true)}>Undo this write</button>
        )
      )}

      <div className="dialog-actions">
        <button className="btn btn-quiet" onClick={() => { onClose(); actions.openInspector("history"); }}>View history</button>
        <button className="btn btn-primary" onClick={onClose} autoFocus>Done</button>
      </div>
    </div>
  );
}

function ErrorView({ onBack, onReload }: { onBack: () => void; onReload: () => void }) {
  const applyState = useAppState((state) => state.apply);
  if (applyState.phase !== "error") return null;
  const error = applyState.error;
  const code = "code" in error ? String(error.code) : "INTERNAL";
  const details = "details" in error ? error.details : undefined;
  const issues = (details as { issues?: Issue[] } | undefined)?.issues ?? [];
  const conflict = code === "CONFLICT" || code === "RESTORE_CONFLICT";
  const warningGate = code === "WARNINGS_UNREVIEWED";
  const busyGate = code === "SESSION_BUSY";

  return (
    <div className="apply-error">
      <div className="error-mark"><Icon name="alert" size={22} /></div>
      <h2 id="apply-title">
        {busyGate
          ? "The session started a turn"
          : conflict
            ? "The session changed on disk"
            : warningGate
              ? "Review the warnings first"
              : "The write did not complete"}
      </h2>
      <p>{errorMessage(error)}</p>
      {errorHint(error) && <p className="muted">{errorHint(error)}</p>}
      {issues.length > 0 && (
        <ul className="error-issues">
          {issues.slice(0, 8).map((issue) => <li key={issue.id}><strong>{issue.title}</strong> — {issue.detail}</li>)}
        </ul>
      )}
      <div className="dialog-actions">
        <button className="btn btn-quiet" onClick={onReload}>Reload session</button>
        <button className="btn btn-primary" onClick={onBack}>Back to review</button>
      </div>
    </div>
  );
}


function snapshotShort(policy: string): string {
  switch (policy) {
    case "every-apply": return "snapshot on apply";
    case "daily": return "daily snapshot";
    case "destructive": return "snapshot before deletes";
    case "never": return "no full snapshot";
    default: return policy;
  }
}

function modeLabel(mode: string): string {
  return mode === "swap" ? "File swap" : "Live patch";
}

function previewItems(diff: DiffSummary | undefined): { id: string; label: string; detail: string }[] {
  if (!diff) return [];
  const items: { id: string; label: string; detail: string }[] = [];
  for (const field of diff.session) {
    items.push({ id: field.path, label: field.label, detail: `${summarizeValue(field.before, 54)} → ${summarizeValue(field.after, 54)}` });
  }
  for (const field of diff.project) {
    items.push({ id: field.path, label: `Project · ${field.label}`, detail: `${summarizeValue(field.before, 44)} → ${summarizeValue(field.after, 44)}` });
  }
  for (const directory of diff.directories_added) {
    items.push({ id: `add:${directory}`, label: "Add project folder", detail: directory });
  }
  for (const directory of diff.directories_removed) {
    items.push({ id: `remove:${directory}`, label: "Remove project folder", detail: directory });
  }
  for (const field of diff.instructions) {
    items.push({ id: field.path, label: `Memory · ${field.label}`, detail: `${summarizeValue(field.before, 40)} → ${summarizeValue(field.after, 40)}` });
  }
  for (const message of diff.messages_updated) {
    items.push({ id: message.id, label: message.label, detail: message.preview ? `${message.fields.join(", ")} · ${truncate(message.preview, 64)}` : message.fields.join(", ") });
  }
  for (const message of diff.messages_inserted) {
    items.push({ id: message.client_key ?? message.id, label: "New message", detail: message.preview ? truncate(message.preview, 80) : message.label });
  }
  for (const message of diff.messages_deleted) {
    items.push({ id: message.id, label: "Delete message", detail: message.label });
  }
  return items;
}

export function formatBackup(backup: { created_at: number; size: number }): string {
  return `${formatDateTime(backup.created_at)} · ${formatBytes(backup.size)}`;
}
