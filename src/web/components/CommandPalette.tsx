import { useMemo, useRef, useState } from "react";
import { useActions, useAppState, useHasEdits } from "../store";
import { Icon, type IconName } from "../icons";
import { relativeTime, projectLabel, truncate } from "../format";
import { shortcut } from "../media";

interface Command {
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
}

export function CommandPalette() {
  const sessions = useAppState((state) => state.sessions);
  const pastLength = useAppState((state) => state.past.length);
  const futureLength = useAppState((state) => state.future.length);
  const theme = useAppState((state) => state.theme);
  const hasEdits = useHasEdits();
  const actions = useActions();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const commands = useMemo<Command[]>(() => {
    const close = () => actions.setPaletteOpen(false);
    return [
      { id: "apply", label: "Review and apply staged changes", hint: shortcut("S"), icon: "git-commit", run: () => { close(); actions.openApply(); }, disabled: !hasEdits },
      { id: "reload", label: "Reload this session from the database", icon: "refresh", run: () => { close(); void actions.reloadSession(true); } },
      { id: "undo", label: "Undo last staged edit", hint: shortcut("Z"), icon: "undo", run: () => { close(); actions.undo(); }, disabled: pastLength === 0 },
      { id: "redo", label: "Redo staged edit", hint: shortcut("Shift+Z"), icon: "redo", run: () => { close(); actions.redo(); }, disabled: futureLength === 0 },
      { id: "session-fields", label: "Edit session fields", icon: "sliders", run: () => { close(); actions.setFields("session"); } },
      { id: "project-fields", label: "Edit project fields and folders", icon: "folder", run: () => { close(); actions.setFields("project"); } },
      { id: "memories", label: "Edit memories and instructions", icon: "book", run: () => { close(); actions.setFields("instructions"); } },
      { id: "history", label: "Open commit history", icon: "clock", run: () => { close(); actions.setTab("history"); } },
      { id: "snapshots", label: "Open snapshots", hint: shortcut("B"), icon: "layers", run: () => { close(); actions.setBackupsOpen(true); } },
      { id: "snapshot-now", label: "Create a database snapshot now", icon: "download", run: () => { close(); void actions.createBackup(); } },
      { id: "settings", label: "Open settings", icon: "sliders", run: () => { close(); actions.setSettingsOpen(true); } },
      { id: "theme", label: `Switch to ${theme === "light" ? "dark" : "light"} theme`, icon: theme === "light" ? "moon" : "sun", run: () => { close(); actions.toggleTheme(); } },
    ];
  }, [actions, hasEdits, pastLength, futureLength, theme]);

  const filteredCommands = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter((command) => command.label.toLowerCase().includes(needle));
  }, [commands, query]);

  const filteredSessions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle
      ? sessions.filter((session) =>
          `${session.title ?? ""} ${session.slug} ${session.directory} ${session.project_name ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : sessions;
    return list.slice(0, 8);
  }, [query, sessions]);

  const rows = [
    ...filteredCommands.map((command) => ({ type: "command" as const, command })),
    ...filteredSessions.map((session) => ({ type: "session" as const, session })),
  ];

  const runAt = (position: number) => {
    const row = rows[position];
    if (!row) return;
    if (row.type === "command") {
      if (!row.command.disabled) row.command.run();
    } else {
      actions.setPaletteOpen(false);
      actions.selectSession(row.session.id);
    }
  };

  const moveTo = (position: number) => {
    const clamped = Math.max(0, Math.min(rows.length - 1, position));
    setIndex(clamped);
    listRef.current?.querySelector<HTMLElement>(`[data-row="${clamped}"]`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="scrim palette-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.setPaletteOpen(false); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={(event) => { if (event.key === "Escape") actions.setPaletteOpen(false); }}>
        <div className="palette-input">
          <Icon name="search" size={17} />
          <input
            value={query}
            autoFocus
            onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
            placeholder="Search sessions, edit fields, run a command"
            aria-label="Command palette search"
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); moveTo(index + 1); }
              else if (event.key === "ArrowUp") { event.preventDefault(); moveTo(index - 1); }
              else if (event.key === "Enter") { event.preventDefault(); runAt(index); }
              else if (event.key === "Escape") actions.setPaletteOpen(false);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-results" ref={listRef}>
          {filteredCommands.length > 0 && (
            <section className="palette-section">
              <h3>Actions</h3>
              {filteredCommands.map((command, position) => (
                <button
                  key={command.id}
                  data-row={position}
                  data-selected={index === position || undefined}
                  className="palette-row"
                  disabled={command.disabled}
                  onClick={() => runAt(position)}
                  onMouseEnter={() => setIndex(position)}
                >
                  <span className="palette-icon"><Icon name={command.icon} size={15} /></span>
                  <span className="palette-label">{command.label}</span>
                  {command.hint && <kbd>{command.hint}</kbd>}
                </button>
              ))}
            </section>
          )}
          {filteredSessions.length > 0 && (
            <section className="palette-section">
              <h3>Sessions</h3>
              {filteredSessions.map((session, sessionIndex) => {
                const position = filteredCommands.length + sessionIndex;
                return (
                  <button
                    key={session.id}
                    data-row={position}
                    data-selected={index === position || undefined}
                    className="palette-row"
                    onClick={() => runAt(position)}
                    onMouseEnter={() => setIndex(position)}
                  >
                    <span className="palette-icon"><Icon name="message" size={15} /></span>
                    <span className="palette-label">
                      {session.title || "Untitled session"}
                      <span className="palette-sub">{projectLabel(session.project_name, session.project_worktree)} · {relativeTime(session.time_updated)}</span>
                    </span>
                    <span className="palette-meta">{truncate(session.slug, 18)}</span>
                  </button>
                );
              })}
            </section>
          )}
          {rows.length === 0 && (
            <div className="palette-empty">
              <p>No session or action matches “{query}”.</p>
            </div>
          )}
        </div>
        <footer className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>Enter</kbd> run</span>
          <span><kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>
  );
}
