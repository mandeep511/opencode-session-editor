import { Icon } from "../icons";

export function ErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="boot-shell">
      <div className="error-panel" role="alert">
        <Icon name="alert" size={22} />
        <h1>Recast could not reach its local server.</h1>
        <p>{message}</p>
        <p className="muted">
          The server prints its address and database path in the terminal. Check that it is still running, then retry.
        </p>
        <button className="btn btn-primary" onClick={onRetry}>Retry</button>
      </div>
    </div>
  );
}
