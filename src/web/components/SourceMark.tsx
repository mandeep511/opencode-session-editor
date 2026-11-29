import type { AgentSource } from "../../shared/agents";

interface SourceMarkProps {
  source: AgentSource;
  size?: number;
  className?: string;
}

/**
 * A quiet typographic mark instead of a third-party logo. The source colour is
 * a low-chroma identity token, never a second interface accent.
 */
export function SourceMark({ source, size = 22, className }: SourceMarkProps) {
  const style = { width: size, height: size } as const;
  return (
    <span
      className={className ? `source-mark ${className}` : "source-mark"}
      data-source={source}
      style={style}
      aria-hidden="true"
    >
      {source === "all" ? (
        <span className="source-dots">
          <span />
          <span />
          <span />
        </span>
      ) : (
        <span className="source-letters">
          {source === "opencode" ? "OC" : source === "claude" ? "CC" : "CX"}
        </span>
      )}
    </span>
  );
}
