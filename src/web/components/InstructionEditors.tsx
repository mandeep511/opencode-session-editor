import { useState } from "react";
import type { Json } from "../../shared/types";
import { Icon } from "../icons";
import { prettyJson } from "../format";
import { JsonControl } from "./JsonControl";

export type InstructionValueKind = "text" | "number" | "toggle" | "json";

const VALUE_KINDS: InstructionValueKind[] = ["text", "number", "toggle", "json"];

const KIND_LABEL: Record<InstructionValueKind, string> = {
  text: "Text",
  number: "Number",
  toggle: "Toggle",
  json: "JSON",
};

function kindOf(value: Json | null | undefined): InstructionValueKind {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "toggle";
  if (value !== null && typeof value === "object") return "json";
  return "text";
}

function textOf(value: Json | null | undefined): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined || typeof value === "object") return "";
  return String(value);
}

function numberTextOf(value: Json | null | undefined): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return value;
  return "0";
}

function jsonOf(value: Json | null | undefined): Json {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    if (value.trim() === "") return {};
    try {
      return JSON.parse(value) as Json;
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * A type-aware editor for an instruction value. Most values are text (often a
 * content hash), but the row format allows scalars and structures. Choosing a
 * type converts the current value instead of making the user rewrite JSON.
 */
export function InstructionValueEditor({
  value,
  raw,
  label,
  onChange,
  onValidity,
}: {
  value: Json | null | undefined;
  raw?: string;
  label: string;
  onChange: (value: Json) => void;
  onValidity?: (valid: boolean) => void;
}) {
  const [kind, setKind] = useState<InstructionValueKind>(() => (raw ? "json" : kindOf(value)));
  const [text, setText] = useState(() => textOf(value));
  const [numberText, setNumberText] = useState(() => numberTextOf(value));
  const [toggle, setToggle] = useState(() => (typeof value === "boolean" ? value : true));

  const switchKind = (next: InstructionValueKind): void => {
    if (next === kind) return;
    setKind(next);
    onValidity?.(true);
    if (next === "text") {
      const nextText =
        typeof value === "string"
          ? value
          : value === null || value === undefined
            ? ""
            : typeof value === "object"
              ? prettyJson(value)
              : String(value);
      setText(nextText);
      onChange(nextText);
    } else if (next === "number") {
      const parsed = Number(numberTextOf(value));
      const nextNumber = Number.isFinite(parsed) ? parsed : 0;
      setNumberText(String(nextNumber));
      onChange(nextNumber);
    } else if (next === "toggle") {
      const nextToggle = typeof value === "boolean" ? value : true;
      setToggle(nextToggle);
      onChange(nextToggle);
    } else {
      onChange(jsonOf(value));
    }
  };

  return (
    <div className="value-editor">
      <div className="value-head">
        <span className="field-label">Value</span>
        <div className="value-switch" role="group" aria-label={`${label} type`}>
          {VALUE_KINDS.map((entry) => (
            <button
              key={entry}
              type="button"
              data-active={kind === entry || undefined}
              aria-pressed={kind === entry}
              onClick={() => switchKind(entry)}
            >
              {KIND_LABEL[entry]}
            </button>
          ))}
        </div>
      </div>

      {kind === "text" && (
        <textarea
          className="textarea textarea-code"
          rows={3}
          value={text}
          aria-label={label}
          spellCheck={false}
          placeholder="Text, a content hash, or a short note"
          onChange={(event) => {
            setText(event.target.value);
            onChange(event.target.value);
          }}
        />
      )}

      {kind === "number" && (
        <input
          className="input mono"
          type="number"
          value={numberText}
          aria-label={label}
          onChange={(event) => {
            setNumberText(event.target.value);
            const parsed = Number(event.target.value);
            if (event.target.value !== "" && Number.isFinite(parsed)) onChange(parsed);
          }}
          onBlur={() => {
            if (numberText === "") {
              setNumberText("0");
              onChange(0);
            }
          }}
        />
      )}

      {kind === "toggle" && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={toggle}
            onChange={(event) => {
              setToggle(event.target.checked);
              onChange(event.target.checked);
            }}
          />
          <span>{toggle ? "True" : "False"}</span>
        </label>
      )}

      {kind === "json" && (
        <JsonControl
          value={value}
          raw={raw}
          label={label}
          allowScalar
          immediate
          onCommit={onChange}
          onValidity={onValidity}
        />
      )}

      {kind !== "json" && (
        <div className="value-meta">
          <span className="muted small">
            {kind === "text"
              ? `${text.length} character${text.length === 1 ? "" : "s"}`
              : kind === "number"
                ? "Stored as a number"
                : "Stored as true or false"}
          </span>
        </div>
      )}
    </div>
  );
}

function isFlatStringMap(value: Json | null | undefined): value is Record<string, string> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

/**
 * The instruction state is a flat map of key to content hash. A two-column
 * table is the honest representation; JSON is still one click away for maps
 * that hold something richer than text.
 */
export function InstructionMapEditor({
  value,
  label,
  onChange,
  onValidity,
}: {
  value: Json;
  label: string;
  onChange: (value: Json) => void;
  onValidity?: (valid: boolean) => void;
}) {
  const flat = isFlatStringMap(value);
  const [mode, setMode] = useState<"table" | "json">(flat ? "table" : "json");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const map = flat ? value : {};
  const rows = flat ? Object.entries(map) : [];

  const add = (): void => {
    const key = newKey.trim();
    if (!key) {
      setError("Give the value a key.");
      return;
    }
    if (key in map) {
      setError("That key already exists.");
      return;
    }
    setError(null);
    onChange({ ...map, [key]: newValue });
    setNewKey("");
    setNewValue("");
  };

  if (mode === "json" || !flat) {
    return (
      <div className="map-editor">
        <div className="map-mode">
          <div className="value-switch" role="group" aria-label={`${label} view`}>
            <button
              type="button"
              disabled={!flat}
              aria-pressed={false}
              onClick={() => { setMode("table"); onValidity?.(true); }}
            >
              Table
            </button>
            <button type="button" data-active aria-pressed onClick={() => setMode("json")}>
              JSON
            </button>
          </div>
          {!flat && <span className="map-hint">Contains non-text values, so this map is shown as JSON.</span>}
        </div>
        <JsonControl value={value} label={label} immediate onCommit={onChange} onValidity={onValidity} />
      </div>
    );
  }

  return (
    <div className="map-editor">
      <div className="map-mode">
        <div className="value-switch" role="group" aria-label={`${label} view`}>
          <button
            type="button"
            data-active
            aria-pressed
            onClick={() => { setMode("table"); onValidity?.(true); }}
          >
            Table
          </button>
          <button type="button" aria-pressed={false} onClick={() => setMode("json")}>
            JSON
          </button>
        </div>
        <span className="map-hint">{rows.length} key{rows.length === 1 ? "" : "s"}</span>
      </div>

      <div className="map-head">
        <span>Key</span>
        <span>Value</span>
        <span />
      </div>
      {rows.map(([key, entryValue]) => (
        <div className="map-row" key={key}>
          <code className="map-key" title={key}>{key}</code>
          <input
            className="input mono"
            value={entryValue}
            title={entryValue}
            aria-label={`${key} value`}
            spellCheck={false}
            onChange={(event) => onChange({ ...map, [key]: event.target.value })}
          />
          <button
            type="button"
            className="icon-btn danger-hover"
            aria-label={`Remove ${key}`}
            onClick={() => {
              const next = { ...map };
              delete next[key];
              onChange(next);
            }}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}

      <div className="map-add">
        <input
          className="input mono"
          value={newKey}
          placeholder="custom/key"
          aria-label="New key"
          spellCheck={false}
          onChange={(event) => { setNewKey(event.target.value); setError(null); }}
          onKeyDown={(event) => { if (event.key === "Enter") add(); }}
        />
        <input
          className="input mono"
          value={newValue}
          placeholder="value"
          aria-label="New value"
          spellCheck={false}
          onChange={(event) => setNewValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") add(); }}
        />
        <button type="button" className="btn btn-small btn-quiet" onClick={add} disabled={!newKey.trim()}>
          <Icon name="plus" size={12} /> Add
        </button>
      </div>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

export function instructionJsonPreview(value: Json | null | undefined): string {
  if (value === null || value === undefined) return "empty";
  if (typeof value === "string") return value.trim() ? value : "empty";
  return prettyJson(value);
}
