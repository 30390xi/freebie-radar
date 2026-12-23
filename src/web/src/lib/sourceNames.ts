import { t } from "./i18n.ts";

export const SOURCE_LABEL: Record<string, string> = {
  "linuxdo-welfare": t("LINUX DO · 福利羊毛"),
  "linuxdo-resource": t("LINUX DO · 资源荟萃"),
  "v2ex-free": t("V2EX · 免费赠送"),
  "github-free-for-dev": "GitHub · free-for-dev",
  "rss-fuliba": t("福利吧"),
  "rss-52pojie": t("吾爱破解"),
  "rss-smzdm": t("什么值得买"),
  "zhihu-search": t("知乎 · 福利搜索"),
  "xhs-search": t("小红书 · 福利搜索"),
  "xiaoheihe-search": t("小黑盒 · 福利搜索"),
  "tg-channels": t("Telegram 频道"),
  gamerpower: t("GamerPower · 免费游戏"),
  "epic-free": t("Epic Games · 喜加一"),
  "rss-reddit-freegames": "Reddit · FreeGameFindings",
  "rss-reddit-efreebies": "Reddit · eFreebies",
  "rss-reddit-gamedeals": "Reddit · GameDeals",
  "rss-slickdeals": "Slickdeals",
  "rss-heyitsfree": "HeyItsFree",
  "rss-keylol": t("其乐 Keylol"),
  "openrouter-free": t("OpenRouter · 新免费大模型"),
  "gamerpower-loot": t("GamerPower · 免费礼包与 Key"),
  "rss-itch-free": t("itch.io · 100% 限免游戏"),
  "rss-freesteamkeys": t("FreeSteamKeys · Steam 限免"),
  "rss-ghxi": t("果核剥壳 · 免费软件"),
};

let SOURCE_NAMES: Record<string, string> = { ...SOURCE_LABEL };

export const sourceName = (id: string) => SOURCE_NAMES[id] ?? SOURCE_LABEL[id] ?? id;

/** /api/sources 回来后刷新显示名（原名优先于内置表）。 */
export function setSourceNames(map: Record<string, string>): void {
  SOURCE_NAMES = map;
}
