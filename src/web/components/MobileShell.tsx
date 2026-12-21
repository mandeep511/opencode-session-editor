import { useState } from "react";
import type { Issue } from "../../shared/types";
import { useActions, useAppState, useHasEdits } from "../store";
import { back as navBack, navigate, useNavigation } from "../nav";
import { Icon, RecastMark } from "../icons";
import { formatCount, formatCost, projectLabel, relativeTime, truncate } from "../format";
import { Transcript } from "./Transcript";
import { Inspector } from "./Inspector";
import { Menu } from "./Menu";
import { SourcePicker } from "./SourcePicker";
import { ErrorBoundary } from "./ErrorBoundary";
import { CrashFallback } from "./CrashFallback";

const NO_ISSUES: Issue[] = [];
const SKELETON_ROWS = ["first", "second", "third", "fourth", "fifth"] as const;

export function MobileShell() {
  const activeId = useAppState((state) => state.activeId);
  const manifest = useAppState((state) => state.manifest);
  const inspectorOpen = useAppState((state) => state.inspectorOpen);
  const actions = useActions();

  if (!activeId || !manifest) return <MobileHome />;

  return (
    <div className="mobile-shell">
      <MobileSessionBar />
      <ErrorBoundary
        key={activeId}
        label="mobile session view"
        fallback={(error, reset) => (
          <CrashFallback
            scope="session"
            error={error}
            onRetry={() => {
              reset();
              void actions.reloadSession(false);
            }}
            onHome={() => {
              actions.discardAndGoHome();
              navigate({ source: "opencode", sessionId: null });
            }}
          />
        )}
      >
        <Transcript variant="mobile" />
      </ErrorBoundary>
      <MobileDock />
      {inspectorOpen && (
        <>
          <button className="mobile-sheet-scrim" aria-label="Close panel" onClick={actions.closeInspector} />
          <div className="mobile-sheet">
            <Inspector onClose={actions.closeInspector} variant="sheet" />
          </div>
        </>
      )}
    </div>
  );
}

function MobileHome() {
  const sessions = useAppState((state) => state.sessions);
  const projects = useAppState((state) => state.projects);
  const query = useAppState((state) => state.query);
  const projectFilter = useAppState((state) => state.projectFilter);
  const loading = useAppState((state) => state.sessionsLoading);
  const actions = useActions();
  const navIndex = useNavigation((state) => state.index);
  const visible = projectFilter ? sessions.filter((session) => session.project_id === projectFilter) : sessions;

  return (
    <div className="mobile-home">
      <header className="mobile-home-head">
        <div className="mobile-head-start">
          {navIndex > 0 && (
            <button className="mobile-back mobile-home-back" onClick={navBack} aria-label="Back">
              <Icon name="chevron-left" size={19} />
            </button>
          )}
          <div className="mobile-brand">
            <span className="brand-mark"><RecastMark size={24} /></span>
            <span className="brand-name">Recast</span>
          </div>
        </div>
        <SourcePicker />
      </header>

      <div className="mobile-home-title">
        <h1>Sessions</h1>
        <span>{formatCount(sessions.length)}</span>
      </div>

      <label className="mobile-search">
        <Icon name="search" size={17} />
        <input
          value={query}
          onChange={(event) => actions.setQuery(event.target.value)}
          placeholder="Search title, folder, project"
          aria-label="Search sessions"
          spellCheck={false}
        />
        {query && (
          <button className="mini-btn" onClick={() => actions.setQuery("")} aria-label="Clear search">
            <Icon name="x" size={14} />
          </button>
        )}
      </label>

      <div className="mobile-chips" aria-label="Filter by project">
        <button data-active={projectFilter === null || undefined} onClick={() => actions.setProjectFilter(null)}>
          All
        </button>
        {projects.map(({ project, session_count }) => (
          <button
            key={project.id}
            data-active={projectFilter === project.id || undefined}
            onClick={() => actions.setProjectFilter(project.id)}
          >
            {truncate(projectLabel(project.name, project.worktree), 18)}
            <span>{session_count}</span>
          </button>
        ))}
      </div>

      <div className="mobile-session-list">
        {loading && visible.length === 0 && (
          <div className="mobile-skeletons">
            {SKELETON_ROWS.map((row) => <div className="skeleton-row" key={row} />)}
          </div>
        )}
        {!loading && visible.length === 0 && (
          <div className="mobile-empty">
            <Icon name="message" size={22} />
            <h2>{query ? "No match" : "No sessions yet"}</h2>
            <p>{query ? "Try a shorter fragment or a different project." : "Start a conversation in OpenCode, then reopen Recast."}</p>
          </div>
        )}
        {visible.map((session) => (
          <button
            key={session.id}
            className="mobile-session"
            data-archived={session.time_archived ? true : undefined}
            onClick={() => navigate({ source: "opencode", sessionId: session.id })}
          >
            <span className="mobile-session-top">
              <span className="mobile-session-title">{session.title || "Untitled session"}</span>
              <span className="mobile-session-time">{relativeTime(session.time_updated)}</span>
            </span>
            <span className="mobile-session-meta">
              <span>{projectLabel(session.project_name, session.project_worktree)}</span>
              <span className="session-dot" aria-hidden="true">·</span>
              <span>{formatCount(session.message_count)} {session.message_count === 1 ? "message" : "messages"}</span>
              {session.cost > 0 && <span>{formatCost(session.cost)}</span>}
              {session.busy && (
                <span className="live-state" title="OpenCode is working on this session">
                  <span className="pulse" />
                  working
                </span>
              )}
            </span>
            <span className="mobile-session-arrow"><Icon name="chevron-right" size={15} /></span>
          </button>
        ))}
      </div>

      <div className="mobile-home-foot">
        <button onClick={() => actions.setBackupsOpen(true)}><Icon name="layers" size={16} /> Snapshots</button>
        <button onClick={() => actions.setSettingsOpen(true)}><Icon name="sliders" size={16} /> Settings</button>
      </div>
    </div>
  );
}

function MobileSessionBar() {
  const manifest = useAppState((state) => state.manifest)!;
  const activity = useAppState((state) => state.activity);
  const titleEdit = useAppState((state) =>
    Object.prototype.hasOwnProperty.call(state.edits.session, "title")
      ? (state.edits.session.title as string | null)
      : undefined,
  );
  const hasEdits = useHasEdits();
  const actions = useActions();
  const theme = useAppState((state) => state.theme);
  const currentTitle = titleEdit === undefined ? manifest.session.title : titleEdit;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(currentTitle ?? "");
  const navIndex = useNavigation((state) => state.index);

  const back = () => {
    if (navIndex > 0) navBack();
    else navigate({ source: "opencode", sessionId: null });
  };

  const save = () => {
    actions.stageSession("title", value.trim() ? value : null);
    setEditing(false);
  };

  return (
    <header className="mobile-bar">
      <div className="mobile-bar-row">
        <button className="mobile-back" onClick={back} aria-label="Back to sessions">
          <Icon name="chevron-left" size={20} />
        </button>
        {editing ? (
          <input
            className="mobile-title-input"
            value={value}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
              if (event.key === "Escape") { setValue(currentTitle ?? ""); setEditing(false); }
            }}
            aria-label="Session title"
          />
        ) : (
          <button
            className="mobile-title"
            onClick={() => { setValue(currentTitle ?? ""); setEditing(true); }}
          >
            <span>{currentTitle || "Untitled session"}</span>
            {hasEdits && <span className="stage-dot" aria-label="Staged changes" />}
          </button>
        )}
        <Menu className="mobile-menu" label="Session actions" iconSize={18}>
          {(close) => (
            <>
              <button role="menuitem" onClick={() => { close(); actions.setFields("session"); }}><Icon name="sliders" size={14} /> Session fields</button>
              <button role="menuitem" onClick={() => { close(); actions.setFields("project"); }}><Icon name="folder" size={14} /> Project fields</button>
              <button role="menuitem" onClick={() => { close(); actions.setFields("instructions"); }}><Icon name="book" size={14} /> Memories</button>
              <button role="menuitem" onClick={() => { close(); void actions.reloadSession(true); }}><Icon name="refresh" size={14} /> Reload session</button>
              <button role="menuitem" onClick={() => { close(); actions.toggleTheme(); }}><Icon name={theme === "light" ? "moon" : "sun"} size={14} /> {theme === "light" ? "Dark theme" : "Light theme"}</button>
              <button role="menuitem" onClick={() => { close(); actions.setBackupsOpen(true); }}><Icon name="layers" size={14} /> Snapshots</button>
              <button role="menuitem" onClick={() => { close(); actions.setSettingsOpen(true); }}><Icon name="sliders" size={14} /> Settings</button>
            </>
          )}
        </Menu>
      </div>
      <div className="mobile-bar-meta">
        <span>{projectLabel(manifest.project.name, manifest.project.worktree)}</span>
        <span aria-hidden="true">·</span>
        <span>{formatCount(manifest.counts.messages)} messages</span>
        {(activity?.busy ?? manifest.busy) && (
          <>
            <span aria-hidden="true">·</span>
            <span className="live-state" title="OpenCode is working on this session">
              <span className="pulse" />
              working
            </span>
          </>
        )}
      </div>
    </header>
  );
}

function MobileDock() {
  const hasEdits = useHasEdits();
  const issues = useAppState((state) =>
    state.validation ? state.validation.issues : state.manifest ? state.manifest.issues : NO_ISSUES,
  );
  const changes = useAppState((state) => state.validation?.diff.total ?? 0);
  const actions = useActions();
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;

  return (
    <nav className="mobile-dock" aria-label="Session actions">
      <button onClick={() => actions.setFields("session")}>
        <Icon name="sliders" size={18} />
        <span>Fields</span>
      </button>
      <button
        className="mobile-dock-primary"
        data-tone={errors > 0 ? "danger" : warnings > 0 ? "warn" : undefined}
        onClick={() => actions.openInspector(hasEdits ? "changes" : "checks")}
      >
        {hasEdits ? (
          <span className="mobile-dock-count">{formatCount(changes)}</span>
        ) : errors + warnings > 0 ? (
          <span className="mobile-dock-count">{errors + warnings}</span>
        ) : (
          <Icon name="check" size={15} />
        )}
        <span>{hasEdits ? "Review" : "Checks"}</span>
      </button>
      <button onClick={() => actions.openInspector("history")}>
        <Icon name="clock" size={18} />
        <span>History</span>
      </button>
    </nav>
  );
}
