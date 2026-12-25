import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BookOpen, Download, Github, Globe2, MoreHorizontal, RefreshCw } from "lucide-react";
import { Dialog } from "../../src/web/src/components/Dialog.tsx";
import { PreferencesPanel } from "../../src/web/src/components/PreferencesPanel.tsx";
import "../../src/web/src/styles.css";

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "prefs" ? "prefs" : "more";
const palette = params.get("palette") === "liquid-glass" ? "liquid-glass" : "classic";
document.documentElement.dataset.palette = palette;
document.documentElement.dataset.theme = "light";

function MoreHarness() {
  return (
    <div className="workspace-rail min-h-screen" style={{ width: "100vw" }}>
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="text-[14px] font-semibold">资源雷达</span>
        <div className="mobile-toolbar flex items-center gap-0.5">
          <details className="feed-more">
            <summary aria-label="更多工具" title="更多工具"><MoreHorizontal size={16} aria-hidden="true" /></summary>
            <div className="feed-more-menu">
              <button type="button"><BookOpen size={14} /> 站点说明与使用提示</button>
              <button type="button"><Globe2 size={14} /> RSS 订阅</button>
              <a href="#repo" onClick={(e) => e.preventDefault()}><Github size={14} /> GitHub</a>
              <a href="#export" onClick={(e) => e.preventDefault()}><Download size={14} /> 导出 Markdown</a>
            </div>
          </details>
          <button type="button" aria-label="刷新数据" title="刷新数据"><RefreshCw size={14} /></button>
        </div>
      </header>
      <div className="channel-bar flex h-12 items-center gap-2 px-3 text-[12px]">频道栏（后续内容）</div>
      <main className="p-4"><p>移动端顶栏更多工具菜单回归夹具</p></main>
    </div>
  );
}

function PrefsHarness() {
  const [open, setOpen] = useState(true);
  return (
    <div className="min-h-screen p-4">
      <p>偏好弹窗回归夹具</p>
      <Dialog
        label="个性化偏好与权重微调"
        onClose={() => setOpen(false)}
        className="prefs-dialog w-full max-w-[600px] rounded-xl border border-ink-200 bg-surface p-0 text-left shadow-xl"
      >
        {open ? (
          <PreferencesPanel compact endpoint="/api/me/preferences" onClose={() => setOpen(false)} />
        ) : null}
      </Dialog>
    </div>
  );
}

createRoot(document.getElementById("mobile-root")!).render(mode === "prefs" ? <PrefsHarness /> : <MoreHarness />);
