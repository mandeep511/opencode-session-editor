import { RecastMark } from "../icons";

export function BootScreen() {
  return (
    <div className="boot-shell" role="status" aria-live="polite">
      <div className="boot-inner">
        <span className="brand-mark"><RecastMark size={28} /></span>
        <span className="boot-name">Recast</span>
        <span className="boot-line" aria-hidden="true" />
        <span className="boot-label">Opening the ledger</span>
      </div>
    </div>
  );
}
