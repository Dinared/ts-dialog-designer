import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ReactFlowProvider>
      <App />
    </ReactFlowProvider>
  </StrictMode>,
);

// When the packaged launcher serves the editor (see launcher/), tell it the editor is still open: it exits a
// while after the last window stops pinging. Anywhere else (npm run dev / preview) the ping isn't answered
// with the launcher's reply, and nothing more happens.
const PING = "/__dialog-tool/ping";
async function keepLauncherAlive() {
  try {
    const res = await fetch(PING, { cache: "no-store" });
    if (!res.ok || (await res.text()) !== "dialog-tool") return;
    setInterval(() => fetch(PING, { cache: "no-store" }).catch(() => {}), 20_000);
  } catch {
    /* not served by the launcher */
  }
}
if (import.meta.env.PROD) keepLauncherAlive();
