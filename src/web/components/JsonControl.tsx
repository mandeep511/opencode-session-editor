import { useState } from "react";
import type { Json } from "../../shared/types";
import { prettyJson } from "../format";

interface JsonControlProps {
  value: Json | undefined;
  raw?: string;
  label: string;
  onCommit: (value: Json) => void;
  /** Instruction values may be strings, numbers or booleans, not just objects. */
  allowScalar?: boolean;
  /** Update the parent on every valid keystroke instead of waiting for blur. */
  immediate?: boolean;
  onValidity?: (valid: boolean) => void;
  hint?: string;
}

/**
 * JSON stays available, but it stops being the only door. The editor validates
 * locally, offers Format, and can report validity to a parent composer without
 * turning every keystroke into a committed value.
 */
export function JsonControl({
  value,
  raw,
  label,
  onCommit,
  allowScalar = false,
  immediate = false,
  onValidity,
  hint,
}: JsonControlProps) {
  const [text, setText] = useState(raw ?? prettyJson(value ?? null));
  const [error, setError] = useState<string | null>(null);

  const parse = (next: string): Json | undefined => {
    try {
      const parsed = JSON.parse(next) as Json;
      if (!allowScalar && parsed !== null && typeof parsed !== "object") {
        setError("Expected a JSON object or array.");
        onValidity?.(false);
        return undefined;
      }
      setError(null);
      onValidity?.(true);
      return parsed;
    } catch (parseError) {
      setError((parseError as Error).message);
      onValidity?.(false);
      return undefined;
    }
  };

  const commit = (): void => {
    const parsed = parse(text);
    if (parsed !== undefined) onCommit(parsed);
  };

  const format = (): void => {
    const parsed = parse(text);
    if (parsed === undefined) return;
    setText(prettyJson(parsed));
    onCommit(parsed);
  };

  return (
    <div className="json-control">
      <textarea
        className="textarea textarea-code"
        rows={Math.min(14, Math.max(4, text.split("\n").length + 1))}
        value={text}
        aria-label={label}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          if (immediate) {
            const parsed = parse(event.target.value);
            if (parsed !== undefined) onCommit(parsed);
          } else {
            setError(null);
          }
        }}
        onBlur={() => {
          if (!immediate) commit();
        }}
      />
      <div className="json-meta">
        {error ? (
          <span className="field-error">{error} — not applied.</span>
        ) : (
          <span className="muted small">{raw ? "Invalid stored JSON" : allowScalar ? "Valid JSON" : "Object or array"}</span>
        )}
        <button type="button" className="link-btn" onClick={format}>
          Format
        </button>
      </div>
      {raw && <p className="field-hint">The stored value was invalid JSON. Replace it with valid JSON to repair the row.</p>}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}
