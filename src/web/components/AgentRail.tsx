import { useMemo, useState } from "react";
import type { AgentSessionRow } from "../../shared/agents";
import type { SessionListItem } from "../../shared/types";
import { useAppState } from "../store";
import { libraryActions, useLibrary } from "../library";
import { navigate } from "../nav";
import { Icon } from "../icons";
import { formatCount, relativeTime } from "../format";
import { Dropdown } from "./Dropdown";
import { SourceMark } from "./SourceMark";

const PAGE = 40;
const TREE_PAGE = 8;

interface Group {
  id: string;
  agent: AgentSessionRow["agent"];
  project: string;
  directory: string;
  sessions: AgentSessionRow[];
  updated: number;
}

function openCodeRow(session: SessionListItem): AgentSessionRow {
  return {
    key: `opencode:${session.id}`,
    agent: "opencode",
    id: session.id,
    title: session.title || "Untitled session",
    project: session.project_name || session.project_worktree.split(/[\\/]/).filter(Boolean).pop() || "OpenCode",
    directory: session.project_worktree,
    created_at: session.time_created,
    updated_at: session.time_updated,
    message_count: session.message_count,
    model: null,
    archived: Boolean(session.time_archived),
    path: "",
    preview: session.slug,
    busy: session.busy,
    editable: true,
  };
}

function groupRows(rows: AgentSessionRow[]): Group[] {
  const byProject = new Map<string, Group>();
  for (const row of rows) {
    const id = `${row.agent}:${row.project || "No project"}`;
    const existing = byProject.get(id);
    if (existing) {
      existing.sessions.push(row);
      if ((row.updated_at ?? 0) > existing.updated) existing.updated = row.updated_at ?? 0;
      continue;
    }
    byProject.set(id, {
      id,
      agent: row.agent,
      project: row.project || "No project",
      directory: row.directory,
      sessions: [row],
      updated: row.updated_at ?? 0,
    });
  }
  const groups = [...byProject.values()];
  for (const group of groups) {
    group.sessions.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
  }
  return groups.sort((a, b) => a.project.localeCompare(b.project) || a.agent.localeCompare(b.agent));
}

export function AgentRail({ mobile = false }: { mobile?: boolean }) {
  const source = useLibrary((state) => state.source);
  const sessions = useLibrary((state) => state.sessions);
  const query = useLibrary((state) => state.query);
  const loading = useLibrary((state) => state.sessionsLoading);
  const error = useLibrary((state) => state.sessionsError);
  const activeKey = useLibrary((state) => state.activeKey);
  const showSubagents = useLibrary((state) => state.showSubagents);
  const agents = useLibrary((state) => state.agents);
  const view = useLibrary((state) => state.agentView);
  const projectFilter = useLibrary((state) => state.agentProjectFilter);
  const collapsed = useLibrary((state) => state.agentCollapsed);
  const opencodeSessions = useAppState((state) => state.sessions);
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<string[]>([]);

  const baseExternal = useMemo(
    () => sessions.filter((row) => source === "all" || row.agent === source),
    [sessions, source],
  );

  const scoped = useMemo(() => {
    const external = baseExternal.filter((row) => showSubagents || !row.subagent);
    if (source === "opencode") return opencodeSessions.map(openCodeRow);
    if (source === "all") return [...external, ...opencodeSessions.map(openCodeRow)];
    return external;
  }, [baseExternal, opencodeSessions, showSubagents, source]);

  const needle = query.trim().toLowerCase();
  const filtered = useMemo(
    () => scoped.filter((row) => {
      if (!needle) return true;
      return `${row.title}\n${row.project}\n${row.directory}\n${row.preview}`.toLowerCase().includes(needle);
    }),
    [needle, scoped],
  );

  const allGroups = useMemo(() => groupRows(filtered), [filtered]);
  const groups = useMemo(
    () => projectFilter ? allGroups.filter((group) => group.id === projectFilter) : allGroups,
    [allGroups, projectFilter],
  );

  const visible = useMemo(() => {
    const rows = groups.flatMap((group) => group.sessions).sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
    return rows.slice(0, shown);
  }, [groups, shown]);
  const hidden = groups.reduce((total, group) => total + group.sessions.length, 0) - visible.length;
  const agent = agents.find((entry) => entry.id === source);
  const subagents = baseExternal.filter((row) => row.subagent).length;
  const collapsedSet = useMemo(() => new Set(collapsed), [collapsed]);
  const expandedSet = useMemo(() => new Set(expanded), [expanded]);
  const allCollapsed = allGroups.length > 0 && allGroups.every((group) => collapsedSet.has(group.id));
  const isEmptySource = source !== "all" && agent && agent.session_count === 0;
  let activeGroupId: string | null = null;
  const busyGroupIds = new Set<string>();
  for (const group of groups) {
    for (const row of group.sessions) {
      if (activeKey !== null && row.key === activeKey) activeGroupId = group.id;
      if (row.busy) busyGroupIds.add(group.id);
    }
  }

  const projectItems = useMemo(() => {
    const items = [{ value: "", label: "All projects", detail: formatCount(allGroups.length) }];
    for (const group of allGroups) {
      items.push({
        value: group.id,
        label: source === "all" ? `${group.project} · ${agentName(group.agent)}` : group.project,
        detail: formatCount(group.sessions.length),
      });
    }
    return items;
  }, [allGroups, source]);

  const open = (row: AgentSessionRow) => {
    navigate({ source: row.agent, sessionId: row.id });
  };

  return (
    <aside className={mobile ? "rail agent-rail mobile-agent-rail" : "rail agent-rail"} data-source={source} aria-label="Agent sessions">
      <div className="rail-head">
        <div className="rail-title-row">
          <h2 className="rail-title">Sessions</h2>
          <div className="rail-title-actions">
            <span className="rail-count">{formatCount(filtered.length)}</span>
            <button
              className="icon-btn"
              onClick={() => void libraryActions.refresh()}
              title="Rescan sessions"
              aria-label="Rescan sessions"
            >
              <Icon name="refresh" size={14} />
            </button>
          </div>
        </div>
        <label className="search-field">
          <Icon name="search" size={15} />
          <input
            value={query}
            onChange={(event) => { setShown(PAGE); libraryActions.setQuery(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                libraryActions.setQuery("");
              }
            }}
            placeholder={source === "all" ? "Search every agent" : `Search ${agent?.name ?? "sessions"}`}
            aria-label="Search agent sessions"
            spellCheck={false}
          />
          {query && (
            <button className="mini-btn" onClick={() => libraryActions.setQuery("")} aria-label="Clear search">
              <Icon name="x" size={13} />
            </button>
          )}
        </label>
        <div className="rail-controls">
          <Dropdown
            className="project-dropdown"
            value={projectFilter ?? ""}
            items={projectItems}
            onChange={(value) => libraryActions.setAgentProjectFilter(value || null)}
            label="Filter by project"
            icon="folder"
          />
          <div className="view-switch" role="group" aria-label="Session layout">
            <button
              type="button"
              data-active={view === "list" || undefined}
              onClick={() => libraryActions.setAgentView("list")}
              aria-pressed={view === "list"}
              title="List view"
            >
              <Icon name="list" size={15} />
              <span className="sr-only">List view</span>
            </button>
            <button
              type="button"
              data-active={view === "tree" || undefined}
              onClick={() => libraryActions.setAgentView("tree")}
              aria-pressed={view === "tree"}
              title="Project tree"
            >
              <Icon name="tree" size={15} />
              <span className="sr-only">Project tree</span>
            </button>
          </div>
        </div>
      </div>

      <div className="session-scroll">
        {loading && filtered.length === 0 && (
          <div className="rail-loading">
            {["one", "two", "three", "four", "five", "six"].map((key) => <div className="skeleton-row" key={key} />)}
          </div>
        )}

        {error && !loading && (
          <div className="rail-empty">
            <p>Could not read this agent's history.</p>
            <p className="muted">{error}</p>
            <button className="btn btn-small" onClick={() => void libraryActions.refresh()}>Try again</button>
          </div>
        )}

        {!loading && !error && filtered.length === 0 && (
          <div className="rail-empty agent-rail-empty">
            <Icon name={isEmptySource ? "folder" : "message"} size={22} />
            <h3>{query ? "No session matches that search." : isEmptySource ? `No ${agent?.name ?? ""} sessions yet.` : "Nothing here yet."}</h3>
            <p className="muted">
              {query
                ? "Try a shorter fragment, or clear the project filter."
                : isEmptySource
                  ? `Start a conversation in ${agent?.name ?? "the agent"}, then rescan.`
                  : "Open OpenCode, Claude Code, or Codex once so Recast has something to read."}
            </p>
            {isEmptySource && agent?.locations[0] && <p className="rail-path mono">{agent.locations[0].path}</p>}
          </div>
        )}

        {view === "tree" ? (
          <>
            <ul className="project-tree">
              {groups.map((group) => {
                const openGroup = !collapsedSet.has(group.id);
                const showsActive = activeGroupId === group.id;
                const visibleSessions = expandedSet.has(group.id) || showsActive
                  ? group.sessions
                  : group.sessions.slice(0, TREE_PAGE);
                const remaining = group.sessions.length - visibleSessions.length;
                const busy = busyGroupIds.has(group.id);
                const directory = group.directory;
                return (
                  <li className="tree-group" key={group.id}>
                    <button
                      type="button"
                      className="tree-project"
                      data-open={openGroup || undefined}
                      aria-expanded={openGroup}
                      onClick={() => libraryActions.toggleAgentProject(group.id)}
                      title={directory || group.project}
                    >
                      <Icon name="chevron-right" size={12} className="tree-chevron" />
                      {source === "all" && <SourceMark source={group.agent} size={16} />}
                      <Icon name="folder" size={14} className="tree-folder" />
                      <span className="tree-project-name">{group.project}</span>
                      {!openGroup && busy && (
                        <>
                          <span className="pulse" data-tone="live" aria-hidden="true" />
                          <span className="sr-only">working session inside</span>
                        </>
                      )}
                      <span className="tree-count">{formatCount(group.sessions.length)}</span>
                    </button>
                    {openGroup && (
                      <ul className="tree-sessions">
                        {visibleSessions.map((row) => {
                          const active = row.key === activeKey;
                          return (
                            <li key={row.key}>
                              <button
                                type="button"
                                className="tree-session"
                                data-active={active || undefined}
                                data-archived={row.archived || undefined}
                                aria-current={active ? "true" : undefined}
                                onClick={() => open(row)}
                                title={`${row.title || "Untitled session"} · ${row.directory || row.project} · ${relativeTime(row.updated_at ?? 0)}`}
                              >
                                <span className="tree-session-title">{row.title || "Untitled session"}</span>
                                {row.subagent && <span className="chip chip-quiet">sub</span>}
                                {row.busy && (
                                  <>
                                    <span className="pulse" data-tone="live" aria-hidden="true" />
                                    <span className="sr-only">working</span>
                                  </>
                                )}
                              </button>
                            </li>
                          );
                        })}
                        {remaining > 0 && (
                          <li>
                            <button
                              type="button"
                              className="tree-more"
                              onClick={() => setExpanded((current) => [...current, group.id])}
                            >
                              Show {formatCount(remaining)} more
                            </button>
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            {groups.length > 1 && (
              <button
                className="tree-collapse-all"
                onClick={() => libraryActions.setAllAgentProjectsCollapsed(!allCollapsed, allGroups.map((group) => group.id))}
              >
                {allCollapsed ? "Expand all projects" : "Collapse all projects"}
              </button>
            )}
          </>
        ) : (
          <ul className="session-list agent-session-list">
            {visible.map((row) => {
              const active = row.key === activeKey;
              return (
                <li key={row.key}>
                  <button
                    className="session-item agent-session-row"
                    data-active={active || undefined}
                    data-archived={row.archived || undefined}
                    data-source={row.agent}
                    aria-current={active ? "true" : undefined}
                    onClick={() => open(row)}
                    title={`${row.title} · ${row.directory || row.project}`}
                  >
                    <span className="sr-only">{agentName(row.agent)} session</span>
                    <span className="session-item-main">
                      <span className="session-title">{row.title || "Untitled session"}</span>
                      <span className="session-meta">
                        {(source === "all" || source === "opencode") && (
                          <SourceMark source={row.agent} size={15} className="agent-meta-mark" />
                        )}
                        <span className="session-project">
                          <Icon name="folder" size={10} />
                          {row.project || "No project"}
                        </span>
                        <span className="session-dot" aria-hidden="true">·</span>
                        <span className="agent-row-time">{relativeTime(row.updated_at ?? 0)}</span>
                        {row.subagent && <span className="chip chip-quiet">subagent</span>}
                        {row.busy && (
                          <span className="live-state" title="This session is working">
                            <span className="pulse" />
                            working
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="session-side">
                      <span className="session-msgs">{formatCount(row.message_count)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {hidden > 0 && (
              <li>
                <button className="tree-more agent-more" onClick={() => setShown((count) => count + PAGE)}>
                  Show {formatCount(hidden)} more
                </button>
              </li>
            )}
          </ul>
        )}
      </div>

      {subagents > 0 && (
        <div className="agent-rail-footnote">
          <label className="check-row small">
            <input
              type="checkbox"
              checked={showSubagents}
              onChange={(event) => libraryActions.setShowSubagents(event.target.checked)}
            />
            <span>Show {formatCount(subagents)} subagent run{subagents === 1 ? "" : "s"}</span>
          </label>
        </div>
      )}

      <div className="rail-foot">
        <button className="rail-foot-btn" onClick={() => libraryActions.setBackupsOpen(true)} title="Agent snapshots">
          <Icon name="layers" size={15} />
          <span>{formatCount(filtered.length)} sessions · snapshots</span>
        </button>
      </div>
    </aside>
  );
}

function agentName(agent: AgentSessionRow["agent"]): string {
  if (agent === "opencode") return "OpenCode";
  if (agent === "claude") return "Claude Code";
  return "Codex";
}
