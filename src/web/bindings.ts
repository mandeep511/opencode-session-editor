import { actions, editsEmpty, getState } from "./store";

export function installBindings(): void {
  window.addEventListener("keydown", (event) => {
    const mod = event.metaKey || event.ctrlKey;
    const target = event.target as HTMLElement | null;
    const typing =
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.tagName === "SELECT" ||
      target?.isContentEditable === true;
    const current = getState();

    if (mod && event.key.toLowerCase() === "k") {
      event.preventDefault();
      actions.setPaletteOpen(!current.paletteOpen);
      return;
    }
    if (event.key === "Escape") {
      if (current.paletteOpen) actions.setPaletteOpen(false);
      else if (current.fields) actions.setFields(null);
      else if (current.backupsOpen) actions.setBackupsOpen(false);
      else if (current.settingsOpen) actions.setSettingsOpen(false);
      else if (current.pendingSelect) actions.cancelSelect();
      else if (current.apply.phase === "review" || current.apply.phase === "error") actions.closeApply();
      else if (current.inspectorOpen) actions.closeInspector();
      return;
    }
    if (typing) return;
    if (mod && event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      actions.undo();
    } else if ((mod && event.key.toLowerCase() === "z" && event.shiftKey) || (mod && event.key.toLowerCase() === "y")) {
      event.preventDefault();
      actions.redo();
    } else if (mod && event.key.toLowerCase() === "s") {
      event.preventDefault();
      actions.openApply();
    } else if (mod && event.key.toLowerCase() === "b") {
      event.preventDefault();
      actions.setBackupsOpen(true);
    }
  });

  window.addEventListener("beforeunload", (event) => {
    if (!editsEmpty(getState().edits)) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
}
