import type { AgentSource } from "../../shared/agents";
import { BrandGlyph } from "./BrandGlyph";

interface SourceMarkProps {
  source: AgentSource;
  size?: number;
  className?: string;
}

/**
 * A small app-style tile. Agent marks use the published brand symbol; "all"
 * shows the three sources together instead of an unexplained ellipsis.
 */
export function SourceMark({ source, size = 22, className }: SourceMarkProps) {
  const style = { width: size, height: size } as const;
  const glyphSize = Math.max(8, Math.round(size * 0.72));
  const clusterSize = Math.max(6, Math.round(size * 0.38));
  return (
    <span
      className={className ? `source-mark ${className}` : "source-mark"}
      data-source={source}
      style={style}
      aria-hidden="true"
    >
      {source === "all" ? (
        <span className="source-cluster" style={{ gap: Math.max(1, Math.round(size * 0.035)) }}>
          <BrandGlyph source="opencode" size={clusterSize} />
          <BrandGlyph source="claude" size={clusterSize} />
          <BrandGlyph source="codex" size={clusterSize} />
        </span>
      ) : (
        <BrandGlyph source={source} size={glyphSize} />
      )}
    </span>
  );
}
