import { useActions, useAppState } from "../store";
import { Icon, RecastMark } from "../icons";
import { formatBytes } from "../format";
import { shortcut } from "../media";
import { libraryActions, useLibrary } from "../library";
import { back, forward, useNavigation } from "../nav";
import { Menu } from "./Menu";
import { SourcePicker } from "./SourcePicker";

export function TopBar() {
  const boot = useAppState((state) => state.boot)!;
  const theme = useAppState((state) => state.theme);
  const actions = useActions();
  const source = useLibrary((state) => state.source);
  const health = boot.health;
  const status = healthTone(health);
  const navIndex = useNavigation((state) => state.index);
  const navMax = useNavigation((state) => state.maxIndex);
  const navPending = useNavigation((state) => state.pending !== null);

  return (
    <header className="topbar">
      <div className="topbar-start">
        <div className="nav-arrows" aria-label="Navigation history">
          <button
            className="icon-btn"
            onClick={back}
            disabled={navIndex <= 0 || navPending}
            title="Back (Alt+Left)"
            aria-label="Back"
          >
            <Icon name="chevron-left" size={16} />
          </button>
          <button
            className="icon-btn"
            onClick={forward}
            disabled={navIndex >= navMax || navPending}
            title="Forward (Alt+Right)"
            aria-label="Forward"
          >
            <Icon name="chevron-right" size={16} />
          </button>
        </div>
        <div className="brand">
          <span className="brand-mark"><RecastMark size={22} /></span>
          <span className="brand-name">Recast</span>
        </div>
        <SourcePicker />
        {source === "opencode" ? (
          <button
            className="db-pill"
            onClick={() => actions.setBackupsOpen(true)}
            title={`${boot.db_path}\n${formatBytes(health.db_size)} · ${health.journal_mode.toUpperCase()} · ${health.integrity === "ok" ? "quick_check ok" : "check unknown"}`}
          >
            <span className="dot" data-tone={status.tone} aria-hidden="true" />
            <span className="db-name">{fileNameOf(boot.db_path)}</span>
            <span className="db-meta">{formatBytes(health.db_size)}</span>
            {health.opencode_running && <span className="db-live">live</span>}
          </button>
        ) : null}
      </div>

      <div className="topbar-end">
        <button className="palette-trigger" onClick={() => actions.setPaletteOpen(true)} aria-label="Open command palette">
          <Icon name="search" />
          <span>Find or run</span>
          <kbd>{shortcut("K")}</kbd>
        </button>
        <button
          className="icon-btn"
          onClick={() => {
            if (source === "opencode") actions.setBackupsOpen(true);
            else libraryActions.setBackupsOpen(true);
          }}
          aria-label={source === "opencode" ? "OpenCode snapshots" : "Agent snapshots"}
          title={source === "opencode" ? "OpenCode snapshots (Ctrl+B)" : "Agent snapshots"}
        >
          <Icon name="layers" />
        </button>
        <Menu label="More options">
          {(close) => (
            <>
              {source === "opencode" ? (
                <button role="menuitem" onClick={() => { close(); actions.setSettingsOpen(true); }}>
                  <Icon name="sliders" size={14} /> Settings
                </button>
              ) : (
                <button role="menuitem" onClick={() => { close(); void libraryActions.refresh(); }}>
                  <Icon name="refresh" size={14} /> Rescan agents
                </button>
              )}
              <button role="menuitem" onClick={() => { close(); actions.toggleTheme(); }}>
                <Icon name={theme === "light" ? "moon" : "sun"} size={14} />
                {theme === "light" ? "Dark theme" : "Light theme"}
              </button>
              <button role="menuitem" onClick={() => {
                close();
                if (source === "opencode") actions.setBackupsOpen(true);
                else libraryActions.setBackupsOpen(true);
              }}>
                <Icon name="layers" size={14} /> {source === "opencode" ? "OpenCode snapshots" : "Agent snapshots"}
              </button>
              {source === "opencode" && (
                <button role="menuitem" onClick={() => { close(); actions.openInspector("history"); }}>
                  <Icon name="clock" size={14} /> Session history
                </button>
              )}
            </>
          )}
        </Menu>
      </div>
    </header>
  );
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function healthTone(health: { writable: boolean; integrity: string; schema: { compatible: boolean }; recovery_pending: boolean }): { tone: string } {
  if (!health.writable) return { tone: "danger" };
  if (!health.schema.compatible) return { tone: "danger" };
  if (health.integrity === "failed" || health.recovery_pending) return { tone: "danger" };
  if (health.integrity === "unknown") return { tone: "warn" };
  return { tone: "ok" };
}
