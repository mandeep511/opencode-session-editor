import { useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { IconName } from "../icons";
import { Icon } from "../icons";

export interface DropdownItem {
  value: string;
  label: string;
  detail?: string;
}

interface DropdownProps {
  value: string;
  items: DropdownItem[];
  onChange: (value: string) => void;
  label: string;
  icon?: IconName;
  className?: string;
}

/**
 * A listbox in the app's own palette. The native <select> cannot show the count
 * of each project or match the rail's typography, and its popup is drawn by the
 * OS. This keeps keyboard and pointer behaviour intact without an effect: the
 * document listeners are attached by the event that opens the menu and removed
 * by the event that closes it.
 */
export function Dropdown({ value, items, onChange, label, icon, className }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const detachRef = useRef<(() => void) | null>(null);

  const selectedIndex = Math.max(0, items.findIndex((item) => item.value === value));
  const selected = items[selectedIndex] ?? items[0];
  const selectedValue = selected?.value;

  const close = (restoreFocus = true): void => {
    detachRef.current?.();
    detachRef.current = null;
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const choose = (index: number): void => {
    const item = items[index];
    if (!item) return;
    onChange(item.value);
    close();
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

  const openMenu = (): void => {
    if (open) {
      close();
      return;
    }
    const index = Math.max(0, items.findIndex((item) => item.value === value));
    setCursor(index);
    setOpen(true);
    attach();
    window.requestAnimationFrame(() => optionRefs.current[index]?.focus());
  };

  const move = (delta: number): void => {
    if (items.length === 0) return;
    const next = (cursor + delta + items.length) % items.length;
    setCursor(next);
    optionRefs.current[next]?.focus();
  };

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setCursor(0);
      optionRefs.current[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      setCursor(items.length - 1);
      optionRefs.current[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  return (
    <div className={className ? `dropdown ${className}` : "dropdown"} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={openMenu}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        {icon && <Icon name={icon} size={14} className="dropdown-icon" />}
        <span className="dropdown-value">{selected?.label ?? "—"}</span>
        {selected?.detail && <span className="dropdown-detail">{selected.detail}</span>}
        <Icon name="chevron-down" size={13} className="dropdown-chevron" />
      </button>

      {open && (
        <div
          className="dropdown-pop"
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onListKeyDown}
        >
          {items.map((item, index) => (
            <button
              key={item.value || "__default"}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="option"
              aria-selected={item.value === selectedValue}
              className="dropdown-option"
              data-selected={item.value === selectedValue || undefined}
              onMouseEnter={() => setCursor(index)}
              onClick={() => choose(index)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                choose(index);
              }}
            >
              <span className="dropdown-option-label">{item.label}</span>
              {item.detail && <span className="dropdown-option-detail">{item.detail}</span>}
              {item.value === selectedValue && <Icon name="check" size={13} className="dropdown-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
