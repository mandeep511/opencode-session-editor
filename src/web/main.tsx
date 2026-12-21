import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { actions } from "./store";
import { libraryActions } from "./library";
import { initNavigation } from "./nav";
import { installBindings } from "./bindings";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CrashFallback, goHomeFromCrash } from "./components/CrashFallback";
import "./styles.css";

installBindings();
void actions.bootstrap();
void libraryActions.bootstrap();
initNavigation();

const root = document.getElementById("root");
if (!root) throw new Error("Recast root element is missing");

createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary
      label="application"
      fallback={(error) => (
        <CrashFallback
          scope="app"
          error={error}
          onRetry={() => window.location.reload()}
          onHome={goHomeFromCrash}
        />
      )}
    >
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
