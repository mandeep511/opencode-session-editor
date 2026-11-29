import { useMemo, useState } from "react";
import type { DraftMessage, DraftPart, Issue, Json, MessageDetail, Part } from "../../shared/types";
import { MESSAGE_TYPE_LABEL, PART_TYPE_LABEL } from "../../shared/fields";
import { useActions, useAppState, useHasEdits } from "../store";
import { Icon } from "../icons";
import { Menu } from "./Menu";
import {
  formatCost,
  formatCount,
  formatDateTime,
  formatShortDate,
  formatTime,
  modelLabel,
  prettyJson,
  projectLabel,
  truncate,
} from "../format";

const NO_ISSUES: Issue[] = [];

export function Transcript({ variant = "desktop" }: { variant?: "desktop" | "mobile" }) {
  const manifest = useAppState((state) => state.manifest);
  const messages = useAppState((state) => state.messages);
  const windowStart = useAppState((state) => state.windowStart);
  const totalMessages = useAppState((state) => state.totalMessages);
  const loadingSession = useAppState((state) => state.loadingSession);
  const sessionError = useAppState((state) => state.sessionError);
  const editsMessages = useAppState((state) => state.edits.messages);
  const deletedIds = useAppState((state) => state.edits.deleted);
  const focusMessage = useAppState((state) => state.focusMessage);
  const actions = useActions();
  const newDrafts = useMemo(() => Object.values(editsMessages).filter((draft) => draft.id === null), [editsMessages]);
  const deletedSet = useMemo(() => new Set(deletedIds), [deletedIds]);
  const rows = useMemo(
    () => messages.map((message, position) => {
      const previous = messages[position - 1];
      const dayChanged = !previous || new Date(previous.time_created).toDateString() !== new Date(message.time_created).toDateString();
      return { message, dayChanged, draft: editsMessages[message.id], deleted: deletedSet.has(message.id), focused: focusMessage === message.id };
    }),
    [messages, editsMessages, deletedSet, focusMessage],
  );

  if (!manifest) {
    return (
      <div className="center-empty">
        <div className="empty-card">
          <h1>Choose a session</h1>
          <p>Pick a conversation from the rail. Everything is read-only until you stage a change.</p>
        </div>
      </div>
    );
  }

  const end = windowStart + messages.length;

  return (
    <div className={`transcript-wrap transcript-wrap-${variant}`}>
      {variant === "desktop" && <SessionHeader />}
      <div className="transcript">
        <div className="transcript-inner">
          {sessionError && (
            <div className="inline-error">
              <Icon name="alert" />
              <div>
                <strong>{sessionError}</strong>
                <p>Reload the session. Nothing was changed.</p>
              </div>
            </div>
          )}

          <div className="transcript-window">
            {windowStart > 0 ? (
              <div className="window-controls">
                <button className="btn btn-quiet btn-small" onClick={() => void actions.loadEarlier()}>
                  <Icon name="chevron-down" size={14} style={{ transform: "rotate(180deg)" }} />
                  Load 60 earlier
                </button>
                <span className="muted small">
                  Showing {formatCount(windowStart + 1)}–{formatCount(end)} of {formatCount(totalMessages)}
                </span>
              </div>
            ) : (
              <div className="window-controls window-start">
                <span className="rule-label">Beginning of session</span>
              </div>
            )}

            {messages.length === 0 && !loadingSession && (
              <div className="empty-transcript">
                <h2>This session has no messages</h2>
                <p>It still has a title, folder and model. Add the first message below, or edit the session fields.</p>
              </div>
            )}

            {rows.map(({ message, dayChanged, draft, deleted, focused }) => (
              <div key={message.id}>
                {dayChanged && <div className="day-rule"><span>{formatDateHeading(message.time_created)}</span></div>}
                <MessageRow message={message} draft={draft} deleted={deleted} focused={focused} />
              </div>
            ))}

            {newDrafts.map((draft) => (
              <NewMessageRow key={draft.client_key} draft={draft} />
            ))}

            <div data-transcript-end />
          </div>

          <Composer />

          {end < totalMessages ? (
            <div className="window-controls window-controls-bottom">
              <button className="btn btn-quiet btn-small" onClick={() => void actions.loadLater()}>
                Load 60 later <Icon name="chevron-down" size={14} />
              </button>
              <span className="muted small">{formatCount(totalMessages - end)} messages remain</span>
            </div>
          ) : (
            <div className="window-controls window-controls-bottom">
              <span className="rule-label">End of session</span>
            </div>
          )}
        </div>
      </div>
      {loadingSession && <div className="transcript-loading" aria-live="polite">Loading session…</div>}
    </div>
  );
}

function SessionHeader() {
  const manifest = useAppState((state) => state.manifest)!;
  const activity = useAppState((state) => state.activity);
  const titleEdit = useAppState((state) =>
    Object.prototype.hasOwnProperty.call(state.edits.session, "title")
      ? (state.edits.session.title as string | null)
      : undefined,
  );
  const hasSessionEdits = useAppState((state) => Object.keys(state.edits.session).length > 0);
  const hasProjectEdits = useAppState((state) => Object.keys(state.edits.project).length > 0 || state.edits.directories !== null);
  const hasInstructionEdits = useAppState((state) => state.edits.instructions !== null);
  const pastLength = useAppState((state) => state.past.length);
  const futureLength = useAppState((state) => state.future.length);
  const branch = useAppState((state) =>
    state.applyForm.branch || state.manifest?.branches[0]?.name || state.boot?.config.default_branch || "main",
  );
  const issues = useAppState((state) =>
    state.validation ? state.validation.issues : state.manifest ? state.manifest.issues : NO_ISSUES,
  );
  const changeCount = useAppState((state) => state.validation?.diff.total ?? 0);
  const hasEdits = useHasEdits();
  const actions = useActions();

  const session = manifest.session;
  const currentTitle = titleEdit === undefined ? session.title : titleEdit;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(currentTitle ?? "");
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const reviewTone = errors > 0 ? "danger" : warnings > 0 ? "warn" : "clean";

  const startEditing = () => {
    setValue(currentTitle ?? "");
    setEditing(true);
  };

  const save = () => {
    actions.stageSession("title", value.trim() ? value : null);
    setEditing(false);
  };

  return (
    <header className="doc-head">
      <div className="doc-head-inner">
        <div className="doc-topline">
          <div className="doc-crumbs">
            <button className="crumb" onClick={() => actions.setFields("project")}>
              {projectLabel(manifest.project.name, manifest.project.worktree)}
            </button>
            <Icon name="chevron-right" size={12} />
            <span className="crumb-current">{session.slug}</span>
            <span className="branch-chip"><Icon name="branch" size={12} /> {branch}</span>
          </div>

          <div className="doc-actions">
            <button className="icon-btn" onClick={actions.undo} disabled={pastLength === 0} aria-label="Undo" title="Undo (Ctrl+Z)">
              <Icon name="undo" size={15} />
            </button>
            <button className="icon-btn" onClick={actions.redo} disabled={futureLength === 0} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
              <Icon name="redo" size={15} />
            </button>
            <Menu label="Session menu" iconSize={16}>
              {(close) => (
                <>
                  <button role="menuitem" onClick={() => { close(); actions.setFields("session"); }}><Icon name="sliders" size={14} /> Session fields</button>
                  <button role="menuitem" onClick={() => { close(); actions.setFields("project"); }}><Icon name="folder" size={14} /> Project fields</button>
                  <button role="menuitem" onClick={() => { close(); actions.setFields("instructions"); }}><Icon name="book" size={14} /> Memories</button>
                  <button role="menuitem" onClick={() => { close(); actions.openInspector("history"); }}><Icon name="clock" size={14} /> History</button>
                  <button role="menuitem" onClick={() => { close(); void actions.reloadSession(true); }}><Icon name="refresh" size={14} /> Reload from database</button>
                  <button role="menuitem" onClick={() => { close(); void navigator.clipboard.writeText(session.id); actions.notify("ok", "Session id copied"); }}>
                    <Icon name="copy" size={14} /> Copy session id
                  </button>
                </>
              )}
            </Menu>
            {hasEdits && (
              <button
                className="review-button"
                data-tone={reviewTone}
                onClick={() => actions.openInspector("changes")}
                title={errors > 0 ? `${errors} blocking issues` : warnings > 0 ? `${warnings} warnings to review` : "Ready to apply"}
              >
                Review
                <span className="review-count">{changeCount}</span>
                <Icon name="arrow-right" size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="doc-title-row">
          {editing ? (
            <div className="title-editor">
              <input
                className="title-input"
                value={value}
                autoFocus
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") save();
                  if (event.key === "Escape") { setValue(currentTitle ?? ""); setEditing(false); }
                }}
                onBlur={save}
                aria-label="Session title"
              />
            </div>
          ) : (
            <h1 className="doc-title" onDoubleClick={startEditing}>
              {currentTitle || <span className="untitled">Untitled session</span>}
              <button className="icon-btn title-edit" onClick={startEditing} aria-label="Edit title">
                <Icon name="pencil" size={14} />
              </button>
            </h1>
          )}
          {(hasSessionEdits || hasProjectEdits || hasInstructionEdits) && (
            <span className="chip chip-stage">staged</span>
          )}
        </div>

        <div className="doc-meta">
          <button className="meta-item" onClick={() => actions.setFields("session")} title={session.directory}>
            <Icon name="folder" size={14} />
            {truncate(session.directory, 52)}
          </button>
          <span className="meta-item plain">
            <Icon name="message" size={14} />
            {formatCount(manifest.counts.messages)} messages
          </span>
          <span className="meta-item plain" title={modelLabel(session.model)}>
            <Icon name="spark" size={14} />
            {truncate(modelLabel(session.model), 28)}
          </span>
          <span className="meta-item plain">
            <Icon name="database" size={14} />
            {formatCost(session.cost)}
          </span>
          {(activity?.busy ?? manifest.busy) && (
            <span
              className="meta-item plain live-chip"
              title="OpenCode is working on this session; writes are held until the turn finishes."
            >
              <span className="pulse" />
              working
            </span>
          )}
        </div>
      </div>
    </header>
  );
}

function MessageRow({
  message,
  draft,
  deleted,
  focused,
}: {
  message: MessageDetail;
  draft: DraftMessage | undefined;
  deleted: boolean;
  focused: boolean;
}) {
  const actions = useActions();
  const [mode, setMode] = useState<"view" | "text" | "raw">("view");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const staged = Boolean(draft);

  if (deleted) {
    return (
      <article className="message message-deleted" data-message-id={message.id}>
        <div className="message-gutter">
          <span className="seq">{message.seq}</span>
          <span className="spine" />
        </div>
        <div className="message-main">
          <div className="deleted-row">
            <Icon name="trash" size={15} />
            <span>Message #{message.seq} will be deleted</span>
            <button className="btn btn-small btn-quiet" onClick={() => actions.undeleteMessage(message.id)}>
              Keep it
            </button>
          </div>
        </div>
      </article>
    );
  }

  const data = asObject(draft?.data ?? message.data);
  const type = draft?.type ?? message.type;
  const role = MESSAGE_TYPE_LABEL[type] ?? type;
  const textValue = textOf(type, data);
  const canEditText = type === "user" || type === "system" || type === "synthetic" || type === "compaction";
  const hasParts = (draft?.parts ?? message.parts).length > 0;

  const saveText = (nextValue: string) => {
    const originalText = textValue;
    actions.stageMessage(message.id, (current) => {
      const nextData = asObject(current.data);
      if (type === "compaction") nextData.summary = nextValue;
      else nextData.text = nextValue;
      if (type === "user") {
        const metadata = asObject(nextData.metadata);
        if (typeof metadata.displayText !== "string" || metadata.displayText === originalText) {
          metadata.displayText = nextValue;
        }
        if (Object.keys(metadata).length > 0) nextData.metadata = metadata;
      }
      return { ...current, data: nextData };
    });
    setMode("view");
  };

  const saveRaw = (value: Json) => {
    actions.stageMessage(message.id, (current) => ({ ...current, data: value }));
    setMode("view");
  };

  const toggleText = () => setMode(mode === "text" ? "view" : "text");
  const toggleRaw = () => setMode(mode === "raw" ? "view" : "raw");
  const copyJson = () => {
    void navigator.clipboard.writeText(prettyJson(draft?.data ?? message.data));
    actions.notify("ok", "Message JSON copied");
  };
  const requestDelete = () => setConfirmDelete(true);

  return (
    <article
      className="message"
      data-kind={type}
      data-message-id={message.id}
      data-staged={staged || undefined}
      data-focus={focused || undefined}
    >
      <div className="message-gutter">
        <span className="seq">{message.seq}</span>
        <span className="spine" aria-hidden="true" />
        {staged && <span className="stage-dot" title="Staged edit" />}
      </div>
      <div className="message-main">
        <header className="message-head">
          <span className="role">{role}</span>
          <time className="message-time" title={formatDateTime(message.time_created)}>
            {formatTime(message.time_created)}
          </time>
          {staged && <span className="chip chip-stage">edited</span>}
          {type === "user" && typeof asObject(data.metadata).displayText === "string" && asObject(data.metadata).displayText !== data.text && (
            <span className="chip chip-quiet" title="OpenCode may show displayText while sending text to the model">display differs</span>
          )}
          <div className="message-actions">
            {staged && (
              <button className="icon-btn" onClick={() => actions.discardMessage(message.id)} title="Discard this edit" aria-label="Discard this edit">
                <Icon name="undo" size={14} />
              </button>
            )}
            {canEditText && !hasParts && (
              <button className="icon-btn" onClick={toggleText} title="Edit text" aria-label="Edit text">
                <Icon name="pencil" size={14} />
              </button>
            )}
            <button className="icon-btn" onClick={toggleRaw} title="Edit raw JSON" aria-label="Edit raw JSON">
              <Icon name="terminal" size={14} />
            </button>
            <button className="icon-btn" onClick={copyJson} title="Copy JSON" aria-label="Copy JSON">
              <Icon name="copy" size={14} />
            </button>
            <button className="icon-btn danger-hover" onClick={requestDelete} title="Delete message" aria-label="Delete message">
              <Icon name="trash" size={14} />
            </button>
          </div>
          <Menu className="message-menu" popClassName="message-pop" label="Message actions">
            {(close) => (
              <>
                {staged && (
                  <button role="menuitem" onClick={() => { close(); actions.discardMessage(message.id); }}>
                    <Icon name="undo" size={14} /> Discard edit
                  </button>
                )}
                {canEditText && !hasParts && (
                  <button role="menuitem" onClick={() => { close(); toggleText(); }}>
                    <Icon name="pencil" size={14} /> Edit text
                  </button>
                )}
                <button role="menuitem" onClick={() => { close(); toggleRaw(); }}>
                  <Icon name="terminal" size={14} /> Edit JSON
                </button>
                <button role="menuitem" onClick={() => { close(); copyJson(); }}>
                  <Icon name="copy" size={14} /> Copy JSON
                </button>
                <button role="menuitem" className="menu-danger" onClick={() => { close(); requestDelete(); }}>
                  <Icon name="trash" size={14} /> Delete message
                </button>
              </>
            )}
          </Menu>
        </header>

        {confirmDelete && (
          <div className="confirm-inline" role="alertdialog" aria-label="Confirm delete">
            <Icon name="alert" size={15} />
            <span>Delete message #{message.seq} and its parts? A safety snapshot is taken before the write.</span>
            <button className="btn btn-small btn-danger" onClick={() => { actions.deleteMessage(message.id); setConfirmDelete(false); }}>
              Delete
            </button>
            <button className="btn btn-small btn-quiet" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        )}

        {mode === "text" && canEditText ? (
          <TextEditor
            value={textValue}
            label={`${role} message`}
            onSave={saveText}
            onCancel={() => setMode("view")}
            minRows={3}
          />
        ) : mode === "raw" ? (
          <JsonEditor
            value={draft?.data ?? message.data}
            label={`Message #${message.seq} data`}
            onSave={saveRaw}
            onCancel={() => setMode("view")}
          />
        ) : type === "assistant" ? (
          <AssistantContent message={message} draft={draft} />
        ) : type === "compaction" ? (
          <CompactionContent data={data} text={textValue} onEdit={() => setMode("text")} />
        ) : type === "idle" || type === "model-switched" || type === "location-switched" ? (
          <EventContent type={type} data={data} />
        ) : canEditText ? (
          <div className="prose" onDoubleClick={() => setMode("text")}>
            {textValue || <span className="muted">No text in this message. Use the JSON editor to add it.</span>}
          </div>
        ) : (
          <RawBlock value={data} />
        )}
      </div>
    </article>
  );
}

function AssistantContent({ message, draft }: { message: MessageDetail; draft: DraftMessage | undefined }) {
  const parts = draft?.parts ?? message.parts;
  if (parts.length === 0) {
    const text = asObject(message.data).text;
    return (
      <div className="prose">
        {typeof text === "string" ? text : <span className="muted">This assistant turn has no parts. Use the JSON editor to inspect it.</span>}
      </div>
    );
  }
  return (
    <div className="parts">
      {parts.map((part, index) => (
        <PartView
          key={`${part.type}:${part.ordinal ?? part.time_created}`}
          message={message}
          part={part}
          index={index}
        />
      ))}
    </div>
  );
}

function PartView({ message, part, index }: { message: MessageDetail; part: DraftPart | Part; index: number }) {
  const actions = useActions();
  const [editing, setEditing] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const partData = asObject(part.data);

  if (part.type === "text") {
    return (
      <div className="part part-text">
        <div className="part-tools">
          <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit part" title="Edit this text">
            <Icon name="pencil" size={13} />
          </button>
        </div>
        {editing ? (
          <TextEditor
            value={typeof partData.text === "string" ? partData.text : ""}
            label="Text part"
            onSave={(value) => {
              actions.stageMessage(message.id, (current) => updatePart(current, index, { text: value }));
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
            minRows={3}
          />
        ) : (
          <div className="prose" onDoubleClick={() => setEditing(true)}>
            {typeof partData.text === "string" ? partData.text : <span className="muted">Empty text part</span>}
          </div>
        )}
      </div>
    );
  }

  if (part.type === "reasoning") {
    return (
      <details
        className="part part-reasoning"
        open={reasoningOpen}
        onToggle={(event) => setReasoningOpen(event.currentTarget.open)}
      >
        <summary>
          <span className="reasoning-label"><Icon name="spark" size={14} /> Reasoning</span>
          <span className="reasoning-meta">
            {typeof partData.text === "string" ? `${formatCount(partData.text.length)} chars` : "empty"}
          </span>
          <button
            className="icon-btn"
            onClick={(event) => {
              event.preventDefault();
              setReasoningOpen(true);
              setEditing(true);
            }}
            aria-label="Edit reasoning"
            title="Edit reasoning"
          >
            <Icon name="pencil" size={13} />
          </button>
        </summary>
        {editing ? (
          <TextEditor
            value={typeof partData.text === "string" ? partData.text : ""}
            label="Reasoning"
            onSave={(value) => {
              actions.stageMessage(message.id, (current) => updatePart(current, index, { text: value }));
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
            minRows={4}
          />
        ) : (
          <div className="reasoning-body">{typeof partData.text === "string" ? partData.text : "No reasoning text."}</div>
        )}
      </details>
    );
  }

  if (part.type === "tool") {
    return <ToolPart message={message} part={part} index={index} editing={editing} setEditing={setEditing} />;
  }

  return (
    <div className="part part-generic">
      <div className="generic-head">
        <span className="chip chip-quiet">{PART_TYPE_LABEL[part.type] ?? part.type}</span>
        <button className="icon-btn" onClick={() => setEditing((value) => !value)} aria-label="Edit part JSON">
          <Icon name="terminal" size={13} />
        </button>
      </div>
      {editing ? (
        <JsonEditor
          value={part.data}
          label={`${part.type} part`}
          onSave={(value) => {
            actions.stageMessage(message.id, (current) => ({
              ...current,
              parts: current.parts.map((entry, entryIndex) => entryIndex === index ? { ...entry, data: value } : entry),
            }));
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <RawBlock value={part.data} />
      )}
    </div>
  );
}

function ToolPart({
  message,
  part,
  index,
  editing,
  setEditing,
}: {
  message: MessageDetail;
  part: DraftPart | Part;
  index: number;
  editing: boolean;
  setEditing: (value: boolean) => void;
}) {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const data = asObject(part.data);
  const state = asObject(data.state);
  const status = typeof state.status === "string" ? state.status : "unknown";
  const name = typeof data.name === "string" ? data.name : "tool";
  const output = toolOutput(state);
  const duration = toolDuration(part);

  return (
    <details
      className="tool"
      data-status={status}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="tool-head">
        <span className="tool-icon"><Icon name="wrench" size={14} /></span>
        <span className="tool-name">{name}</span>
        <span className="status-chip" data-status={status}>{status}</span>
        {duration && <span className="tool-duration">{duration}</span>}
        <span className="tool-input-preview">{truncate(JSON.stringify(state.input ?? {}), 70)}</span>
        <button
          className="icon-btn"
          onClick={(event) => {
            event.preventDefault();
            if (!editing) setOpen(true);
            setEditing(!editing);
          }}
          aria-label="Edit tool call JSON"
          title="Edit tool call JSON"
        >
          <Icon name="terminal" size={13} />
        </button>
      </summary>
      {editing ? (
        <JsonEditor
          value={part.data}
          label={`${name} part`}
          onSave={(value) => {
            actions.stageMessage(message.id, (current) => ({
              ...current,
              parts: current.parts.map((entry, entryIndex) => entryIndex === index ? { ...entry, data: value } : entry),
            }));
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="tool-body">
          <div className="tool-section">
            <h4>Input</h4>
            <pre>{prettyJson(state.input ?? {})}</pre>
          </div>
          <div className="tool-section">
            <h4>Output</h4>
            <pre>{output || "No output recorded."}</pre>
          </div>
        </div>
      )}
    </details>
  );
}

function CompactionContent({ data, text, onEdit }: { data: Record<string, Json>; text: string; onEdit: () => void }) {
  const keepID = asObject(data.metadata).keepID;
  return (
    <div className="compaction" onDoubleClick={onEdit}>
      <div className="compaction-head">
        <span className="chip chip-quiet">Compacted history</span>
        {typeof data.reason === "string" && <span className="muted small">reason: {data.reason}</span>}
        {typeof keepID === "string" && <span className="mono small">keeps {truncate(keepID, 18)}</span>}
      </div>
      <div className="compaction-body">{text || "No summary recorded."}</div>
    </div>
  );
}

function EventContent({ type, data }: { type: string; data: Record<string, Json> }) {
  const entries = Object.entries(data).filter(([key]) => key !== "time");
  return (
    <div className="event-block">
      <span className="event-type">{MESSAGE_TYPE_LABEL[type] ?? type}</span>
      <dl className="event-facts">
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd className="mono">{typeof value === "string" ? value : truncate(JSON.stringify(value), 90)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function NewMessageRow({ draft }: { draft: DraftMessage }) {
  const actions = useActions();
  const data = asObject(draft.data);
  const text = typeof data.text === "string" ? data.text : "";
  return (
    <article className="message message-new" data-draft-key={draft.client_key} data-kind={draft.type}>
      <div className="message-gutter">
        <span className="seq">new</span>
        <span className="spine" aria-hidden="true" />
        <span className="stage-dot" />
      </div>
      <div className="message-main">
        <header className="message-head">
          <span className="role">{MESSAGE_TYPE_LABEL[draft.type] ?? draft.type}</span>
          <span className="chip chip-stage">new message</span>
          <div className="message-actions">
            <button className="icon-btn" onClick={() => actions.discardMessage(draft.client_key)} aria-label="Discard new message" title="Discard">
              <Icon name="x" size={14} />
            </button>
          </div>
        </header>
        <div className="prose">{text || <span className="muted">No text</span>}</div>
      </div>
    </article>
  );
}

function Composer() {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState("user");
  const [text, setText] = useState("");

  const stage = () => {
    if (!text.trim()) return;
    actions.appendMessage(type, text);
    setText("");
    setOpen(false);
  };

  if (!open) {
    return (
      <div className="composer-collapsed">
        <button className="composer-open" onClick={() => setOpen(true)}>
          <Icon name="plus" size={15} />
          Add a message to this session
        </button>
      </div>
    );
  }

  return (
    <div className="composer">
      <div className="composer-head">
        <span className="composer-title">New message</span>
        <label className="select-wrap select-small">
          <select value={type} onChange={(event) => setType(event.target.value)} aria-label="Message type">
            <option value="user">You</option>
            <option value="system">System</option>
            <option value="synthetic">Synthetic</option>
          </select>
          <Icon name="chevron-down" size={12} />
        </label>
        <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close composer">
          <Icon name="x" size={14} />
        </button>
      </div>
      <textarea
        className="textarea composer-text"
        value={text}
        rows={3}
        autoFocus
        placeholder={type === "user" ? "Write the message exactly as the model should receive it." : "Write the system or synthetic text."}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") stage();
          if (event.key === "Escape") setOpen(false);
        }}
      />
      <div className="composer-actions">
        <span className="muted small">Appended at the end of the session. Nothing is written until you apply.</span>
        <button className="btn btn-small" onClick={() => setOpen(false)}>Cancel</button>
        <button className="btn btn-primary btn-small" onClick={stage} disabled={!text.trim()}>Stage message</button>
      </div>
    </div>
  );
}

export function TextEditor({
  value,
  label,
  onSave,
  onCancel,
  minRows = 2,
}: {
  value: string;
  label: string;
  onSave: (value: string) => void;
  onCancel: () => void;
  minRows?: number;
}) {
  const [draft, setDraft] = useState(value);

  const fit = (element: HTMLTextAreaElement): void => {
    element.style.height = "auto";
    // A 12k-character reasoning block should not push the transcript off the
    // screen. Past this point the editor scrolls inside its own box.
    element.style.height = `${Math.min(element.scrollHeight + 2, 420)}px`;
  };

  return (
    <div className="editor">
      <textarea
        autoFocus
        className="textarea textarea-code"
        value={draft}
        rows={minRows}
        aria-label={label}
        onFocus={(event) => fit(event.currentTarget)}
        onChange={(event) => {
          setDraft(event.target.value);
          fit(event.target);
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") onSave(draft);
          if (event.key === "Escape") onCancel();
        }}
      />
      <div className="editor-bar">
        <span className="muted small">Ctrl+Enter to stage · Esc to cancel</span>
        <button className="btn btn-small btn-quiet" onClick={onCancel}>Cancel</button>
        <button className="btn btn-small btn-primary" onClick={() => onSave(draft)}>Stage edit</button>
      </div>
    </div>
  );
}

export function JsonEditor({
  value,
  label,
  onSave,
  onCancel,
}: {
  value: unknown;
  label: string;
  onSave: (value: Json) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(prettyJson(value));
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    try {
      const parsed = JSON.parse(draft) as Json;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError("Expected a JSON object. Arrays and bare values are rejected by OpenCode.");
        return;
      }
      onSave(parsed);
    } catch (parseError) {
      setError((parseError as Error).message);
    }
  };

  const format = () => {
    try {
      const parsed = JSON.parse(draft) as Json;
      setDraft(prettyJson(parsed));
      setError(null);
    } catch (parseError) {
      setError((parseError as Error).message);
    }
  };

  return (
    <div className="editor">
      <textarea
        className="textarea textarea-code textarea-json"
        value={draft}
        rows={Math.min(26, Math.max(8, draft.split("\n").length + 1))}
        aria-label={label}
        spellCheck={false}
        onChange={(event) => { setDraft(event.target.value); setError(null); }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") save();
          if (event.key === "Escape") onCancel();
        }}
      />
      {error && <p className="field-error">{error}</p>}
      <div className="editor-bar">
        <span className="muted small">Must stay a JSON object · Ctrl+Enter to stage</span>
        <button className="link-btn" onClick={format}>Format</button>
        <button className="btn btn-small btn-quiet" onClick={onCancel}>Cancel</button>
        <button className="btn btn-small btn-primary" onClick={save}>Stage JSON</button>
      </div>
    </div>
  );
}

function RawBlock({ value }: { value: unknown }) {
  return <pre className="raw-block">{prettyJson(value)}</pre>;
}

function updatePart(draft: DraftMessage, index: number, dataPatch: Record<string, Json>): DraftMessage {
  return {
    ...draft,
    parts: draft.parts.map((part, partIndex) =>
      partIndex === index
        ? { ...part, ordinal: index, data: { ...asObject(part.data), ...dataPatch } }
        : part,
    ),
  };
}

function asObject(value: unknown): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
}

function textOf(type: string, data: Record<string, Json>): string {
  if (type === "compaction") return typeof data.summary === "string" ? data.summary : "";
  return typeof data.text === "string" ? data.text : "";
}

function toolOutput(state: Record<string, Json>): string {
  const content = state.content;
  if (Array.isArray(content)) {
    const text = content
      .map((entry) => {
        const block = asObject(entry);
        return typeof block.text === "string" ? block.text : null;
      })
      .filter((entry): entry is string => entry !== null)
      .join("\n");
    if (text) return text;
  }
  if (typeof state.output === "string") return state.output;
  if (state.error) return typeof state.error === "string" ? state.error : prettyJson(state.error);
  return "";
}

function toolDuration(part: DraftPart | Part): string | null {
  const data = asObject(part.data);
  const time = asObject(data.time);
  const ran = typeof time.ran === "number" ? time.ran : null;
  const completed = typeof time.completed === "number" ? time.completed : null;
  if (ran && completed) return `${Math.max(0, Math.round((completed - ran) / 100) / 10)}s`;
  return null;
}

function formatDateHeading(ms: number): string {
  const today = new Date();
  const date = new Date(ms);
  if (date.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return `${formatShortDate(ms)} · ${date.getFullYear()}`;
}
