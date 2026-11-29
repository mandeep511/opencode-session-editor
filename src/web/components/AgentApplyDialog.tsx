import type { AgentSessionDetail } from "../../shared/agents";
import { Icon } from "../icons";
import { formatBytes, formatDateTime, truncate } from "../format";
import {
  changeCount,
  isPartEdited,
  libraryActions,
  useLibrary,
} from "../library";
import { SourceMark } from "./SourceMark";

export function AgentApplyDialog({ active, onClose }: { active: AgentSessionDetail; onClose: () => void }) {
  const changes = useLibrary(changeCount);
  const edits = useLibrary((state) => state.edits);
  const titleDraft = useLibrary((state) => state.titleDraft);
  const applying = useLibrary((state) => state.applying);
  const error = useLibrary((state) => state.applyError);
  const saved = useLibrary((state) => state.lastSaved);
  const allowRunning = useLibrary((state) => state.allowRunning);

  if (saved) {
    return (
      <div className="scrim" role="presentation">
        <section className="dialog agent-apply-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-saved-title">
          <header className="dialog-head">
            <div>
              <p className="dialog-eyebrow"><Icon name="check" size={13} /> Verified write</p>
              <h2 id="agent-saved-title">Saved to {active.agent === "claude" ? "Claude Code" : "Codex"}</h2>
              <p className="muted">
                {saved.written} change{saved.written === 1 ? "" : "s"} written in {saved.duration_ms} ms. Every affected
                row and file was read back after the write.
              </p>
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>
              <Icon name="x" />
            </button>
          </header>

          <div className="agent-apply-body">
            <div className="agent-save-summary">
              <div>
                <span className="field-label">Snapshot</span>
                <p className="mono agent-save-path">{saved.backup.path}</p>
              </div>
              <div>
                <span className="field-label">Size</span>
                <p>{formatBytes(saved.backup.size)}</p>
              </div>
              <div>
                <span className="field-label">When</span>
                <p>{formatDateTime(saved.backup.created_at)}</p>
              </div>
            </div>

            {saved.note && <p className="agent-save-note">{saved.note}</p>}

            <div className="agent-save-actions">
              <button
                className="btn btn-small btn-quiet"
                onClick={() => { void navigator.clipboard.writeText(saved.backup.path); }}
              >
                <Icon name="copy" size={14} /> Copy snapshot path
              </button>
              <button className="btn btn-small btn-primary" onClick={onClose}>Done</button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const messageChanges: { key: string; label: string; before: string; after: string }[] = [];
  for (const message of active.messages) {
    for (const part of message.parts) {
      if (part.type !== "text") continue;
      if (!isPartEdited(message.id, part.id, part.text ?? "")) continue;
      messageChanges.push({
        key: `${message.id}:${part.id}`,
        label: message.label,
        before: part.text ?? "",
        after: edits[`${message.id}\u0000${part.id}`] ?? "",
      });
    }
  }
  const titleChanged = titleDraft !== undefined && titleDraft !== active.title;
  const running = active.running;
  const requiresOverride = active.agent === "claude" ? Boolean(active.meta.live) : running;
  const needsOverride = requiresOverride && !allowRunning;

  return (
    <div className="scrim" role="presentation">
      <section className="dialog agent-apply-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-apply-title">
        <header className="dialog-head">
          <div>
            <p className="dialog-eyebrow"><SourceMark source={active.agent} size={16} /> {active.agent === "claude" ? "Claude Code" : "Codex"}</p>
            <h2 id="agent-apply-title">Review changes</h2>
            <p className="muted">
              {changes} change{changes === 1 ? "" : "s"} staged. Nothing is written until you save.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>
            <Icon name="x" />
          </button>
        </header>

        <div className="agent-apply-body">
          <div className="review-context">
            <span className="context-chip">
              <SourceMark source={active.agent} size={16} />
              {active.agent === "claude" ? "JSONL transcript" : "SQLite history index"}
            </span>
            <span className="context-dot" aria-hidden="true" />
            <span className="mono agent-context-path" title={active.path}>{truncate(active.path, 52)}</span>
          </div>

          {active.warnings.filter((warning) => warning.tone !== "info").map((warning) => (
            <div className="agent-apply-warning" data-tone={warning.tone} key={warning.title}>
              <Icon name={warning.tone === "danger" ? "alert" : "info"} size={15} />
              <div>
                <strong>{warning.title}</strong>
                <p>{warning.detail}</p>
              </div>
            </div>
          ))}

          <div className="agent-diff">
            {titleChanged && (
              <div className="agent-diff-row">
                <span className="agent-diff-label">Title</span>
                <div className="agent-diff-values">
                  <p className="agent-diff-before">{active.title || "Untitled"}</p>
                  <p className="agent-diff-after">{titleDraft || "Untitled"}</p>
                </div>
              </div>
            )}
            {messageChanges.map((change) => (
              <div className="agent-diff-row" key={change.key}>
                <div className="agent-diff-line">
                  <span className="agent-diff-label">{change.label}</span>
                  <span className="agent-diff-preview">{truncate(change.after, 100)}</span>
                </div>
                <div className="agent-diff-values">
                  <p className="agent-diff-before">{change.before || "(empty)"}</p>
                  <p className="agent-diff-after">{change.after || "(empty)"}</p>
                </div>
              </div>
            ))}
          </div>

          {active.agent === "codex" && messageChanges.length > 0 && (
            <div className="agent-apply-note">
              <Icon name="info" size={15} />
              <p>
                Codex reads the model's context from its rollout archive. This edit changes the history Codex shows
                and searches on this device; it does not rewrite the model's next turn.
              </p>
            </div>
          )}

          <div className="agent-safety">
            <Icon name="shield" size={16} />
            <div>
              <strong>A snapshot is taken before the write.</strong>
              <p>
                {active.agent === "claude"
                  ? "The transcript is copied, then replaced atomically and parsed line by line. The Claude Desktop title record is updated with it when present."
                  : "Both Codex databases are copied with SQLite's backup API, then updated in one transaction and checked with quick_check."}
              </p>
            </div>
          </div>

          {requiresOverride && (
            <div className="agent-apply-running">
              <div className="apply-activity-head">
                <span className="pulse" />
                <strong>{active.agent === "claude" ? "Claude has this session open" : "Codex is running"}</strong>
              </div>
              <p>
                The agent may be holding this session in memory. Recast holds the write unless you confirm.
              </p>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={allowRunning}
                  onChange={(event) => libraryActions.setAllowRunning(event.target.checked)}
                />
                <span>Write anyway. I understand the running agent may overwrite or cache over this edit.</span>
              </label>
            </div>
          )}

          {error && (
            <div className="agent-apply-error">
              <Icon name="alert" size={15} />
              <p>{error}</p>
            </div>
          )}
        </div>

        <footer className="agent-apply-foot">
          <span className="muted small">
            {changes} change{changes === 1 ? "" : "s"} · backup, verify, then commit
          </span>
          <button className="btn btn-small btn-quiet" onClick={onClose} disabled={applying}>Cancel</button>
          <button
            className="btn btn-small btn-primary"
            disabled={applying || needsOverride || changes === 0}
            onClick={() => { void libraryActions.apply(); }}
          >
            {applying ? "Saving…" : needsOverride ? "Confirm the running agent" : "Save changes"}
          </button>
        </footer>
      </section>
    </div>
  );
}
