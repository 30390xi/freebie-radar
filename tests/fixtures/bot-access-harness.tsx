import { createRoot } from "react-dom/client";
import { BotAccessPanel } from "../../src/web/src/components/BotAccessPanel.tsx";
import { initTheme } from "../../src/web/src/lib/theme.ts";
import "../../src/web/src/styles.css";

initTheme();

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "admin" ? "admin" : "personal";
createRoot(document.getElementById("bot-root")!).render(
  <div className="mx-auto max-w-[960px] p-6">
    <BotAccessPanel mode={mode} isPublicSite={params.get("public") === "1"} />
  </div>,
);
