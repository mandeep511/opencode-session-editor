import { useState } from "react";
import { useAppState } from "../store";
import { navigate } from "../nav";
import { Icon } from "../icons";
import { formatCount, relativeTime } from "../format";

/**
 * Subagent runs belong to the chat that spawned them, not the session rail.
 * A parent chat gets one quiet strip with its child runs; a child chat gets a
 * way back to the parent. Everything stays one click from the transcript.
 */
export function SubagentStrip() {
  const manifest = useAppState((state) => state.manifest);
  const [open, setOpen] = useState(false);
  if (!manifest) return null;

  const parent = manifest.parent_session ?? null;
  const subagents = Array.isArray(manifest.subagents) ? manifest.subagents : [];
  if (!parent && subagents.length === 0) return null;

  const ordered = [...subagents].sort((a, b) => b.time_updated - a.time_updated);
  const running = subagents.filter((entry) => entry.busy).length;

  return (
    <div className="subagent-strip">
      <div className="subagent-strip-inner">
        {parent && (
          <button
            type="button"
            className="subagent-parent-link"
            onClick={() => navigate({ source: "opencode", sessionId: parent.id })}
            title="Open the parent session"
          >
            <Icon name="chevron-left" size={14} />
            <span className="subagent-strip-label">Subagent of</span>
            <span className="subagent-strip-title">{parent.title || parent.slug}</span>
            <span className="subagent-strip-go">
              Open parent chat <Icon name="arrow-right" size={12} />
            </span>
          </button>
        )}
        {subagents.length > 0 && (
          <>
            <button
              type="button"
              className="subagent-toggle"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              <Icon name="layers" size={14} />
              <span className="subagent-strip-label">Subagents</span>
              <span className="subagent-count">{formatCount(subagents.length)}</span>
              {running > 0 && (
                <>
                  <span className="pulse" data-tone="live" aria-hidden="true" />
                  <span className="subagent-running">{running} working</span>
                </>
              )}
              <span className="subagent-strip-toggle">{open ? "Hide" : "Show"}</span>
              <Icon
                name="chevron-down"
                size={13}
                style={{ transform: open ? "rotate(180deg)" : undefined }}
              />
            </button>
            {open && (
              <ul className="subagent-list">
                {ordered.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="subagent-row"
                      onClick={() => navigate({ source: "opencode", sessionId: entry.id })}
                      title={entry.title || entry.slug}
                    >
                      <span className="subagent-row-main">
                        <span className="subagent-row-title">{entry.title || entry.slug || "Untitled subagent"}</span>
                        <span className="subagent-row-meta">
                          {entry.agent && <span className="subagent-agent">{entry.agent}</span>}
                          <span>{formatCount(entry.message_count)} messages</span>
                          <span className="session-dot" aria-hidden="true">·</span>
                          <span>{relativeTime(entry.time_updated)}</span>
                          {entry.busy && (
                            <span className="live-state">
                              <span className="pulse" />
                              working
                            </span>
                          )}
                        </span>
                      </span>
                      <Icon name="chevron-right" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
