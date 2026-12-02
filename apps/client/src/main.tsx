import React from "react";
import { createRoot } from "react-dom/client";
import { App, isOnlineRoute, isSpaceRoute } from "./App";
import { dismissBoot } from "./boot";
import { startFpsMeter } from "./fpsMeter"; // TEMPORARY: remove with fpsMeter.ts
import "./styles.css";

startFpsMeter();

// The loading page belongs to the island; the other routes bring their own.
if (isSpaceRoute(window.location.search) || isOnlineRoute(window.location.search)) dismissBoot({ instant: true });

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
