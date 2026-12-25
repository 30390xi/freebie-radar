import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const repoRoot = resolve(import.meta.dirname, "..");
const readWeb = (rel: string) => readFileSync(join(repoRoot, "src/web/src", rel), "utf8");

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test("PR-10 SetupChecklist：按角色/站点形态隔离 localStorage 键并区分 3/4 步", async () => {
  const mod = (await tsImport(
    "../src/web/src/components/SetupChecklist.tsx",
    import.meta.url,
  )) as typeof import("../src/web/src/components/SetupChecklist.tsx");

  assert.equal(mod.resolveChecklistRole({ siteMode: "selfhost", adminReady: true }), "selfhost_admin");
  assert.equal(mod.resolveChecklistRole({ siteMode: "public", adminReady: true }), "public_admin");
  assert.equal(mod.resolveChecklistRole({ siteMode: "public", adminReady: false, isAdmin: true }), "public_admin");
  assert.equal(mod.resolveChecklistRole({ siteMode: "public", adminReady: false }), "reader");
  assert.equal(mod.resolveChecklistRole({ siteMode: "selfhost", adminReady: false }), "reader");

  const keys = [
    mod.checklistStorageKey("reader", "guest"),
    mod.checklistStorageKey("selfhost_admin", "guest"),
    mod.checklistStorageKey("public_admin", "guest"),
  ];
  assert.equal(mod.checklistStorageKey("reader", "u42"), "radar_setup_checklist_v2_u42_reader");
  assert.notEqual(mod.checklistStorageKey("reader", "u1"), mod.checklistStorageKey("reader", "u2"), "键必须按用户隔离");
  assert.equal(new Set(keys).size, 3, "三种角色必须使用彼此独立的 localStorage 键");

  const readerSteps = mod.checklistSteps("reader");
  assert.equal(readerSteps.length, 3);
  assert.deepEqual(
    readerSteps[1]?.actions.map((a) => a.target),
    ["me-push", "me-rss", "me-bot"],
  );

  for (const role of ["selfhost_admin", "public_admin"] as const) {
    const steps = mod.checklistSteps(role);
    assert.equal(steps.length, 4);
    assert.equal(steps.find((s) => s.id === "ai")?.optional, true);
  }
});

test("PR-10 SetupChecklist：持久化隔离、折叠与全部完成即消失", async () => {
  const mod = (await tsImport(
    "../src/web/src/components/SetupChecklist.tsx",
    import.meta.url,
  )) as typeof import("../src/web/src/components/SetupChecklist.tsx");

  const storage = makeMemoryStorage();
  mod.writeChecklistState(storage, "reader", "u1", {
    done: ["channels", "invalid-id"],
    collapsed: true,
    dismissed: false,
  });
  const readerState = mod.readChecklistState(storage, "reader", "u1");
  assert.deepEqual(mod.readChecklistState(storage, "reader", "u2"), mod.EMPTY_CHECKLIST_STATE, "不同用户不得继承清单状态");
  assert.deepEqual(readerState, { done: ["channels"], collapsed: true, dismissed: false });
  assert.deepEqual(mod.readChecklistState(storage, "selfhost_admin", "u1"), mod.EMPTY_CHECKLIST_STATE);
  assert.equal(mod.shouldShowChecklist("reader", readerState), true);

  const allReaderDone = {
    done: mod.checklistSteps("reader").map((s) => s.id),
    collapsed: false,
    dismissed: false,
  };
  assert.equal(mod.isChecklistComplete("reader", allReaderDone), true);
  assert.equal(mod.shouldShowChecklist("reader", allReaderDone), false);
  assert.equal(mod.shouldShowChecklist("public_admin", { done: [], collapsed: false, dismissed: true }), false);
});

test("PR-10 DraftSaveBar 移动端 44px、WelcomeModal 精简且保留 TourOverlay 开始界面导览", () => {
  const draftBar = readWeb("components/DraftSaveBar.tsx");
  assert.ok(!draftBar.includes("min-h-[36px]"), "DraftSaveBar 不得残留 min-h-[36px]");
  assert.equal((draftBar.match(/min-h-\[44px\]/g) ?? []).length >= 2, true);

  const welcome = readWeb("components/WelcomeModal.tsx");
  assert.ok(welcome.includes('radar-start-tour'), "WelcomeModal 必须保留 TourOverlay 重放入口");
  assert.ok(welcome.includes("开始界面导览"));
  assert.ok(!welcome.includes("showGuideCards"), "WelcomeModal 应精简掉默认堆砌的大段引导卡片");

  const modalHost = readWeb("components/ModalHost.tsx");
  assert.ok(modalHost.includes("<TourOverlay"));
});

test("PR-10 空态动作化：搜索/外部检索/日报/规则/热点/推送记录均有直接操作按钮", () => {
  const feed = readWeb("components/FeedWorkspace.tsx");
  assert.ok(feed.includes("<SetupChecklist"));
  assert.ok(feed.includes("清除搜索词"));
  assert.ok(feed.includes("去外部检索"));

  const search = readWeb("components/SearchPage.tsx");
  assert.ok(search.includes("重新查询"));
  assert.ok(search.includes("清空关键词"));
  assert.ok(search.includes("回到资源流"));

  const digest = readWeb("components/DigestPanel.tsx");
  assert.ok(digest.includes("浏览全部收录"));
  assert.ok(digest.includes("立即生成今日精选"));

  const rules = readWeb("components/RulesPanel.tsx");
  assert.ok(rules.includes('["epic", "会员", "Claude"]'));
  assert.ok(rules.includes("导入常见噪音屏蔽词（{n} 条）"));

  const hot = readWeb("components/HotPanel.tsx");
  assert.ok(hot.includes("扩大到 72 小时"));

  const userPush = readWeb("components/UserPushPanel.tsx");
  assert.ok(userPush.includes("去配置凭据"));
});
