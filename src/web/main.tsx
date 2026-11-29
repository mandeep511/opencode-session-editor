import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { actions } from "./store";
import { installBindings } from "./bindings";
import "./styles.css";

installBindings();
void actions.bootstrap();

const root = document.getElementById("root");
if (!root) throw new Error("Recast root element is missing");

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
