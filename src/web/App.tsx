import { useActions, useAppState } from "./store";
import { useIsMobile, useIsWide } from "./media";
import { useLibrary } from "./library";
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
  const agentBackupsOpen = useLibrary((state) => state.backupsOpen);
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
        <AgentWorkspace />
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
              <Transcript />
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

