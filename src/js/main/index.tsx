/**
 * Entry point for the VFR Fixer CEP panel.
 * Mounts the React App component into the DOM.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { nodeRequire } from "../lib/ffmpeg";
import { setWindowsHost } from "../../shared/conform/results";

// On Windows every path is a Windows path (compared without case, slash and backslash alike).
try {
  const req = nodeRequire();
  if (req && req("os").platform() === "win32") setWindowsHost(true);
} catch (_) { /* not inside Premiere */ }

const container = document.getElementById("root");
if (container) {
  const root = createRoot(container);
  root.render(<App />);
}
