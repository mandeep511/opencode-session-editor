import { useActions, useAppState } from "../store";
import { Icon } from "../icons";

export function Toast() {
  const toast = useAppState((state) => state.toast);
  const actions = useActions();
  if (!toast) return null;
  return (
    <div className="toast" data-kind={toast.kind} role="status" aria-live="polite">
      <span className="toast-icon">
        <Icon name={toast.kind === "ok" ? "check" : toast.kind === "error" ? "alert" : "info"} size={16} />
      </span>
      <div className="toast-body">
        <strong>{toast.message}</strong>
        {toast.hint && <p>{toast.hint}</p>}
      </div>
      <button className="icon-btn" onClick={actions.clearToast} aria-label="Dismiss">
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
