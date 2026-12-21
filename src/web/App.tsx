import { useActions, useAppState } from "./store";
import { useIsMobile, useIsWide } from "./media";
import { libraryActions, useLibrary } from "./library";
import { navigate } from "./nav";
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { Transcript } from "./components/Transcript";
import { Inspector } from "./components/Inspector";
import { ConnectScreen } from "./components/ConnectScreen";
import { ApplyDialog } from "./components/ApplyDialog";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { BackupsDialog } from "./components/BackupsDialog";
import { CommandPalette } from "./components/CommandPalette";
import { FieldsDrawer } from "./components/FieldsDrawer";
import { Toast } from "./components/Toast";
import { SelectConfirm } from "./components/SelectConfirm";
import { BootScreen } from "./components/BootScreen";
import { ErrorScreen } from "./components/ErrorScreen";
import { ContextRail } from "./components/ContextRail";
import { MobileShell } from "./components/MobileShell";
import { AgentWorkspace } from "./components/AgentWorkspace";
import { AgentBackupsDialog } from "./components/AgentBackupsDialog";
import { NavigationGuard } from "./components/NavigationGuard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CrashFallback } from "./components/CrashFallback";

export function App() {
  const boot = useAppState((state) => state.boot);
  const booting = useAppState((state) => state.booting);
  const bootError = useAppState((state) => state.bootError);
  const inspectorOpen = useAppState((state) => state.inspectorOpen);
  const settingsOpen = useAppState((state) => state.settingsOpen);
  const backupsOpen = useAppState((state) => state.backupsOpen);
  const paletteOpen = useAppState((state) => state.paletteOpen);
  const fields = useAppState((state) => state.fields);
  const source = useLibrary((state) => state.source);
  const activeAgentKey = useLibrary((state) => state.activeKey);
  const agentBackupsOpen = useLibrary((state) => state.backupsOpen);
  const activeId = useAppState((state) => state.activeId);
  const isMobile = useIsMobile();
  const isWide = useIsWide();
  const actions = useActions();

  if (booting && !boot) return <BootScreen />;
  if (bootError) return <ErrorScreen message={bootError} onRetry={() => void actions.refreshAll()} />;
  if (!boot) return <BootScreen />;

  if (source !== "opencode") {
    return (
      <div className="app-shell" data-layout={isMobile ? "mobile" : "desktop"}>
        {!isMobile && <TopBar />}
        <ErrorBoundary
          key={`agent:${source}:${activeAgentKey ?? "home"}`}
          label="agent workspace"
          fallback={(error, reset) => (
            <CrashFallback
              scope="session"
              error={error}
              retryLabel={activeAgentKey ? "Reload session" : "Reload Recast"}
              onRetry={() => {
                if (activeAgentKey) {
                  reset();
                  void libraryActions.select(activeAgentKey);
                } else {
                  window.location.reload();
                }
              }}
              onHome={() => {
                libraryActions.discard();
                navigate({ source: "all", sessionId: null });
              }}
            />
          )}
        >
          <AgentWorkspace />
        </ErrorBoundary>
        {paletteOpen && <CommandPalette />}
        {agentBackupsOpen && <AgentBackupsDialog />}
        <NavigationGuard />
        <Toast />
      </div>
    );
  }

  if (!boot.health.db_exists || !boot.schema.compatible) {
    return (
      <>
        <ConnectScreen />
        {agentBackupsOpen && <AgentBackupsDialog />}
        <NavigationGuard />
        <Toast />
      </>
    );
  }

  return (
    <div className="app-shell" data-layout={isMobile ? "mobile" : "desktop"}>
      {isMobile ? (
        <MobileShell />
      ) : (
        <>
          <TopBar />
          <div className="workspace" data-context={isWide ? "visible" : "hidden"}>
            <Sidebar />
            <main className="center" aria-label="Session editor">
              <ErrorBoundary
                key={activeId ?? "home"}
                label="session view"
                fallback={(error, reset) => (
                  <CrashFallback
                    scope="session"
                    error={error}
                    retryLabel={activeId ? "Reload session" : "Try again"}
                    onRetry={() => {
                      if (activeId) {
                        reset();
                        void actions.reloadSession(false);
                      } else {
                        reset();
                      }
                    }}
                    onHome={() => {
                      actions.discardAndGoHome();
                      navigate({ source: "opencode", sessionId: null });
                    }}
                  />
                )}
              >
                <Transcript />
              </ErrorBoundary>
            </main>
            {isWide && <ContextRail />}
            {inspectorOpen && <Inspector onClose={actions.closeInspector} />}
          </div>
          {inspectorOpen && <button className="inspector-scrim" aria-label="Close details panel" onClick={actions.closeInspector} />}
        </>
      )}

      {settingsOpen && <SettingsDrawer />}
      {backupsOpen && <BackupsDialog />}
      {paletteOpen && <CommandPalette />}
      {fields && <FieldsDrawer />}
      <ApplyDialog />
      <SelectConfirm />
      {agentBackupsOpen && <AgentBackupsDialog />}
      <NavigationGuard />
      <Toast />
    </div>
  );
}

