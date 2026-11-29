import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { actions } from "./store";
import { libraryActions } from "./library";
import { initNavigation } from "./nav";
import { installBindings } from "./bindings";
import "./styles.css";

installBindings();
void actions.bootstrap();
void libraryActions.bootstrap();
initNavigation();

const root = document.getElementById("root");
if (!root) throw new Error("Recast root element is missing");

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
