import { t } from "../../lib/i18n.ts";

export type Access = {
  loginEnabled: boolean;
  suspendUserSessionsOnClose: boolean;
  registrationMode: "open" | "invite" | "closed";
  minTrustLevel: number;
  maxUsers: number;
};

export type Onboarding = {
  enabled: boolean;
  title: string;
  content: string;
  showGuideCards: boolean;
  version: number;
  tourEnabled?: boolean;
  tourVersion?: number;
};

export type Invite = {
  id: number;
  code: string;
  max_uses: number;
  used_count: number;
  disabled: number;
  note: string | null;
  expires_at: string | null;
  created_at: string;
};

export type AdminUser = {
  id: number;
  linuxdo_id: number | null;
  provider: "local" | "github" | "linuxdo";
  username: string;
  name: string | null;
  trust_level: number;
  disabled: number;
  created_at: string;
  last_login_at: string;
  hidden: number;
  starred: number;
  push_enabled: number;
  active_sessions: number;
};

export type FeedToken = {
  token: string;
  source: "env" | "settings";
  loginRequired: boolean;
  url: string;
};

export type BuildInfo = {
  version: string;
  commitShort: string | null;
  branch: string | null;
  runtimeMode: "git" | "docker-webhook" | "docker-readonly";
  buildTime: string | null;
};

export type UpdateCheck = {
  runtimeMode: string;
  current: BuildInfo;
  available: boolean;
  behind: number;
  latest: { short: string; message: string; date: string; author: string } | null;
  commits: { short: string; message: string; date: string; author: string }[];
  dirtyFiles: string[];
  canAutoUpdate: boolean;
  notes: string[];
};

export type UpdateJob = {
  id: string;
  status: "running" | "done" | "failed";
  steps: { name: string; status: string; detail?: string }[];
  log: string;
  error: string | null;
  restartScheduled: boolean;
};

export const MODE_LABEL: Record<string, string> = {
  git: t("Git 源码直跑"),
  "docker-webhook": t("Docker + 宿主机 Webhook"),
  "docker-readonly": t("Docker（只读，需宿主机操作）"),
};
