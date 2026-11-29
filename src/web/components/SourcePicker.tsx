import { useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { AgentInfo, AgentSource } from "../../shared/agents";
import { Icon } from "../icons";
import { libraryActions, useLibrary } from "../library";
import { navigate } from "../nav";
import { actions } from "../store";
import { SourceMark } from "./SourceMark";

const ALL: AgentSource = "all";

export function SourcePicker() {
  const source = useLibrary((state) => state.source);
  const agents = useLibrary((state) => state.agents);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const detachRef = useRef<(() => void) | null>(null);

  const total = agents.reduce((sum, agent) => sum + agent.session_count, 0);
  const current = agents.find((agent) => agent.id === source);
  const label = source === ALL ? "All agents" : current?.name ?? sourceName(source);
  const count = source === ALL ? total : current?.session_count ?? 0;
  const running = current?.running ?? agents.some((agent) => agent.running);

  const close = (restoreFocus = true): void => {
    detachRef.current?.();
    detachRef.current = null;
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const attach = (): void => {
    if (detachRef.current) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    detachRef.current = () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  };

  const toggle = (): void => {
    if (open) {
      close();
      return;
    }
    setOpen(true);
    attach();
    window.requestAnimationFrame(() => {
      popRef.current?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus();
    });
  };

  const choose = (value: AgentSource): void => {
    close(false);
    navigate({ source: value, sessionId: null });
  };

  const items = (): HTMLElement[] => [...(popRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];

  const onPopKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const all = items();
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      all[at < 0 ? 0 : (at + delta + all.length) % all.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      all[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      all[all.length - 1]?.focus();
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  return (
    <div className="source-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="source-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Agent library: ${label}`}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            toggle();
          }
        }}
      >
        <SourceMark source={source} size={21} />
        <span className="source-trigger-text">
          <span className="source-trigger-label">{label}</span>
          <span className="source-trigger-meta">
            {count > 0 ? `${count} session${count === 1 ? "" : "s"}` : "No sessions"}
            {running && <span className="pulse" data-tone="live" aria-hidden="true" />}
          </span>
        </span>
        <Icon name="chevron-down" size={13} className="source-chevron" />
      </button>

      {open && (
        <div className="menu-pop source-pop" role="menu" aria-label="Agent library" ref={popRef} onKeyDown={onPopKeyDown}>
          <div className="source-pop-head">Agents on this machine</div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={source === ALL}
            className="source-option"
            onClick={() => choose(ALL)}
          >
            <SourceMark source={ALL} size={24} />
            <span className="source-option-main">
              <span className="source-option-name">All agents</span>
              <span className="source-option-detail">One timeline across every source</span>
            </span>
            <span className="source-option-count">{total}</span>
            {source === ALL && <Icon name="check" size={14} className="source-option-check" />}
          </button>

          <div className="menu-sep" />

          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              role="menuitemradio"
              aria-checked={source === agent.id}
              className="source-option"
              data-missing={agent.status === "missing" || undefined}
              onClick={() => choose(agent.id)}
            >
              <SourceMark source={agent.id} size={24} />
              <span className="source-option-main">
                <span className="source-option-name">
                  {agent.name}
                  {!agent.detected.desktop && agent.detected.cli && <span className="source-kind">CLI</span>}
                  {agent.detected.desktop && <span className="source-kind">Desktop</span>}
                  {agent.detected.store && <span className="source-kind">Store</span>}
                </span>
                <span className="source-option-detail">{agentDetail(agent)}</span>
              </span>
              <span className="source-option-count">{agent.session_count}</span>
              {source === agent.id && <Icon name="check" size={14} className="source-option-check" />}
            </button>
          ))}

          <div className="menu-sep" />

          <button
            type="button"
            role="menuitemradio"
            aria-checked={false}
            className="source-option source-rescan"
            onClick={() => {
              close(false);
              actions.notify("info", "Rescanning agent data", "Detected sessions and storage paths are refreshed.");
              void libraryActions.refresh();
            }}
          >
            <span className="source-rescan-icon"><Icon name="refresh" size={15} /></span>
            <span className="source-option-main">
              <span className="source-option-name">Rescan</span>
              <span className="source-option-detail">Look again for new sessions and installs</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function sourceName(source: AgentSource): string {
  if (source === "claude") return "Claude Code";
  if (source === "codex") return "Codex";
  if (source === "opencode") return "OpenCode";
  return "All agents";
}

function agentDetail(agent: AgentInfo): string {
  if (agent.status === "missing") return "Not found on this machine";
  if (agent.status === "incompatible") return "Schema needs an update";
  const bits = [
    agent.running ? "running" : null,
    agent.write_mode === "full" ? "Full editing" : agent.write_mode === "limited" ? "Limited editing" : "Read-only",
  ].filter(Boolean);
  return bits.join(" · ");
}
