import { createRoot } from "react-dom/client";
import { App } from "../../src/web/src/App.tsx";

// 整页 App harness：所有 /api/* 由 Playwright 的 page.route 拦截 stub，
// 用于在真实 Chrome 中验证视口曝光上报（IntersectionObserver → POST /api/me/exposures）。
createRoot(document.getElementById("root")!).render(<App />);
