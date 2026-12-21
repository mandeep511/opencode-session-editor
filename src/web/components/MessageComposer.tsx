import { useState, type KeyboardEvent } from "react";
import type { DraftMessage, DraftPart, Json, SessionManifest } from "../../shared/types";
import { MESSAGE_TYPE_LABEL } from "../../shared/fields";
import {
  blockReady,
  COMPOSE_ROLES,
  newComposeBlock,
  type ComposeAssistantMeta,
  type ComposeBlock,
  type ComposeInput,
  type ComposeRole,
  type ComposeToolStatus,
} from "../compose";
import { formatCount, prettyJson, truncate } from "../format";
import { Icon } from "../icons";
import { useActions, useAppState } from "../store";
import { JsonControl } from "./JsonControl";

const TOOL_SUGGESTIONS = [
  "shell",
  "read",
  "write",
  "edit",
  "grep",
  "glob",
  "webfetch",
  "task",
  "todowrite",
  "bash",
  "apply_patch",
];

function asObject(value: unknown): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
}

function sessionAssistantMeta(manifest: SessionManifest | null): ComposeAssistantMeta {
  const model = asObject(manifest?.session.model);
  return {
    agent: manifest?.session.agent ?? "",
    providerID: typeof model.providerID === "string" ? model.providerID : "",
    modelID: typeof model.id === "string" ? model.id : "",
    variant: typeof model.variant === "string" ? model.variant : "",
  };
}

function AutoTextarea({
  value,
  onChange,
  placeholder,
  label,
  autoFocus,
  className,
  rows = 3,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  className?: string;
  rows?: number;
}) {
  const fit = (element: HTMLTextAreaElement): void => {
    element.style.height = "auto";
    element.style.height = `${Math.min(Math.max(element.scrollHeight + 2, 76), 320)}px`;
  };
  return (
    <textarea
      ref={(element) => {
        if (element) fit(element);
      }}
      className={className ? `textarea compose-text ${className}` : "textarea compose-text"}
      value={value}
      rows={rows}
      placeholder={placeholder}
      aria-label={label}
      autoFocus={autoFocus}
      onFocus={(event) => fit(event.currentTarget)}
      onChange={(event) => {
        onChange(event.target.value);
        fit(event.currentTarget);
      }}
    />
  );
}

/**
 * The add-message composer. It is a drafting leaf on the transcript, not a
 * chat box: role tabs choose what OpenCode stores, and an assistant turn is
 * built from ordered thinking, reply, and tool-call blocks that mirror how the
 * transcript renders them.
 */
export function Composer({
  editing = null,
  editingInput = null,
  onCancelEdit,
}: {
  editing?: DraftMessage | null;
  editingInput?: ComposeInput | null;
  onCancelEdit?: () => void;
}) {
  const actions = useActions();
  const manifest = useAppState((state) => state.manifest);
  const initial = editing ? editingInput : null;
  const defaults = sessionAssistantMeta(manifest);
  const [open, setOpen] = useState(Boolean(editing));
  const [role, setRole] = useState<ComposeRole>(initial?.role ?? "user");
  const [text, setText] = useState(initial?.text ?? "");
  const [blocks, setBlocks] = useState<ComposeBlock[]>(initial?.blocks ?? []);
  const [assistant, setAssistant] = useState<ComposeAssistantMeta>(initial?.assistant ?? defaults);
  const [invalidTools, setInvalidTools] = useState<Record<string, boolean>>({});

  const roleMeta = COMPOSE_ROLES.find((entry) => entry.id === role) ?? COMPOSE_ROLES[0]!;
  const assistantReady =
    blocks.length > 0 &&
    blocks.every(blockReady) &&
    blocks.every((block) => block.kind !== "tool" || !invalidTools[block.id]);
  const ready = role === "assistant" ? assistantReady : text.trim().length > 0;

  const resetNewDraft = (): void => {
    setRole("user");
    setText("");
    setBlocks([]);
    setAssistant(defaults);
    setInvalidTools({});
  };

  const chooseRole = (next: ComposeRole): void => {
    setRole(next);
    if (next === "assistant" && blocks.length === 0) setBlocks([newComposeBlock("reply")]);
  };

  const addBlock = (kind: ComposeBlock["kind"]): void => {
    setBlocks((current) => [...current, newComposeBlock(kind)]);
  };

  const updateBlock = (id: string, updater: (block: ComposeBlock) => ComposeBlock): void => {
    setBlocks((current) => current.map((block) => (block.id === id ? updater(block) : block)));
  };

  const moveBlock = (index: number, delta: number): void => {
    setBlocks((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      if (item) next.splice(target, 0, item);
      return next;
    });
  };

  const removeBlock = (id: string): void => {
    setBlocks((current) => current.filter((block) => block.id !== id));
  };

  const close = (): void => {
    if (editing) {
      onCancelEdit?.();
      return;
    }
    setOpen(false);
  };

  const stage = (): void => {
    if (!ready) return;
    const input: ComposeInput = { role, text, blocks, assistant };
    if (editing) {
      actions.replaceNewMessage(editing.client_key, input);
      onCancelEdit?.();
      return;
    }
    actions.appendMessage(input);
    resetNewDraft();
    setOpen(false);
  };

  const onSheetKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      stage();
    }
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

  const needHint =
    role === "assistant"
      ? "Complete every block to stage this turn."
      : role === "user"
        ? "Write the message to stage it."
        : `Write the ${role} message to stage it.`;

  return (
    <div className="composer-wrap">
      <div className="composer-gutter" aria-hidden="true">
        <span className="seq">new</span>
        <span className="spine" />
      </div>
      <div className="composer" onKeyDown={onSheetKeyDown}>
        <div className="composer-head">
          <div className="compose-roles" role="tablist" aria-label="Message role">
            {COMPOSE_ROLES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={role === entry.id}
                className="compose-role"
                data-active={role === entry.id || undefined}
                onClick={() => chooseRole(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close composer">
            <Icon name="x" size={14} />
          </button>
        </div>

        <p className="compose-lede">{roleMeta.lede}</p>

        {role === "assistant" ? (
          <>
            <div className="compose-blocks">
              {blocks.length === 0 ? (
                <p className="compose-empty">
                  This turn has no blocks yet. Add thinking, a reply, or a tool call.
                </p>
              ) : (
                blocks.map((block, index) => (
                  <BlockEditor
                    key={block.id}
                    block={block}
                    index={index}
                    total={blocks.length}
                    autoFocus={index === 0}
                    invalid={block.kind === "tool" && Boolean(invalidTools[block.id])}
                    onChange={(next) => updateBlock(block.id, () => next)}
                    onMove={(delta) => moveBlock(index, delta)}
                    onRemove={() => removeBlock(block.id)}
                    onValidity={(valid) => setInvalidTools((current) => ({ ...current, [block.id]: !valid }))}
                  />
                ))
              )}
            </div>
            <div className="compose-add">
              <span className="compose-add-label">Add block</span>
              <button type="button" className="compose-add-btn" onClick={() => addBlock("thinking")}>
                <Icon name="spark" size={13} /> Thinking
              </button>
              <button type="button" className="compose-add-btn" onClick={() => addBlock("reply")}>
                <Icon name="message" size={13} /> Reply
              </button>
              <button type="button" className="compose-add-btn" onClick={() => addBlock("tool")}>
                <Icon name="wrench" size={13} /> Tool call
              </button>
            </div>
            <datalist id="recast-tool-names">
              {TOOL_SUGGESTIONS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <details className="compose-details">
              <summary>
                Message metadata
                <span className="compose-details-preview">
                  {assistant.agent || "no agent"} · {assistant.modelID || "no model"}
                </span>
              </summary>
              <div className="compose-details-grid">
                <label className="compose-field">
                  <span className="compose-field-label">Agent</span>
                  <input
                    className="input"
                    value={assistant.agent}
                    placeholder="build"
                    spellCheck={false}
                    onChange={(event) => setAssistant({ ...assistant, agent: event.target.value })}
                  />
                </label>
                <label className="compose-field">
                  <span className="compose-field-label">Provider</span>
                  <input
                    className="input mono"
                    value={assistant.providerID}
                    placeholder="providerID"
                    spellCheck={false}
                    onChange={(event) => setAssistant({ ...assistant, providerID: event.target.value })}
                  />
                </label>
                <label className="compose-field">
                  <span className="compose-field-label">Model</span>
                  <input
                    className="input mono"
                    value={assistant.modelID}
                    placeholder="model id"
                    spellCheck={false}
                    onChange={(event) => setAssistant({ ...assistant, modelID: event.target.value })}
                  />
                </label>
                <label className="compose-field">
                  <span className="compose-field-label">Variant</span>
                  <input
                    className="input mono"
                    value={assistant.variant}
                    placeholder="high"
                    spellCheck={false}
                    onChange={(event) => setAssistant({ ...assistant, variant: event.target.value })}
                  />
                </label>
              </div>
            </details>
          </>
        ) : (
          <AutoTextarea
            value={text}
            onChange={setText}
            placeholder={roleMeta.placeholder}
            label={`${roleMeta.label} message`}
            autoFocus
            rows={4}
            className={role === "system" || role === "synthetic" ? "compose-system-text" : undefined}
          />
        )}

        <div className="composer-actions">
          <span className="muted small">
            {ready ? "Appended at the end of the session. Nothing is written until you apply." : needHint}
          </span>
          <button type="button" className="btn btn-small btn-quiet" onClick={close}>
            {editing ? "Cancel edit" : "Cancel"}
          </button>
          <button type="button" className="btn btn-primary btn-small" onClick={stage} disabled={!ready}>
            {editing ? "Update staged message" : "Stage message"}
          </button>
        </div>
      </div>
    </div>
  );
}

function BlockEditor({
  block,
  index,
  total,
  autoFocus,
  invalid,
  onChange,
  onMove,
  onRemove,
  onValidity,
}: {
  block: ComposeBlock;
  index: number;
  total: number;
  autoFocus: boolean;
  invalid: boolean;
  onChange: (block: ComposeBlock) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
  onValidity: (valid: boolean) => void;
}) {
  const label = block.kind === "thinking" ? "Thinking" : block.kind === "reply" ? "Reply" : "Tool call";
  const icon = block.kind === "thinking" ? "spark" : block.kind === "reply" ? "message" : "wrench";
  return (
    <section className="compose-block" data-kind={block.kind} data-invalid={invalid || undefined}>
      <header className="compose-block-head">
        <span className="compose-block-label">
          <Icon name={icon} size={13} /> {label}
        </span>
        {block.kind === "thinking" && block.text.length > 0 && (
          <span className="compose-block-meta">{formatCount(block.text.length)} chars</span>
        )}
        {block.kind === "tool" && !block.name.trim() && (
          <span className="compose-block-meta compose-block-required">Name required</span>
        )}
        <div className="compose-block-tools">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            aria-label={`Move ${label.toLowerCase()} up`}
            title="Move up"
          >
            <Icon name="chevron-down" size={13} style={{ transform: "rotate(180deg)" }} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            aria-label={`Move ${label.toLowerCase()} down`}
            title="Move down"
          >
            <Icon name="chevron-down" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn danger-hover"
            onClick={onRemove}
            aria-label={`Remove ${label.toLowerCase()}`}
            title="Remove block"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      </header>

      {block.kind === "thinking" && (
        <AutoTextarea
          value={block.text}
          onChange={(value) => onChange({ ...block, text: value })}
          placeholder="What the model thought before answering…"
          label="Thinking"
          autoFocus={autoFocus}
          className="compose-thinking"
        />
      )}

      {block.kind === "reply" && (
        <AutoTextarea
          value={block.text}
          onChange={(value) => onChange({ ...block, text: value })}
          placeholder="Write the assistant's reply…"
          label="Reply"
          autoFocus={autoFocus}
        />
      )}

      {block.kind === "tool" && (
        <div className="compose-tool">
          <div className="compose-tool-row">
            <label className="compose-field compose-tool-name">
              <span className="compose-field-label">Tool name</span>
              <input
                className="input"
                list="recast-tool-names"
                value={block.name}
                placeholder="shell, read, grep, edit…"
                spellCheck={false}
                autoFocus={autoFocus}
                onChange={(event) => onChange({ ...block, name: event.target.value })}
                aria-label="Tool name"
              />
            </label>
            <label className="compose-field compose-tool-status">
              <span className="compose-field-label">Status</span>
              <span className="select-wrap select-small">
                <select
                  value={block.status}
                  onChange={(event) => onChange({ ...block, status: event.target.value as ComposeToolStatus })}
                  aria-label="Tool status"
                >
                  <option value="completed">Completed</option>
                  <option value="error">Error</option>
                  <option value="pending">Pending</option>
                </select>
                <Icon name="chevron-down" size={12} />
              </span>
            </label>
          </div>
          <div className="compose-field">
            <span className="compose-field-label">
              Input <span className="compose-field-note">JSON object</span>
            </span>
            <JsonControl
              value={block.input}
              label={`${block.name || "Tool"} input`}
              immediate
              onCommit={(value) => onChange({ ...block, input: value })}
              onValidity={onValidity}
            />
          </div>
          <label className="compose-field">
            <span className="compose-field-label">
              {block.status === "error" ? "Error message" : block.status === "pending" ? "Output (optional)" : "Output"}
            </span>
            <textarea
              className="textarea compose-text compose-tool-output"
              value={block.output}
              rows={3}
              placeholder={
                block.status === "error"
                  ? "What went wrong…"
                  : block.status === "pending"
                    ? "Nothing yet; the call has not finished."
                    : "What the tool returned…"
              }
              onChange={(event) => onChange({ ...block, output: event.target.value })}
              aria-label="Tool output"
            />
          </label>
        </div>
      )}
    </section>
  );
}

/** The staged draft row. It previews the exact shape that will be inserted. */
export function NewMessageRow({
  draft,
  onEdit,
}: {
  draft: DraftMessage;
  onEdit?: (draft: DraftMessage) => void;
}) {
  const actions = useActions();
  const data = asObject(draft.data);
  const text = typeof data.text === "string" ? data.text : "";
  const parts = draft.parts;
  const structured = draft.type === "assistant" && parts.length > 0;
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
          {structured && (
            <span className="chip chip-quiet">
              {parts.length} {parts.length === 1 ? "block" : "blocks"}
            </span>
          )}
          <div className="message-actions">
            {onEdit && (
              <button
                className="icon-btn"
                onClick={() => onEdit(draft)}
                aria-label="Edit staged message"
                title="Edit in composer"
              >
                <Icon name="pencil" size={14} />
              </button>
            )}
            <button
              className="icon-btn"
              onClick={() => actions.discardMessage(draft.client_key)}
              aria-label="Discard new message"
              title="Discard"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </header>
        {structured ? (
          <DraftParts parts={parts} />
        ) : (
          <div className="prose">{text || <span className="muted">No text</span>}</div>
        )}
      </div>
    </article>
  );
}

function DraftParts({ parts }: { parts: DraftPart[] }) {
  return (
    <div className="parts">
      {parts.map((part) => {
        const partData = asObject(part.data);
        const key = `${part.type}:${part.ordinal}`;
        if (part.type === "reasoning") {
          const text = typeof partData.text === "string" ? partData.text : "";
          return (
            <details key={key} className="part part-reasoning">
              <summary>
                <span className="reasoning-label">
                  <Icon name="spark" size={14} /> Thinking
                </span>
                <span className="reasoning-meta">{formatCount(text.length)} chars</span>
              </summary>
              <div className="reasoning-body">{text || "Empty thinking block."}</div>
            </details>
          );
        }
        if (part.type === "text") {
          const text = typeof partData.text === "string" ? partData.text : "";
          return (
            <div key={key} className="part part-text">
              <div className="prose">{text || <span className="muted">Empty reply</span>}</div>
            </div>
          );
        }
        if (part.type === "tool") {
          const state = asObject(partData.state);
          const status = typeof state.status === "string" ? state.status : "unknown";
          const name = typeof partData.name === "string" ? partData.name : "tool";
          const output = draftToolOutput(state);
          return (
            <details key={key} className="tool" data-status={status}>
              <summary className="tool-head">
                <span className="tool-icon">
                  <Icon name="wrench" size={14} />
                </span>
                <span className="tool-name">{name}</span>
                <span className="status-chip" data-status={status}>
                  {status}
                </span>
                <span className="tool-input-preview">{truncate(JSON.stringify(state.input ?? {}), 70)}</span>
              </summary>
              <div className="tool-body">
                <div className="tool-section">
                  <h4>Input</h4>
                  <pre>{prettyJson(state.input ?? {})}</pre>
                </div>
                <div className="tool-section">
                  <h4>{status === "error" ? "Error" : "Output"}</h4>
                  <pre>
                    {output ||
                      (status === "pending" ? "Pending; no output recorded." : "No output recorded.")}
                  </pre>
                </div>
              </div>
            </details>
          );
        }
        return null;
      })}
    </div>
  );
}

function draftToolOutput(state: Record<string, Json>): string {
  if (Array.isArray(state.content)) {
    const text = state.content
      .map((entry) => {
        const block = asObject(entry);
        return typeof block.text === "string" ? block.text : null;
      })
      .filter((entry): entry is string => entry !== null)
      .join("\n");
    if (text) return text;
  }
  if (typeof state.output === "string") return state.output;
  const error = state.error;
  if (typeof error === "string") return error;
  const errorObject = asObject(error);
  return typeof errorObject.message === "string" ? errorObject.message : "";
}
