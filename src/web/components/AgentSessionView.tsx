import { useState } from "react";
import type { AgentMessage, AgentPart, AgentSessionDetail } from "../../shared/agents";
import { Icon } from "../icons";
import { formatCount, formatDateTime, formatTime, relativeTime, truncate } from "../format";
import { changeCount, effectivePartText, isPartEdited, libraryActions, useLibrary } from "../library";
import { back, navigate, useNavigation } from "../nav";
import { useIsWide } from "../media";
import { AgentApplyDialog } from "./AgentApplyDialog";
import { SourceMark } from "./SourceMark";
import { Menu } from "./Menu";

export function AgentSessionView({ mobile = false }: { mobile?: boolean }) {
  const active = useLibrary((state) => state.active);
  const loading = useLibrary((state) => state.detailLoading);
  const error = useLibrary((state) => state.detailError);
  const changes = useLibrary(changeCount);
  const titleValue = useLibrary((state) => state.titleDraft);
  const detailsOpen = useLibrary((state) => state.detailsOpen);
  const earlierLoading = useLibrary((state) => state.earlierLoading);
  const wide = useIsWide();
  const navIndex = useNavigation((state) => state.index);
  const [editing, setEditing] = useState<{ messageId: string; partId: string } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  if (loading && !active) return <SessionSkeleton mobile={mobile} />;

  if (error) {
    return (
      <div className="agent-session agent-session-error">
        <Icon name="alert" size={24} />
        <h2>This session could not be opened.</h2>
        <p>{error}</p>
        <button className="btn" onClick={() => void libraryActions.refresh()}>Rescan</button>
      </div>
    );
  }

  if (!active) return null;

  const title = active.title.length > 0 ? active.title : "Untitled session";
  const shownTitle = titleValue === undefined ? title : titleValue || "Untitled session";
  const dirtyTitle = titleValue !== undefined && titleValue !== active.title;

  const beginTitle = () => {
    setTitleDraft(titleValue === undefined ? active.title : titleValue ?? "");
    setEditingTitle(true);
  };

  const saveTitle = () => {
    const next = titleDraft.trim();
    if (!next) {
      setEditingTitle(false);
      return;
    }
    libraryActions.stageTitle(next);
    setEditingTitle(false);
  };

  const backToList = () => {
    if (navIndex > 0) back();
    else navigate({ source: active.agent, sessionId: null });
  };

  return (
    <div className={mobile ? "agent-session mobile-agent-session" : "agent-session"} data-agent={active.agent}>
      {mobile ? (
        <header className="mobile-bar agent-mobile-bar">
          <div className="mobile-bar-row">
            <button className="mobile-back" onClick={backToList} aria-label="Back to sessions">
              <Icon name="chevron-left" size={20} />
            </button>
            {editingTitle ? (
              <input
                className="mobile-title-input"
                value={titleDraft}
                autoFocus
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={saveTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveTitle();
                  if (event.key === "Escape") setEditingTitle(false);
                }}
                aria-label="Session title"
              />
            ) : (
              <button className="mobile-title" onClick={beginTitle}>
                <span>{shownTitle}</span>
                {dirtyTitle && <span className="stage-dot" aria-label="Title changed" />}
              </button>
            )}
            <button
              className="icon-btn"
              onClick={() => void libraryActions.select(active.key)}
              aria-label="Reload session"
              disabled={changes > 0}
              title={changes > 0 ? "Save or discard your changes first" : "Reload from disk"}
            >
              <Icon name="refresh" size={17} />
            </button>
            <Menu className="mobile-menu" label="Session actions" iconSize={18}>
              {(close) => (
                <>
                  <button role="menuitem" onClick={() => { close(); libraryActions.setBackupsOpen(true); }}>
                    <Icon name="layers" size={14} /> Agent snapshots
                  </button>
                  <button role="menuitem" onClick={() => { close(); void navigator.clipboard.writeText(active.path); }}>
                    <Icon name="copy" size={14} /> Copy storage path
                  </button>
                  <button role="menuitem" disabled={changes > 0} onClick={() => { close(); void libraryActions.select(active.key); }}>
                    <Icon name="refresh" size={14} /> Reload from disk
                  </button>
                </>
              )}
            </Menu>
          </div>
          <div className="mobile-bar-meta">
            <span className="agent-mobile-source">
              <SourceMark source={active.agent} size={12} />
              {active.agent === "claude" ? "Claude Code" : "Codex"}
            </span>
            <span aria-hidden="true">·</span>
            <span>{active.project}</span>
            <span aria-hidden="true">·</span>
            <span>{formatCount(active.window.total)} entries</span>
            {active.running && <span className="live-state"><span className="pulse" />{active.agent === "claude" ? "Claude" : "Codex"} running</span>}
          </div>
        </header>
      ) : (
        <header className="doc-head agent-doc-head">
          <div className="doc-head-inner">
            <div className="doc-topline">
              <div className="doc-crumbs">
                <SourceMark source={active.agent} size={15} />
                <span>{active.agent === "claude" ? "Claude Code" : "Codex"}</span>
                <Icon name="chevron-right" size={11} />
                <span className="agent-crumb-project">{active.project}</span>
                {active.archived && <span className="chip chip-quiet">archived</span>}
              </div>
              <div className="doc-actions">
                <button
                  className="icon-btn"
                  onClick={() => void libraryActions.select(active.key)}
                  title={changes > 0 ? "Save or discard your changes first" : "Reload from disk"}
                  aria-label="Reload session"
                  disabled={changes > 0}
                >
                  <Icon name="refresh" size={15} />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => libraryActions.setDetailsOpen(!detailsOpen)}
                  title="Session details"
                  aria-label="Toggle session details"
                >
                  <Icon name="info" size={15} />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => libraryActions.setBackupsOpen(true)}
                  title="Agent snapshots"
                  aria-label="Agent snapshots"
                >
                  <Icon name="layers" size={15} />
                </button>
              </div>
            </div>

            <div className="doc-title-row">
              {editingTitle ? (
                <div className="title-editor">
                  <input
                    className="title-input"
                    value={titleDraft}
                    autoFocus
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onBlur={saveTitle}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveTitle();
                      if (event.key === "Escape") setEditingTitle(false);
                    }}
                    aria-label="Session title"
                  />
                </div>
              ) : (
                <h1 className="doc-title" onDoubleClick={beginTitle}>
                  <span className={shownTitle === "Untitled session" ? "untitled" : undefined}>{shownTitle}</span>
                  {dirtyTitle && <span className="chip chip-stage">edited</span>}
                  <button className="icon-btn title-edit" onClick={beginTitle} aria-label="Edit title">
                    <Icon name="pencil" size={14} />
                  </button>
                </h1>
              )}
            </div>

            <div className="doc-meta">
              <span className="agent-source-label"><SourceMark source={active.agent} size={13} />{active.source_kind === "desktop" ? "Desktop" : active.source_kind === "ide" ? "IDE" : "CLI"}</span>
              <span aria-hidden="true">·</span>
              <span>{formatCount(active.window.total)} entries</span>
              <span aria-hidden="true">·</span>
              <span>{active.model ?? "no model field"}</span>
              <span aria-hidden="true">·</span>
              <span title={formatDateTime(active.updated_at)}>{relativeTime(active.updated_at)}</span>
              {active.running && (
                <span className="live-state" title="The agent is running on this machine">
                  <span className="pulse" />
                  running
                </span>
              )}
            </div>
          </div>
        </header>
      )}

      <div className="transcript agent-transcript">
        <div className="transcript-inner">
          {active.warnings.length > 0 && !(wide && detailsOpen) && (
            <div className="agent-warning-strip">
              {active.warnings.slice(0, 2).map((warning) => (
                <div className="agent-warning" data-tone={warning.tone} key={warning.title}>
                  <Icon name={warning.tone === "danger" ? "alert" : warning.tone === "warn" ? "info" : "shield"} size={15} />
                  <div>
                    <strong>{warning.title}</strong>
                    <p>{warning.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {active.messages.length === 0 && (
            <div className="agent-empty-transcript">
              <Icon name="message" size={22} />
              <h2>No messages in this thread.</h2>
              <p>The metadata and title are still editable. Tool-only or compacted threads can look empty here.</p>
            </div>
          )}

          {active.window.offset > 0 && (
            <div className="agent-earlier">
              <button className="btn btn-small btn-quiet" onClick={() => void libraryActions.loadEarlier()} disabled={earlierLoading}>
                <Icon name="chevron-down" size={13} className="agent-earlier-icon" />
                {earlierLoading ? "Loading…" : `Load ${active.window.offset < active.window.limit ? active.window.offset : active.window.limit} earlier messages`}
              </button>
              <span className="muted small">
                Showing {formatCount(active.messages.length)} of {formatCount(active.window.total)} entries
              </span>
            </div>
          )}

          {active.messages.map((message, index) => (
            <AgentMessageCard
              key={message.id}
              message={message}
              index={index}
              editing={editing}
              onEdit={(partId) => setEditing({ messageId: message.id, partId })}
              onDone={() => setEditing(null)}
            />
          ))}
        </div>
      </div>

      {changes > 0 && (
        <div className="agent-stage-bar" role="region" aria-label="Staged changes">
          <span className="agent-stage-count">
            <span className="stage-dot" aria-hidden="true" />
            {changes} change{changes === 1 ? "" : "s"} staged
          </span>
          <span className="muted small">Nothing is written yet.</span>
          <div className="agent-stage-actions">
            <button className="btn btn-small btn-quiet" onClick={() => libraryActions.discard()}>Discard</button>
            <button className="btn btn-small btn-primary" onClick={() => setReviewOpen(true)}>
              Review and save
            </button>
          </div>
        </div>
      )}

      {reviewOpen && (
        <AgentApplyDialog
          active={active}
          onClose={() => { setReviewOpen(false); libraryActions.clearSaved(); }}
        />
      )}
    </div>
  );
}

function AgentMessageCard({
  message,
  index,
  editing,
  onEdit,
  onDone,
}: {
  message: AgentMessage;
  index: number;
  editing: { messageId: string; partId: string } | null;
  onEdit: (partId: string) => void;
  onDone: () => void;
}) {
  const roleLabel = message.label || message.role;
  return (
    <article className="message agent-message" data-kind={message.role} data-message-id={message.id}>
      <div className="message-gutter">
        <span className="seq">{index + 1}</span>
        <span className="spine" aria-hidden="true" />
      </div>
      <div className="message-main">
        <header className="message-head">
          <span className="role">{roleLabel}</span>
          {message.created_at && (
            <time className="message-time" title={formatDateTime(message.created_at)}>{formatTime(message.created_at)}</time>
          )}
          {message.meta?.phase === "commentary" && <span className="chip chip-quiet">commentary</span>}
          {message.role === "tool" && <span className="chip chip-quiet">tool call</span>}
        </header>

        <div className="parts">
          {message.parts.map((part) => (
            <AgentPartView
              key={part.id}
              message={message}
              part={part}
              editing={editing?.messageId === message.id && editing?.partId === part.id}
              onEdit={() => onEdit(part.id)}
              onDone={onDone}
            />
          ))}
        </div>
      </div>
    </article>
  );
}

function AgentPartView({
  message,
  part,
  editing,
  onEdit,
  onDone,
}: {
  message: AgentMessage;
  part: AgentPart;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
}) {
  if (part.type === "text") {
    const original = part.text ?? "";
    const value = effectivePartText(message, part);
    const edited = isPartEdited(message.id, part.id, original);
    if (editing) {
      return (
        <TextPartEditor
          value={value}
          label={`${message.label} message`}
          onSave={(next) => { libraryActions.stageText(message.id, part.id, next); onDone(); }}
          onCancel={onDone}
        />
      );
    }
    return (
      <div className="part part-text agent-text-part" onDoubleClick={part.editable ? onEdit : undefined}>
        <div className="prose">{value || <span className="muted">(empty text)</span>}</div>
        {(part.editable || edited) && (
          <div className="part-tools">
            {edited && (
              <button className="icon-btn" onClick={() => libraryActions.stageText(message.id, part.id, original)} title="Revert this text" aria-label="Revert this text">
                <Icon name="undo" size={13} />
              </button>
            )}
            {part.editable && (
              <button className="icon-btn" onClick={onEdit} title="Edit text" aria-label="Edit text">
                <Icon name="pencil" size={13} />
              </button>
            )}
          </div>
        )}
        {edited && <span className="chip chip-stage agent-inline-chip">edited</span>}
      </div>
    );
  }

  if (part.type === "thinking") {
    return (
      <details className="part part-reasoning">
        <summary className="reasoning-head">
          <span className="reasoning-label"><Icon name="spark" size={14} /> Reasoning</span>
          <span className="reasoning-meta">{part.meta ?? "read-only"}</span>
          <Icon name="chevron-right" size={13} className="reasoning-chevron" />
        </summary>
        <div className="reasoning-body">{part.text || "No reasoning text."}</div>
      </details>
    );
  }

  if (part.type === "tool" || part.type === "tool-result") {
    const name = part.type === "tool-result" ? "result" : part.name ?? "tool";
    const looksLikeCode = typeof part.input === "object" || /^(shell|exec|bash|terminal)$/i.test(name);
    return (
      <details className="tool" data-status={part.state}>
        <summary className="tool-head">
          <span className="tool-icon"><Icon name={part.type === "tool-result" ? "arrow-right" : "wrench"} size={14} /></span>
          <span className="tool-name">{name}</span>
          {part.meta && <span className="tool-duration">{part.meta}</span>}
          <span className="tool-input-preview">{part.input ? truncate(JSON.stringify(part.input), 72) : truncate(part.text ?? "", 72)}</span>
          <Icon name="chevron-right" size={13} className="tool-chevron" />
        </summary>
        <div className="tool-body">
          {part.input !== undefined && (
            <div className="tool-section">
              <span className="tool-section-label">Input</span>
              <pre className={looksLikeCode ? "tool-pre mono" : "tool-pre"}>{JSON.stringify(part.input, null, 2)}</pre>
            </div>
          )}
          {part.text && (
            <div className="tool-section">
              <span className="tool-section-label">Result</span>
              <pre className="tool-pre">{part.text}</pre>
            </div>
          )}
          {part.output && (
            <div className="tool-section">
              <span className="tool-section-label">Output</span>
              <pre className="tool-pre">{part.output}</pre>
            </div>
          )}
        </div>
      </details>
    );
  }

  if (part.type === "image") {
    return <p className="agent-notice"><Icon name="eye" size={14} /> {part.text ?? "Image attachment"}{part.meta ? ` · ${part.meta}` : ""}</p>;
  }

  return <p className="agent-notice">{part.text ?? part.meta ?? "Attachment"}</p>;
}

function TextPartEditor({
  value,
  label,
  onSave,
  onCancel,
}: {
  value: string;
  label: string;
  onSave: (value: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);

  const fit = (element: HTMLTextAreaElement) => {
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 420)}px`;
  };

  return (
    <div className="editor agent-text-editor">
      <textarea
        className="textarea textarea-code"
        value={draft}
        rows={Math.min(14, Math.max(3, draft.split("\n").length + 1))}
        autoFocus
        aria-label={label}
        onFocus={(event) => fit(event.currentTarget)}
        onChange={(event) => { setDraft(event.target.value); fit(event.target); }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") onSave(draft);
          if (event.key === "Escape") onCancel();
        }}
      />
      <div className="editor-bar">
        <span className="muted small">Ctrl+Enter to stage · Esc to cancel</span>
        <button className="btn btn-small btn-quiet" onClick={onCancel}>Cancel</button>
        <button className="btn btn-small btn-primary" onClick={() => onSave(draft)}>Stage text</button>
      </div>
    </div>
  );
}

function SessionSkeleton({ mobile }: { mobile: boolean }) {
  return (
    <div className={mobile ? "agent-session mobile-agent-session" : "agent-session"}>
      <div className="agent-session-skeleton">
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    </div>
  );
}

export function AgentContextRail({ detail }: { detail: AgentSessionDetail }) {
  const metaEntries = Object.entries(detail.meta).filter(([, value]) => value !== null && value !== "");
  return (
    <aside className="context-rail agent-context-rail" aria-label="Session details">
      <section className="context-section">
        <h2 className="context-title">Session</h2>
        <dl className="context-facts">
          <div><dt>Source</dt><dd>{detail.agent === "claude" ? "Claude Code" : "Codex"}</dd></div>
          <div><dt>Project</dt><dd>{detail.project}</dd></div>
          <div><dt>Entered from</dt><dd>{detail.source_kind}</dd></div>
          <div><dt>Entries</dt><dd>{formatCount(detail.counts.messages)}</dd></div>
          <div><dt>Updated</dt><dd>{relativeTime(detail.updated_at)}</dd></div>
          <div><dt>Model</dt><dd>{detail.model ?? "—"}</dd></div>
          <div><dt>Directory</dt><dd className="mono agent-path">{detail.directory || "—"}</dd></div>
        </dl>
      </section>

      {detail.warnings.length > 0 && (
        <section className="context-section">
          <h2 className="context-title">Before you edit</h2>
          <ul className="agent-warning-list">
            {detail.warnings.map((warning) => (
              <li key={warning.title} data-tone={warning.tone}>
                <Icon name={warning.tone === "danger" ? "alert" : "info"} size={14} />
                <div>
                  <strong>{warning.title}</strong>
                  <p>{warning.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="context-section">
        <h2 className="context-title">Can I edit it?</h2>
        <ul className="capability-list">
          <li data-enabled><Icon name="check" size={13} /> Title</li>
          <li data-enabled><Icon name="check" size={13} /> Message text</li>
          <li><Icon name="lock" size={13} /> Tool payloads</li>
          <li><Icon name="lock" size={13} /> Signed reasoning</li>
        </ul>
        <p className="muted small">
          {detail.agent === "claude"
            ? "Claude's signed thinking blocks are never rewritten. Tool inputs stay read-only."
            : "Codex message edits change the display index; the model's next turn still reads the rollout."}
        </p>
      </section>

      <section className="context-section">
        <h2 className="context-title">Storage</h2>
        <dl className="context-facts">
          {metaEntries
            .filter(([key, value]) => typeof value !== "object" && key !== "storage" && /db|rollout|transcript|path|provider|branch|version|tokens/.test(key))
            .slice(0, 8)
            .map(([key, value]) => (
              <div key={key}>
                <dt>{key.replace(/_/g, " ")}</dt>
                <dd className={typeof value === "string" && value.length > 28 ? "mono agent-path" : undefined}>
                  {typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : ""}
                </dd>
              </div>
            ))}
        </dl>
      </section>

      <button className="btn btn-small agent-snapshot-btn" onClick={() => libraryActions.setBackupsOpen(true)}>
        <Icon name="layers" size={14} /> Open snapshots
      </button>
    </aside>
  );
}

