import { useActions, useAppState } from "../store";
import { Icon } from "../icons";

export function SelectConfirm() {
  const pendingSelect = useAppState((state) => state.pendingSelect);
  const sessions = useAppState((state) => state.sessions);
  const actions = useActions();
  const target = pendingSelect ? sessions.find((session) => session.id === pendingSelect) : null;

  if (!target) return null;
  return (
    <div className="scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.cancelSelect(); }}>
      <div className="dialog dialog-small" role="dialog" aria-modal="true" aria-labelledby="discard-title">
        <div className="dialog-head">
          <div>
            <h2 id="discard-title">Discard staged changes?</h2>
            <p className="muted">
              You have edits staged in this session. Opening <strong>{target.title || target.slug}</strong> will discard them.
            </p>
          </div>
          <button className="icon-btn" onClick={actions.cancelSelect} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={actions.cancelSelect}>Stay here</button>
          <button className="btn btn-primary" onClick={actions.confirmSelect} autoFocus>
            Discard and open
          </button>
        </div>
      </div>
    </div>
  );
}
