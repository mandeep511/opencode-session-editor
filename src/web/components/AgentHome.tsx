import { Icon } from "../icons";
import { formatCount, relativeTime } from "../format";
import { useLibrary } from "../library";
import { navigate } from "../nav";
import { shortcut } from "../media";
import { useAppState } from "../store";
import { SourceMark } from "./SourceMark";

/**
 * The centre pane when no session is open. This is a work surface, not a
 * landing page: one sentence, one action, and the facts that help when a source
 * is missing.
 */
export function AgentHome({ mobile = false }: { mobile?: boolean }) {
  const source = useLibrary((state) => state.source);
  const agents = useLibrary((state) => state.agents);
  const sessions = useLibrary((state) => state.sessions);
  const loading = useLibrary((state) => state.sessionsLoading || state.agentsLoading);
  const opencode = useAppState((state) => state.sessions);
  const agent = agents.find((entry) => entry.id === source);
  const mainSessions = sessions.filter((row) => !row.subagent);
  const total = source === "all"
    ? mainSessions.length + opencode.length
    : source === "opencode"
      ? opencode.length
      : mainSessions.filter((row) => row.agent === source).length;

  const visible = source === "all"
    ? agents.filter((entry) => entry.status !== "missing")
    : agent && agent.status !== "missing" ? [agent] : [];

  return (
    <div className={mobile ? "agent-empty mobile-agent-empty" : "agent-empty"}>
      <div className="agent-empty-inner">
        <SourceMark source={source} size={44} />
        <p className="agent-empty-eyebrow">
          {source === "all" ? "All agents" : agent?.name ?? "Agent"}
        </p>
        <h1>{loading && total === 0 ? "Reading local stores…" : total === 0 ? "No sessions found yet." : "Choose a session."}</h1>
        <p className="agent-empty-copy">
          {loading && total === 0
            ? "One moment while Recast opens the agent directories."
            : total === 0
              ? source === "all"
                ? "Open OpenCode, Claude Code, or Codex once, then rescan."
                : `Open ${agent?.name ?? "the agent"} once, then rescan.`
              : `The list on the left is grouped by project. Search, switch sources, or use ${shortcut("K")}.`}
        </p>

        {total === 0 && visible.length > 0 && (
          <ul className="agent-empty-sources">
            {visible.map((entry) => (
              <li key={entry.id}>
                <button onClick={() => navigate({ source: entry.id, sessionId: null })}>
                  <SourceMark source={entry.id} size={20} />
                  <span>{entry.name}</span>
                  <span className="muted">{formatCount(entry.session_count)}</span>
                  {entry.last_activity && <span className="agent-empty-time">{relativeTime(entry.last_activity)}</span>}
                  <Icon name="chevron-right" size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}

        {source !== "all" && agent && agent.status !== "missing" && (
          <p className="agent-empty-path mono">{agent.locations[0]?.path}</p>
        )}
      </div>
    </div>
  );
}
