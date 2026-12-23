import { adminAuthHeaders } from "./auth.ts";

/**
 * 同源 API 的统一请求入口。
 *
 * 行为与直接调用 fetch 保持一致（installAuthFetch 仍负责按路径自动附带管理凭据），
 * 只统一补上 accept: application/json，调用方传入的 headers 优先。
 */
export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  return fetch(input, { ...init, headers });
}

/**
 * 管理区显式请求：在 apiFetch 基础上附带 ADMIN_TOKEN（没有凭据时等同 apiFetch）。
 * 用于公开 GET 路径上需要管理身份的管理视图，替代各面板手写的 `{ headers: adminAuthHeaders() }`。
 */
export function adminFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(adminAuthHeaders())) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return apiFetch(input, { ...init, headers });
}

/** 管理区 JSON 写请求头（替代各面板手写的 `jsonAuth()`）。 */
export function adminJsonHeaders(): Record<string, string> {
  return { "content-type": "application/json", ...adminAuthHeaders() };
}
