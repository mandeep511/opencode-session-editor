import { useState } from "react";
import type { FieldMeta } from "../../shared/fields";
import { PROJECT_FIELDS, SESSION_FIELDS, SESSION_GROUPS } from "../../shared/fields";
import type { InstructionEntry, Instructions, Json, ProjectDirectory } from "../../shared/types";
import { useActions, useAppState } from "../store";
import { Icon } from "../icons";
import { formatDateTime, projectLabel, summarizeValue } from "../format";
import { JsonControl } from "./JsonControl";
import { InstructionMapEditor, InstructionValueEditor } from "./InstructionEditors";

const SESSION_DEFAULT_OPEN = new Set(["Identity", "Location", "Model"]);
const SESSION_BY_GROUP = new Map<string, FieldMeta[]>();
for (const field of SESSION_FIELDS) {
  const list = SESSION_BY_GROUP.get(field.group) ?? [];
  list.push(field);
  SESSION_BY_GROUP.set(field.group, list);
}
const PROJECT_GROUP_ORDER = ["Identity", "Location", "Appearance", "Advanced", "Lifecycle"];
const PROJECT_BY_GROUP = new Map<string, FieldMeta[]>();
for (const field of PROJECT_FIELDS) {
  const list = PROJECT_BY_GROUP.get(field.group) ?? [];
  list.push(field);
  PROJECT_BY_GROUP.set(field.group, list);
}

export function FieldsDrawer() {
  const panel = useAppState((state) => state.fields);
  const actions = useActions();
  const activeId = useAppState((state) => state.activeId);
  const instructionsVersion = useAppState((state) => (state.edits.instructions === null ? "base" : "staged"));
  if (!panel) return null;
  return (
    <div className="scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.setFields(null); }}>
      <section className="drawer" role="dialog" aria-modal="true" aria-label={panelTitle(panel)}>
        {panel === "session" && <SessionFields />}
        {panel === "project" && <ProjectFields />}
        {panel === "instructions" && <InstructionFields key={`${activeId ?? "none"}:${instructionsVersion}`} />}
      </section>
    </div>
  );
}

function panelTitle(panel: string): string {
  if (panel === "project") return "Project fields";
  if (panel === "instructions") return "Memories and instructions";
  return "Session fields";
}

function DrawerHead({ title, subtitle }: { title: string; subtitle: string }) {
  const actions = useActions();
  return (
    <header className="drawer-head">
      <div>
        <h2>{title}</h2>
        <p className="muted">{subtitle}</p>
      </div>
      <button className="icon-btn" onClick={() => actions.setFields(null)} aria-label="Close">
        <Icon name="x" />
      </button>
    </header>
  );
}

function FieldRow({
  meta,
  value,
  raw,
  onCommit,
  onReset,
  staged,
  children,
}: {
  meta: FieldMeta;
  value: Json | undefined;
  raw?: string;
  onCommit: (value: Json) => void;
  onReset: () => void;
  staged: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(staged);

  return (
    <div className="field-row" data-staged={staged || undefined}>
      <button className="field-summary" onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        <span className="field-summary-main">
          <span className="field-label">
            {meta.label}
            {meta.risk !== "low" && <span className="risk-tag" data-risk={meta.risk}>{meta.risk === "high" ? "high impact" : "careful"}</span>}
          </span>
          <span className="field-value" data-empty={value === null || value === undefined || value === "" || undefined}>
            {fieldPreview(meta, value, raw)}
          </span>
        </span>
        {staged && <span className="field-staged-dot" title="Staged change" />}
        <Icon name="chevron-right" size={13} className={open ? "chevron-open" : "chevron"} />
      </button>
      {open && (
        <div className="field-editor">
          {children ?? (
            <FieldControl meta={meta} value={value} raw={raw} onCommit={onCommit} />
          )}
          <div className="field-editor-foot">
            <p className="field-hint">{meta.help}</p>
            {staged && <button className="link-btn" onClick={onReset}>Reset</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function fieldPreview(meta: FieldMeta, value: Json | undefined, raw?: string): string {
  if (raw) return "invalid JSON — open to repair";
  if (value === null || value === undefined || value === "") return "empty";
  if (meta.kind === "timestamp") return formatDateTime(Number(value));
  if (meta.kind === "json") return summarizeValue(value, 64);
  if (typeof value === "string") return value.length > 90 ? `${value.slice(0, 88)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return summarizeValue(value, 90);
}

function CollapsibleGroup({
  title,
  items,
  defaultOpen,
}: {
  title: string;
  items: { key: string; staged: boolean; node: React.ReactNode }[];
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const stagedCount = items.filter((item) => item.staged).length;
  return (
    <details
      className="field-group"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span>{title}</span>
        <span className="group-meta">
          {stagedCount > 0 ? `${stagedCount} staged` : `${items.length} field${items.length === 1 ? "" : "s"}`}
        </span>
        <Icon name="chevron-right" size={13} className={open ? "chevron-open" : "chevron"} />
      </summary>
      <div className="field-group-body">
        {items.map((item) => (
          <div key={item.key} className="field-group-item">{item.node}</div>
        ))}
      </div>
    </details>
  );
}

function FieldControl({
  meta,
  value,
  raw,
  onCommit,
}: {
  meta: FieldMeta;
  value: Json | undefined;
  raw?: string;
  onCommit: (value: Json) => void;
}) {
  const key = controlKey(value, raw);
  if (meta.kind === "json") {
    return <JsonControl key={key} value={value} raw={raw} label={meta.label} onCommit={onCommit} />;
  }
  if (meta.kind === "timestamp") {
    return <TimestampControl key={key} value={value as number | null} onCommit={onCommit} />;
  }
  if (meta.kind === "int" || meta.kind === "number") {
    return <NumberControl key={key} value={value as number | null} step={meta.kind === "int" ? 1 : 0.000001} min={meta.min} onCommit={onCommit} />;
  }
  return <TextControl key={key} value={value as string | null} multiline={meta.kind === "longtext"} onCommit={onCommit} />;
}

/**
 * A control's local draft is valid until the stored value changes underneath it.
 * Keying by the value makes an external change (undo, discard, reload) remount the
 * editor with the new value, instead of synchronising through an effect.
 */
function controlKey(value: Json | undefined, raw?: string): string {
  if (raw) return `raw:${raw}`;
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "object") return `json:${JSON.stringify(value)}`;
  return `${typeof value}:${value}`;
}

function TextControl({ value, multiline, onCommit }: { value: string | null; multiline?: boolean; onCommit: (value: Json) => void }) {
  const [text, setText] = useState(value ?? "");

  const commit = () => {
    if ((value ?? "") !== text) onCommit(text === "" ? null : text);
  };

  if (multiline) {
    return (
      <textarea
        className="textarea"
        rows={5}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
      />
    );
  }
  return (
    <input
      className="input"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
      spellCheck={false}
    />
  );
}

function NumberControl({ value, step, min, onCommit }: { value: number | null; step: number; min?: number; onCommit: (value: Json) => void }) {
  const [text, setText] = useState(value === null || value === undefined ? "" : String(value));
  return (
    <input
      className="input mono"
      type="number"
      step={step}
      min={min}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text === "") { if (value !== null) onCommit(null); return; }
        const parsed = Number(text);
        if (Number.isFinite(parsed) && parsed !== value) onCommit(parsed);
      }}
    />
  );
}

function TimestampControl({ value, onCommit }: { value: number | null | undefined; onCommit: (value: Json) => void }) {
  const [text, setText] = useState(msToLocal(value));
  const [raw, setRaw] = useState(value === null || value === undefined ? "" : String(value));

  return (
    <div className="timestamp-control">
      <input
        className="input"
        type="datetime-local"
        step={1}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const ms = event.target.value ? new Date(event.target.value).getTime() : null;
          setRaw(ms === null ? "" : String(ms));
        }}
        onBlur={() => {
          const ms = text ? new Date(text).getTime() : null;
          onCommit(ms);
        }}
      />
      <input
        className="input mono raw-ms"
        value={raw}
        aria-label="Milliseconds since epoch"
        onChange={(event) => setRaw(event.target.value)}
        onBlur={() => {
          if (raw === "") onCommit(null);
          else {
            const parsed = Number(raw);
            if (Number.isFinite(parsed)) onCommit(parsed);
          }
        }}
      />
      <button className="btn btn-small btn-quiet" onClick={() => onCommit(Date.now())}>Now</button>
      <button className="btn btn-small btn-quiet" onClick={() => onCommit(null)}>Clear</button>
    </div>
  );
}

function SessionFields() {
  const manifest = useAppState((state) => state.manifest)!;
  const staged = useAppState((state) => state.edits.session);
  const projects = useAppState((state) => state.projects);
  const actions = useActions();
  const session = manifest.session;

  const valueOf = (key: string): Json | undefined => {
    if (Object.prototype.hasOwnProperty.call(staged, key)) return staged[key];
    return (session as unknown as Record<string, Json>)[key];
  };

  return (
    <>
      <DrawerHead
        title="Session fields"
        subtitle="Every column OpenCode stores for this conversation. Fields are staged until you apply."
      />
      <div className="drawer-body">
        <div className="readonly-row">
          <div>
            <span className="field-label">Session id</span>
            <code className="mono">{session.id}</code>
          </div>
          <div>
            <span className="field-label">Created</span>
            <span>{formatDateTime(session.time_created)}</span>
          </div>
          <div>
            <span className="field-label">OpenCode version</span>
            <span className="mono">{session.version}</span>
          </div>
          <div>
            <span className="field-label">Parts</span>
            <span>{manifest.counts.parts}</span>
          </div>
        </div>

        <div className="drawer-links">
          <button className="link-btn" onClick={() => actions.setFields("project")}>Project fields</button>
          <button className="link-btn" onClick={() => actions.setFields("instructions")}>Memories</button>
        </div>

        {SESSION_GROUPS.map((group) => {
          const fields = SESSION_BY_GROUP.get(group) ?? [];
          if (fields.length === 0) return null;
          return (
            <CollapsibleGroup
              key={group}
              title={group}
              defaultOpen={SESSION_DEFAULT_OPEN.has(group)}
              items={fields.map((field) => ({
                key: field.key,
                staged: Object.prototype.hasOwnProperty.call(staged, field.key),
                node: (
                  <FieldRow
                    key={`${field.key}:${Object.prototype.hasOwnProperty.call(staged, field.key) ? "staged" : "clean"}`}
                    meta={field}
                    value={valueOf(field.key)}
                    raw={manifest.session_raw[field.key]}
                    staged={Object.prototype.hasOwnProperty.call(staged, field.key)}
                    onCommit={(value) => actions.stageSession(field.key, normalizeEmpty(field, value))}
                    onReset={() => actions.discardSession(field.key)}
                  >
                    {field.key === "project_id" ? (
                      <select
                        className="input"
                        value={typeof valueOf(field.key) === "string" ? (valueOf(field.key) as string) : ""}
                        onChange={(event) => actions.stageSession(field.key, event.target.value)}
                      >
                        {projects.map(({ project }) => (
                          <option key={project.id} value={project.id}>{projectLabel(project.name, project.worktree)}</option>
                        ))}
                      </select>
                    ) : undefined}
                  </FieldRow>
                ),
              }))}
            />
          );
        })}
      </div>
      <footer className="drawer-foot">
        <span className="muted small">Staged fields appear in Changes and are written in one transaction.</span>
        <button className="btn" onClick={() => actions.setFields(null)}>Close</button>
      </footer>
    </>
  );
}

function ProjectFields() {
  const manifest = useAppState((state) => state.manifest)!;
  const staged = useAppState((state) => state.edits.project);
  const stagedDirectories = useAppState((state) => state.edits.directories);
  const projects = useAppState((state) => state.projects);
  const actions = useActions();
  const project = manifest.project;
  const projectSummary = projects.find((entry) => entry.project.id === project.id);
  const sessionCount = projectSummary?.session_count ?? 0;

  const valueOf = (key: string): Json | undefined => {
    if (Object.prototype.hasOwnProperty.call(staged, key)) return staged[key];
    return (project as unknown as Record<string, Json>)[key];
  };

  return (
    <>
      <DrawerHead
        title="Project fields"
        subtitle={`Shared by ${sessionCount} session${sessionCount === 1 ? "" : "s"}. Changes here affect all of them.`}
      />
      <div className="drawer-body">
        <div className="readonly-row">
          <div>
            <span className="field-label">Project id</span>
            <code className="mono">{project.id}</code>
          </div>
          <div>
            <span className="field-label">Sessions</span>
            <span>{sessionCount}</span>
          </div>
          <div>
            <span className="field-label">Registered folders</span>
            <span>{manifest.project_directories.length}</span>
          </div>
        </div>

        {PROJECT_GROUP_ORDER.map((group) => {
          const fields = PROJECT_BY_GROUP.get(group) ?? [];
          if (fields.length === 0) return null;
          return (
            <CollapsibleGroup
              key={group}
              title={group}
              defaultOpen={group === "Identity" || group === "Location"}
              items={fields.map((field) => ({
                key: field.key,
                staged: Object.prototype.hasOwnProperty.call(staged, field.key),
                node: (
                  <FieldRow
                    key={`${field.key}:${Object.prototype.hasOwnProperty.call(staged, field.key) ? "staged" : "clean"}`}
                    meta={field}
                    value={valueOf(field.key)}
                    staged={Object.prototype.hasOwnProperty.call(staged, field.key)}
                    onCommit={(value) => actions.stageProject(field.key, normalizeEmpty(field, value))}
                    onReset={() => actions.discardProject(field.key)}
                  />
                ),
              }))}
            />
          );
        })}

        <DirectoriesEditor key={`${manifest.session.id}:${stagedDirectories === null ? "base" : "staged"}`} />
      </div>
      <footer className="drawer-foot">
        <span className="muted small">Project edits are staged with this session's commit.</span>
        <button className="btn" onClick={() => actions.setFields(null)}>Close</button>
      </footer>
    </>
  );
}

function DirectoriesEditor() {
  const manifest = useAppState((state) => state.manifest)!;
  const staged = useAppState((state) => state.edits.directories);
  const actions = useActions();
  const [rows, setRows] = useState<ProjectDirectory[]>(staged ?? manifest.project_directories);
  const [dirty, setDirty] = useState(false);

  const update = (index: number, patch: Partial<ProjectDirectory>) => {
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
    setDirty(true);
  };

  return (
    <section className="field-group field-group-quiet">
      <h3>Registered project folders</h3>
      <p className="field-hint">
        Folders OpenCode knows about for this project. Removing one does not delete the folder on disk.
      </p>
      <div className="directory-list">
        {rows.map((row, index) => (
          <div className="directory-row" key={`${row.directory || "new"}:${row.time_created}`}>
            <input
              className="input mono"
              value={row.directory}
              onChange={(event) => update(index, { directory: event.target.value })}
              spellCheck={false}
              aria-label="Folder path"
            />
            <input
              className="input directory-type"
              value={row.type ?? ""}
              placeholder="type"
              onChange={(event) => update(index, { type: event.target.value || null })}
              aria-label="Folder type"
            />
            <button
              className="icon-btn danger-hover"
              onClick={() => { setRows((current) => current.filter((_, rowIndex) => rowIndex !== index)); setDirty(true); }}
              aria-label="Remove folder"
            >
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
        <button
          className="btn btn-small btn-quiet"
          onClick={() => {
            setRows((current) => [...current, { project_id: manifest.project.id, directory: "", type: "worktree", strategy: null, time_created: Date.now() }]);
            setDirty(true);
          }}
        >
          <Icon name="plus" size={13} /> Add folder
        </button>
      </div>
      {dirty && (
        <div className="inline-save">
          <span className="muted small">Folder list changed.</span>
          <button className="btn btn-small btn-quiet" onClick={() => { setRows(staged ?? manifest.project_directories); setDirty(false); }}>Reset</button>
          <button className="btn btn-small btn-primary" onClick={() => { actions.stageDirectories(rows.filter((row) => row.directory.trim())); setDirty(false); }}>Stage folders</button>
        </div>
      )}
      {staged !== null && !dirty && (
        <div className="inline-save">
          <span className="muted small">Folder list is staged.</span>
          <button className="btn btn-small btn-quiet" onClick={actions.discardDirectories}>Discard</button>
        </div>
      )}
    </section>
  );
}

function InstructionFields() {
  const manifest = useAppState((state) => state.manifest)!;
  const stagedInstructions = useAppState((state) => state.edits.instructions);
  const actions = useActions();
  const [draft, setDraft] = useState<Instructions>(() => structuredClone(stagedInstructions ?? manifest.instructions));
  const [selected, setSelected] = useState<string | null>(() => draft.entries[0]?.key ?? null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState<Json>("");
  const [newValid, setNewValid] = useState(true);
  const [newKeyError, setNewKeyError] = useState<string | null>(null);
  const [entryValid, setEntryValid] = useState(() => !draft.entries[0]?.value_raw);
  const [resetVersion, setResetVersion] = useState(0);
  const [stateVersion, setStateVersion] = useState(0);
  const [initialValid, setInitialValid] = useState(true);
  const [currentValid, setCurrentValid] = useState(true);
  const dirty = JSON.stringify(draft) !== JSON.stringify(stagedInstructions ?? manifest.instructions);

  const selectedEntry = draft.entries.find((entry) => entry.key === selected) ?? null;
  const selectedIndex = draft.entries.findIndex((entry) => entry.key === selected);

  const updateEntry = (key: string, patch: Partial<InstructionEntry>) => {
    setDraft((current) => ({
      ...current,
      entries: current.entries.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              ...patch,
              // A repaired value must replace the invalid raw text, or the write
              // would still use value_raw instead of the value.
              ...(Object.prototype.hasOwnProperty.call(patch, "value") ? { value_raw: undefined } : {}),
            }
          : entry,
      ),
    }));
  };

  const choose = (key: string | null) => {
    setSelected(key);
    setAdding(false);
    setEntryValid(!draft.entries.find((entry) => entry.key === key)?.value_raw);
    setNewKeyError(null);
  };

  const openComposer = () => {
    setAdding(true);
    setNewKey("");
    setNewValue("");
    setNewValid(true);
    setNewKeyError(null);
    setEntryValid(!draft.entries.find((entry) => entry.key === selected)?.value_raw);
  };

  const closeComposer = () => {
    setAdding(false);
    setNewKeyError(null);
    setEntryValid(!draft.entries.find((entry) => entry.key === selected)?.value_raw);
  };

  const addEntry = () => {
    const key = newKey.trim();
    if (!key) {
      setNewKeyError("Give the entry a key.");
      return;
    }
    if (draft.entries.some((entry) => entry.key === key)) {
      setNewKeyError("That key is already used.");
      return;
    }
    const now = Date.now();
    const entry: InstructionEntry = { key, value: newValue, removed: false, time_created: now, time_updated: now };
    setDraft((current) => ({ ...current, entries: [...current.entries, entry] }));
    setSelected(key);
    setAdding(false);
    setEntryValid(true);
    setNewKey("");
    setNewValue("");
    setNewValid(true);
    setNewKeyError(null);
  };

  const deleteEntry = () => {
    if (!selectedEntry) return;
    const index = draft.entries.findIndex((entry) => entry.key === selectedEntry.key);
    const entries = draft.entries.filter((entry) => entry.key !== selectedEntry.key);
    const nextEntry = entries[Math.min(index, entries.length - 1)] ?? null;
    setDraft((current) => ({ ...current, entries }));
    setSelected(nextEntry?.key ?? null);
    setEntryValid(!nextEntry?.value_raw);
  };

  const resetDraft = () => {
    const base = structuredClone(stagedInstructions ?? manifest.instructions);
    setDraft(base);
    setSelected(base.entries[0]?.key ?? null);
    setAdding(false);
    setEntryValid(!base.entries[0]?.value_raw);
    setResetVersion((current) => current + 1);
    setStateVersion((current) => current + 1);
    setInitialValid(true);
    setCurrentValid(true);
    setError(null);
    setNewKey("");
    setNewValue("");
    setNewValid(true);
    setNewKeyError(null);
  };

  const copyMap = (source: "initial_values" | "current_values") => {
    setDraft((current) => {
      if (!current.state) return current;
      const nextState = { ...current.state };
      if (source === "initial_values") nextState.current_values = structuredClone(current.state.initial_values);
      else nextState.initial_values = structuredClone(current.state.current_values);
      return { ...current, state: nextState };
    });
    setStateVersion((current) => current + 1);
    setInitialValid(true);
    setCurrentValid(true);
  };

  return (
    <>
      <DrawerHead
        title="Memories and instructions"
        subtitle="Instruction values cached for this session. Editing them changes what the agent loads, not the transcript."
      />
      <div className="drawer-body">
        <div className="instruction-note">
          <Icon name="book" size={16} />
          <p>
            <strong>instruction_entry</strong> holds one value per key. <strong>instruction_state</strong> holds the epoch
            and the initial/current hash maps. Removing a state row makes OpenCode rebuild it on the next turn.
          </p>
        </div>

        <section className="field-group">
          <h3>Entries</h3>
          <div className="instruction-grid">
            <div className="instruction-list">
              {draft.entries.map((entry) => (
                <button
                  key={entry.key}
                  className="instruction-item"
                  data-active={entry.key === selected || undefined}
                  onClick={() => choose(entry.key)}
                >
                  <span className="instruction-item-main">
                    <span className="instruction-key mono">{entry.key}</span>
                    <span className="instruction-preview">{instructionSummary(entry)}</span>
                  </span>
                  {entry.removed && <span className="chip chip-danger">removed</span>}
                </button>
              ))}
              {draft.entries.length === 0 && <p className="muted small">No entries. OpenCode will build them from the active instruction sources.</p>}
              {!adding && (
                <button className="btn btn-small btn-quiet instruction-add" onClick={openComposer}>
                  <Icon name="plus" size={13} /> Add entry
                </button>
              )}
            </div>
            <div className="instruction-editor">
              {adding ? (
                <div className="instruction-composer">
                  <div className="instruction-composer-head">
                    <strong>New entry</strong>
                    <button className="link-btn" onClick={closeComposer}>Cancel</button>
                  </div>
                  <label className="field">
                    <span className="field-label">Key</span>
                    <input
                      className="input mono"
                      value={newKey}
                      autoFocus
                      placeholder="custom/release-notes"
                      spellCheck={false}
                      onChange={(event) => { setNewKey(event.target.value); setNewKeyError(null); }}
                      onKeyDown={(event) => { if (event.key === "Enter") addEntry(); }}
                    />
                  </label>
                  <p className="field-hint">Namespaced keys keep related instructions together.</p>
                  {newKeyError && <p className="field-error">{newKeyError}</p>}
                  <InstructionValueEditor
                    key="new-entry"
                    value={newValue}
                    label="New instruction value"
                    onChange={setNewValue}
                    onValidity={setNewValid}
                  />
                  <div className="composer-actions">
                    <button
                      className="btn btn-primary btn-small"
                      disabled={!newKey.trim() || !newValid}
                      onClick={addEntry}
                    >
                      Add entry
                    </button>
                  </div>
                </div>
              ) : selectedEntry ? (
                <>
                  <div className="instruction-field-head">
                    <span className="field-label">Key</span>
                  </div>
                  <InstructionKeyControl
                    key={`${selectedIndex}:${resetVersion}`}
                    value={selectedEntry.key}
                    existing={draft.entries.map((entry) => entry.key)}
                    onCommit={(next) => {
                      updateEntry(selectedEntry.key, { key: next });
                      setSelected(next);
                    }}
                  />
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={selectedEntry.removed}
                      onChange={(event) => updateEntry(selectedEntry.key, { removed: event.target.checked })}
                    />
                    <span>Marked removed</span>
                  </label>
                  <InstructionValueEditor
                    key={`${selectedIndex}:${resetVersion}`}
                    value={selectedEntry.value}
                    raw={selectedEntry.value_raw}
                    label={`${selectedEntry.key} value`}
                    onChange={(value) => updateEntry(selectedEntry.key, { value })}
                    onValidity={setEntryValid}
                  />
                  <button className="link-btn danger-link" onClick={deleteEntry}>
                    <Icon name="trash" size={13} /> Delete entry
                  </button>
                </>
              ) : (
                <div className="instruction-empty">
                  <p className="muted">Select an entry to edit its value, or add one from the list.</p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="field-group">
          <h3>Instruction state</h3>
          <p className="field-hint">
            <strong>Initial values</strong> are the map at the start of this epoch. <strong>Current values</strong> are
            the cached map through the last sequence. Values are usually content hashes; edit them only when repairing
            the cache.
          </p>
          {draft.state ? (
            <>
              <div className="two-col">
                <label className="field">
                  <span className="field-label">Epoch start</span>
                  <input
                    className="input mono"
                    type="number"
                    value={draft.state.epoch_start}
                    onChange={(event) => setDraft((current) => current.state ? ({ ...current, state: { ...current.state, epoch_start: Number(event.target.value) } }) : current)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Through sequence</span>
                  <input
                    className="input mono"
                    type="number"
                    value={draft.state.through_seq}
                    onChange={(event) => setDraft((current) => current.state ? ({ ...current, state: { ...current.state, through_seq: Number(event.target.value) } }) : current)}
                  />
                </label>
              </div>
              <div className="field">
                <div className="field-label-row">
                  <span className="field-label">Initial values</span>
                  <button className="link-btn" onClick={() => copyMap("current_values")}>Copy from current</button>
                </div>
                <InstructionMapEditor
                  key={`initial:${stateVersion}:${resetVersion}`}
                  value={draft.state.initial_values}
                  label="Initial instruction values"
                  onChange={(value) => setDraft((current) => current.state ? ({ ...current, state: { ...current.state, initial_values: value } }) : current)}
                  onValidity={setInitialValid}
                />
              </div>
              <div className="field">
                <div className="field-label-row">
                  <span className="field-label">Current values</span>
                  <button className="link-btn" onClick={() => copyMap("initial_values")}>Copy from initial</button>
                </div>
                <InstructionMapEditor
                  key={`current:${stateVersion}:${resetVersion}`}
                  value={draft.state.current_values}
                  label="Current instruction values"
                  onChange={(value) => setDraft((current) => current.state ? ({ ...current, state: { ...current.state, current_values: value } }) : current)}
                  onValidity={setCurrentValid}
                />
              </div>
              <div className="instruction-state-foot">
                <span className="muted small">Removing the state makes OpenCode rebuild it on the next turn.</span>
                <button className="link-btn danger-link" onClick={() => setDraft((current) => ({ ...current, state: null }))}>
                  <Icon name="trash" size={13} /> Remove state
                </button>
              </div>
            </>
          ) : (
            <div className="inline-save">
              <span className="muted">No instruction state row. OpenCode rebuilds it when needed.</span>
              <button
                className="btn btn-small"
                onClick={() => setDraft((current) => ({
                  ...current,
                  state: { epoch_start: 0, through_seq: 0, initial_values: {}, current_values: {} },
                }))}
              >
                Create state
              </button>
            </div>
          )}
        </section>
        {error && <p className="field-error">{error}</p>}
      </div>
      <footer className="drawer-foot">
        <span className="muted small">
          {!entryValid || !initialValid || !currentValid
            ? "Fix the invalid JSON before staging."
            : dirty
              ? "Memories have unstaged changes."
              : "Memories match the database."}
        </span>
        <button className="btn btn-quiet" onClick={resetDraft}>Reset</button>
        <button
          className="btn btn-primary"
          disabled={!dirty || !entryValid || !initialValid || !currentValid}
          onClick={() => {
            try {
              actions.stageInstructions(draft);
            } catch (stageError) {
              setError((stageError as Error).message);
            }
          }}
        >
          Stage memories
        </button>
      </footer>
    </>
  );
}

function InstructionKeyControl({
  value,
  existing,
  onCommit,
}: {
  value: string;
  existing: string[];
  onCommit: (next: string) => void;
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    const next = text.trim();
    if (!next) {
      setError("A key is required.");
      return;
    }
    if (next !== value && existing.includes(next)) {
      setError("That key is already used.");
      return;
    }
    setError(null);
    if (next !== value) onCommit(next);
  };

  return (
    <div className="instruction-key-field">
      <input
        className="input mono"
        value={text}
        aria-label="Instruction key"
        spellCheck={false}
        onChange={(event) => { setText(event.target.value); setError(null); }}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
      <p className="field-hint">Namespaced keys keep related instructions together.</p>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

function normalizeEmpty(field: FieldMeta, value: Json): Json {
  if (value === "") {
    if (field.key === "title" || field.key === "path" || field.key === "parent_id") return null;
  }
  return value;
}

function msToLocal(ms: number | null | undefined): string {
  if (!ms) return "";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function instructionSummary(entry: InstructionEntry): string {
  return summarizeValue(entry.value, 60);
}
