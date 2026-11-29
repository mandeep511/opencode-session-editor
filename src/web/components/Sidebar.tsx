import { useMemo } from "react";
import { useActions, useAppState, useHasEdits } from "../store";
import { Icon } from "../icons";
import { formatCount, formatCost, relativeTime, truncate } from "../format";

export function Sidebar() {
  const sessions = useAppState((state) => state.sessions);
  const projects = useAppState((state) => state.projects);
  const query = useAppState((state) => state.query);
  const projectFilter = useAppState((state) => state.projectFilter);
  const activeId = useAppState((state) => state.activeId);
  const loading = useAppState((state) => state.sessionsLoading);
  const dbPath = useAppState((state) => state.boot?.health.db_path ?? "");
  const hasEdits = useHasEdits();
  const actions = useActions();

  const visible = useMemo(
    () => (projectFilter ? sessions.filter((session) => session.project_id === projectFilter) : sessions),
    [sessions, projectFilter],
  );
  const archived = useMemo(() => visible.filter((session) => session.time_archived).length, [visible]);

  return (
    <aside className="rail" aria-label="Sessions">
      <div className="rail-head">
        <div className="rail-title-row">
          <h2 className="rail-title">Sessions</h2>
          <span className="rail-count">{formatCount(sessions.length)}</span>
        </div>
        <label className="search-field">
          <Icon name="search" size={15} />
          <input
            value={query}
            onChange={(event) => actions.setQuery(event.target.value)}
            placeholder="Search title, slug, folder"
            aria-label="Search sessions"
            spellCheck={false}
          />
          {query && (
            <button className="mini-btn" onClick={() => actions.setQuery("")} aria-label="Clear search">
              <Icon name="x" size={13} />
            </button>
          )}
        </label>
        <div className="project-filter">
          <label className="select-wrap">
            <Icon name="folder" size={14} />
            <select
              value={projectFilter ?? ""}
              onChange={(event) => actions.setProjectFilter(event.target.value || null)}
              aria-label="Filter by project"
            >
              <option value="">All projects</option>
              {projects.map(({ project, session_count }) => (
                <option key={project.id} value={project.id}>
                  {project.name || project.worktree} ({session_count})
                </option>
              ))}
            </select>
            <Icon name="chevron-down" size={13} />
          </label>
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
        <ul className="session-list">
          {visible.map((session) => {
            const active = session.id === activeId;
            return (
              <li key={session.id}>
                <button
                  className="session-item"
                  data-active={active || undefined}
                  data-archived={session.time_archived ? true : undefined}
                  onClick={() => actions.selectSession(session.id)}
                >
                  <span className="session-item-main">
                    <span className="session-title">{session.title || "Untitled session"}</span>
                    <span className="session-meta">
                      <span className="session-project">{session.project_name || session.project_worktree}</span>
                      <span className="session-dot" aria-hidden="true">·</span>
                      <span>{relativeTime(session.time_updated)}</span>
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
        {archived > 0 && (
          <p className="rail-note">{formatCount(archived)} archived session{archived === 1 ? "" : "s"} in this view.</p>
        )}
      </div>

      <div className="rail-foot">
        <button className="rail-foot-btn" onClick={() => actions.setSettingsOpen(true)} title={dbPath}>
          <Icon name="database" size={15} />
          <span>{truncate(dbPath.split(/[\\/]/).slice(-2).join("\\"), 28)}</span>
        </button>
      </div>
    </aside>
  );
}
