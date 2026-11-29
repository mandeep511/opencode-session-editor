import { useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { IconName } from "../icons";
import { Icon } from "../icons";

interface MenuProps {
  label: string;
  children: (close: () => void) => ReactNode;
  icon?: IconName;
  iconSize?: number;
  className?: string;
  popClassName?: string;
}

/**
 * The app's one popup menu. A <details> element is easy to open and almost
 * impossible to close politely: it ignores the page around it and keeps its
 * items mounted after they ran. This behaves like a real menu — outside clicks,
 * Escape, arrow keys, Tab and picking an item all dismiss it.
 */
export function Menu({
  label,
  children,
  icon = "more",
  iconSize = 16,
  className,
  popClassName,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const detachRef = useRef<(() => void) | null>(null);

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
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        close();
      }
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
      popRef.current?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')?.focus();
    });
  };

  const items = (): HTMLElement[] =>
    [
      ...(popRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"], [role="menuitemradio"]',
      ) ?? []),
    ].filter((item) => !item.hasAttribute("disabled"));

  const onPopKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const all = items();
    if (all.length === 0) return;
    const current = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = current < 0 ? 0 : (current + delta + all.length) % all.length;
      all[next]?.focus();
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
    <div className={className ? `header-menu ${className}` : "header-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            toggle();
          }
        }}
      >
        <Icon name={icon} size={iconSize} />
      </button>
      {open && (
        <div
          ref={popRef}
          className={popClassName ? `menu-pop ${popClassName}` : "menu-pop"}
          role="menu"
          aria-label={label}
          onKeyDown={onPopKeyDown}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
