import { useState } from "react";
import { Icon, RecastMark } from "../icons";

/**
 * Clears saved route, filters, and view choices, then reloads into the session
 * list. The database is untouched; this only repairs persisted browser state.
 */
export function resetSavedView(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("recast-") && key !== "recast-theme") window.localStorage.removeItem(key);
    }
  } catch {
    // Storage may be blocked; reloading still helps.
  }
  window.location.assign("/");
}

/** Hard fallback used when the app shell itself cannot render. */
export function goHomeFromCrash(): void {
  try {
    window.localStorage.removeItem("recast-route");
    window.localStorage.removeItem("recast-agent-last");
  } catch {
    // Storage may be blocked; the root route still renders.
  }
  window.location.assign("/");
}

interface CrashFallbackProps {
  error: Error;
  scope: "app" | "session";
  onRetry: () => void;
  onHome: () => void;
  retryLabel?: string;
}

/**
 * Recovery sheet for an ErrorBoundary. It says plainly what is safe (the
 * database), what reloading clears (staged edits in this tab), and gives a
 * copyable error report for a bug report.
 */
export function CrashFallback({ error, scope, onRetry, onHome, retryLabel }: CrashFallbackProps) {
  const [copied, setCopied] = useState(false);
  const title = scope === "app" ? "Recast hit an unexpected error." : "This view could not be drawn.";
  const retry = retryLabel ?? (scope === "session" ? "Reload session" : "Reload Recast");

  const copy = (): void => {
    const report = [
      `${error.name}: ${error.message}`,
      error.stack ?? "",
      "",
      `Scope: ${scope}`,
      `URL: ${window.location.href}`,
      `Time: ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
    ].join("\n");
    void navigator.clipboard
      .writeText(report)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      })
      .catch(() => {
        // Clipboard permission is optional; the details disclosure stays open.
      });
  };

  return (
    <div className={scope === "app" ? "crash-shell crash-shell-app" : "crash-shell crash-shell-session"}>
      <div className="crash-panel" role="alert">
        <div className="crash-head">
          <span className="crash-mark" aria-hidden="true">
            {scope === "app" ? <RecastMark size={24} /> : <Icon name="alert" size={20} />}
          </span>
          <div>
            <p className="crash-eyebrow">{scope === "app" ? "Recast" : "Session view"}</p>
            <h1>{title}</h1>
          </div>
        </div>
        <p className="crash-copy">
          Your database was not changed. Staged edits live only in this tab, so reloading clears them.
          {scope === "session" ? " The rest of Recast is still available." : ""}
        </p>
        <div className="crash-actions">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            {retry}
          </button>
          <button type="button" className="btn" onClick={onHome}>
            Back to sessions
          </button>
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            Reload app
          </button>
          <button type="button" className="link-btn" onClick={copy}>
            {copied ? "Copied" : "Copy error details"}
          </button>
          <button
            type="button"
            className="link-btn"
            onClick={resetSavedView}
            title="Clears saved route, filters, and view choices, then reloads. Nothing in your database is changed."
          >
            Reset saved view
          </button>
        </div>
        <details className="crash-details">
          <summary>Error details</summary>
          <pre>{`${error.name}: ${error.message}${error.stack ? `\n\n${error.stack}` : ""}`}</pre>
        </details>
      </div>
    </div>
  );
}
