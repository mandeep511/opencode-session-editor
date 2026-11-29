import { Icon } from "../icons";
import { cancelPending, confirmPending, useNavigation } from "../nav";

export function NavigationGuard() {
  const pending = useNavigation((state) => state.pending);
  if (!pending) return null;
  return (
    <div className="scrim" role="presentation">
      <section className="dialog nav-guard" role="alertdialog" aria-modal="true" aria-labelledby="nav-guard-title">
        <header className="dialog-head">
          <div>
            <p className="dialog-eyebrow"><Icon name="alert" size={13} /> Staged work</p>
            <h2 id="nav-guard-title">Leave this session?</h2>
            <p className="muted">
              {pending.changes} change{pending.changes === 1 ? "" : "s"} {pending.changes === 1 ? "is" : "are"} staged
              and nothing has been written. Leaving now discards {pending.changes === 1 ? "it" : "them"}.
            </p>
          </div>
        </header>
        <footer className="nav-guard-actions">
          <button className="btn btn-small btn-quiet" onClick={cancelPending} autoFocus>Stay here</button>
          <button className="btn btn-small btn-danger" onClick={confirmPending}>Discard and leave</button>
        </footer>
      </section>
    </div>
  );
}
