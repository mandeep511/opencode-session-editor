import { useMemo, useState } from "react";
import type { SessionListItem } from "../../shared/types";
import { useActions, useAppState, useHasEdits } from "../store";
import { navigate } from "../nav";
import { Icon } from "../icons";
import { formatCount, formatCost, projectLabel, relativeTime } from "../format";
import { sortProjects, sortSessions } from "../sort";
import { Dropdown } from "./Dropdown";
import { SortMenu } from "./SortMenu";

interface ProjectGroup {
  id: string;
  label: string;
  path: string;
  updated: number;
  sessions: SessionListItem[];
}

const TREE_PAGE = 8;

export function Sidebar() {
  const sessions = useAppState((state) => state.sessions);
  const projects = useAppState((state) => state.projects);
  const query = useAppState((state) => state.query);
  const projectFilter = useAppState((state) => state.projectFilter);
  const view = useAppState((state) => state.view);
  const collapsedProjects = useAppState((state) => state.collapsedProjects);
  const listSort = useAppState((state) => state.listSort);
  const treeSessionSort = useAppState((state) => state.treeSessionSort);
  const treeProjectSort = useAppState((state) => state.treeProjectSort);
  const activeId = useAppState((state) => state.activeId);
  const loading = useAppState((state) => state.sessionsLoading);
  const dbPath = useAppState((state) => state.boot?.health.db_path ?? "");
  const hasEdits = useHasEdits();
  const actions = useActions();
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);

  const visible = useMemo(
    () => (projectFilter ? sessions.filter((session) => session.project_id === projectFilter) : sessions),
    [sessions, projectFilter],
  );
  const archived = useMemo(() => visible.filter((session) => session.time_archived).length, [visible]);
  const ordered = useMemo(() => sortSessions(visible, listSort), [visible, listSort]);

  // Sessions arrive newest first, so the first row of a project is also its
  // most recent activity, whatever order the rows end up in.
  const groups = useMemo(() => {
    const byProject = new Map<string, ProjectGroup>();
    for (const session of visible) {
      const existing = byProject.get(session.project_id);
      if (existing) {
        existing.sessions.push(session);
        continue;
      }
      byProject.set(session.project_id, {
        id: session.project_id,
        label: projectLabel(session.project_name, session.project_worktree),
        path: session.project_worktree,
        updated: session.time_updated,
        sessions: [session],
      });
    }
    return sortProjects(
      [...byProject.values()].map((group) => ({
        ...group,
        sessions: sortSessions(group.sessions, treeSessionSort),
      })),
      treeProjectSort,
    );
  }, [visible, treeSessionSort, treeProjectSort]);

  const collapsed = useMemo(() => new Set(collapsedProjects), [collapsedProjects]);
  const expanded = useMemo(() => new Set(expandedGroups), [expandedGroups]);
  const busyProjects = useMemo(() => {
    const ids = new Set<string>();
    for (const session of visible) if (session.busy) ids.add(session.project_id);
    return ids;
  }, [visible]);
  const activeProjectId = useMemo(
    () => visible.find((session) => session.id === activeId)?.project_id ?? null,
    [visible, activeId],
  );
  const allCollapsed = groups.length > 0 && groups.every((group) => collapsed.has(group.id));

  const projectItems = useMemo(() => {
    const items = [
      { value: "", label: "All projects", detail: formatCount(sessions.length) },
      ...projects
        .filter(({ session_count }) => session_count > 0)
        .map(({ project, session_count }) => ({
          value: project.id,
          label: projectLabel(project.name, project.worktree),
          detail: formatCount(session_count),
        })),
    ];
    if (projectFilter && !items.some((item) => item.value === projectFilter)) {
      const filtered = projects.find(({ project }) => project.id === projectFilter);
      items.push({
        value: projectFilter,
        label: filtered ? projectLabel(filtered.project.name, filtered.project.worktree) : "Filtered project",
        detail: formatCount(visible.length),
      });
    }
    return items;
  }, [projects, projectFilter, sessions.length, visible.length]);

  return (
    <aside className="rail" aria-label="Sessions">
      <div className="rail-head">
        <div className="rail-title-row">
          <h2 className="rail-title">Sessions</h2>
          <div className="rail-title-actions">
            <span className="rail-count">{formatCount(query || projectFilter ? visible.length : sessions.length)}</span>
            <SortMenu />
          </div>
        </div>
        <label className="search-field">
          <Icon name="search" size={15} />
          <input
            value={query}
            onChange={(event) => actions.setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                actions.setQuery("");
              }
            }}
            placeholder="Search title, folder, project"
            aria-label="Search sessions"
            spellCheck={false}
          />
          {query && (
            <button className="mini-btn" onClick={() => actions.setQuery("")} aria-label="Clear search">
              <Icon name="x" size={13} />
            </button>
          )}
        </label>
        <div className="rail-controls">
          <Dropdown
            className="project-dropdown"
            value={projectFilter ?? ""}
            items={projectItems}
            onChange={(value) => actions.setProjectFilter(value || null)}
            label="Filter by project"
            icon="folder"
          />
          <div className="view-switch" role="group" aria-label="Session layout">
            <button
              type="button"
              data-active={view === "list" || undefined}
              onClick={() => actions.setView("list")}
              aria-pressed={view === "list"}
              title="List view"
            >
              <Icon name="list" size={15} />
              <span className="sr-only">List view</span>
            </button>
            <button
              type="button"
              data-active={view === "tree" || undefined}
              onClick={() => actions.setView("tree")}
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
        {loading && visible.length === 0 && (
          <div className="rail-loading">
            {["one", "two", "three", "four", "five", "six"].map((row) => (
              <div className="skeleton-row" key={row} />
            ))}
          </div>
        )}
        {!loading && visible.length === 0 && (
          <div className="rail-empty">
            <p>{query ? "No session matches that search." : "No sessions yet."}</p>
            <p className="muted">
              {query
                ? "Try a shorter fragment, or clear the project filter."
                : "Start a conversation in OpenCode, then reload Recast."}
            </p>
          </div>
        )}

        {view === "tree" ? (
          <>
            <ul className="project-tree">
              {groups.map((group) => {
                const open = !collapsed.has(group.id);
                const showsActive = activeId !== null && group.id === activeProjectId;
                const visibleSessions =
                  expanded.has(group.id) || showsActive ? group.sessions : group.sessions.slice(0, TREE_PAGE);
                const hidden = group.sessions.length - visibleSessions.length;
                return (
                  <li className="tree-group" key={group.id}>
                    <button
                      type="button"
                      className="tree-project"
                      data-open={open || undefined}
                      aria-expanded={open}
                      onClick={() => actions.toggleProject(group.id)}
                      title={group.path}
                    >
                      <Icon name="chevron-right" size={12} className="tree-chevron" />
                      <Icon name="folder" size={14} className="tree-folder" />
                      <span className="tree-project-name">{group.label}</span>
                      {!open && busyProjects.has(group.id) && (
                        <>
                          <span className="pulse" data-tone="live" aria-hidden="true" />
                          <span className="sr-only">working session inside</span>
                        </>
                      )}
                      <span className="tree-count">{formatCount(group.sessions.length)}</span>
                    </button>
                    {open && (
                      <ul className="tree-sessions">
                        {visibleSessions.map((session) => (
                          <li key={session.id}>
                            <button
                              type="button"
                              className="tree-session"
                              data-active={session.id === activeId || undefined}
                              data-archived={session.time_archived ? true : undefined}
                              aria-current={session.id === activeId ? "true" : undefined}
                              onClick={() => navigate({ source: "opencode", sessionId: session.id })}
                              title={`${session.title || "Untitled session"} · ${group.path} · ${relativeTime(session.time_updated)}`}
                            >
                              <span className="tree-session-title">{session.title || "Untitled session"}</span>
                              {session.busy && (
                                <>
                                  <span className="pulse" data-tone="live" aria-hidden="true" />
                                  <span className="sr-only">working</span>
                                </>
                              )}
                              {session.id === activeId && hasEdits && (
                                <span className="stage-dot" aria-label="Staged changes" />
                              )}
                            </button>
                          </li>
                        ))}
                        {hidden > 0 && (
                          <li>
                            <button
                              type="button"
                              className="tree-more"
                              onClick={() => setExpandedGroups((current) => [...current, group.id])}
                            >
                              Show {formatCount(hidden)} more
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
                onClick={() => actions.setAllProjectsCollapsed(!allCollapsed)}
              >
                {allCollapsed ? "Expand all projects" : "Collapse all projects"}
              </button>
            )}
          </>
        ) : (
          <ul className="session-list">
            {ordered.map((session) => {
              const active = session.id === activeId;
              return (
                <li key={session.id}>
                  <button
                    className="session-item"
                    data-active={active || undefined}
                    data-archived={session.time_archived ? true : undefined}
                    aria-current={active ? "true" : undefined}
                    onClick={() => navigate({ source: "opencode", sessionId: session.id })}
                    title={`${session.title || "Untitled session"} · ${session.project_worktree}`}
                  >
                    <span className="session-item-main">
                      <span className="session-title">{session.title || "Untitled session"}</span>
                      <span className="session-meta">
                        <span className="session-project">
                          <Icon name="folder" size={10} />
                          {projectLabel(session.project_name, session.project_worktree)}
                        </span>
                        <span className="session-dot" aria-hidden="true">·</span>
                        <span>{relativeTime(session.time_updated)}</span>
                        {session.busy && (
                          <span className="live-state" title="OpenCode is working on this session">
                            <span className="pulse" />
                            working
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="session-side">
                      <span className="session-msgs">{formatCount(session.message_count)}</span>
                      {session.cost > 0 && <span className="session-cost">{formatCost(session.cost)}</span>}
                      {active && hasEdits && <span className="stage-dot" title="Staged changes" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {archived > 0 && (
          <p className="rail-note">{formatCount(archived)} archived session{archived === 1 ? "" : "s"} in this view.</p>
        )}
      </div>

      <div className="rail-foot">
        <button className="rail-foot-btn" onClick={() => actions.setSettingsOpen(true)} title={dbPath}>
          <Icon name="database" size={15} />
          <span>{dbPath.split(/[\\/]/).slice(-2).join("\\")}</span>
        </button>
      </div>
    </aside>
  );
}

