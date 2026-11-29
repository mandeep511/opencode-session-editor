import { useIsMobile, useIsWide } from "../media";
import { useLibrary } from "../library";
import { back, useNavigation } from "../nav";
import { AgentRail } from "./AgentRail";
import { AgentHome } from "./AgentHome";
import { AgentSessionView, AgentContextRail } from "./AgentSessionView";
import { SourcePicker } from "./SourcePicker";
import { Icon, RecastMark } from "../icons";

export function AgentWorkspace() {
  const mobile = useIsMobile();
  const wide = useIsWide();
  const active = useLibrary((state) => state.active);
  const detailsOpen = useLibrary((state) => state.detailsOpen);
  const source = useLibrary((state) => state.source);
  const navIndex = useNavigation((state) => state.index);

  if (mobile) {
    if (active) return <AgentSessionView mobile />;
    return (
      <div className="agent-mobile-shell">
        <header className="mobile-home-head agent-mobile-head">
          <div className="mobile-head-start">
            {navIndex > 0 && (
              <button className="mobile-back mobile-home-back" onClick={back} aria-label="Back">
                <Icon name="chevron-left" size={19} />
              </button>
            )}
            <div className="mobile-brand">
              <span className="brand-mark"><RecastMark size={24} /></span>
              <span className="brand-name">Recast</span>
            </div>
          </div>
          <SourcePicker />
        </header>
        <AgentRail mobile />
      </div>
    );
  }

  return (
    <div className="workspace agent-workspace" data-context={detailsOpen && active ? "visible" : "hidden"}>
      <AgentRail />
      <main className="center" aria-label={source === "all" ? "Agent library" : "Agent sessions"}>
        {active ? <AgentSessionView /> : <AgentHome />}
      </main>
      {detailsOpen && active && wide && <AgentContextRail detail={active} />}
    </div>
  );
}
