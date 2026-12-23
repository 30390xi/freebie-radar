import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { config, isPublicSite } from "./config.ts";
import { isCloudMetadataAddress, isCloudMetadataHost } from "./cloud-metadata.ts";
import { buildWebhookPayload, type WebhookChannelType } from "../shared/webhook-templates.ts";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(network, prefix, "ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) blocked.addSubnet(network, prefix, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
  return false;
}

export function validateWebhookUrl(raw: string, allowPrivate = !isPublicSite && config.webhookAllowPrivate): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Webhook 地址无效"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || raw.length > 500) {
    throw new Error("Webhook 必须是无用户名、密码或片段的 HTTP(S) 地址");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isCloudMetadataHost(host)) throw new Error("Webhook 不允许指向云端元数据地址");
  if (!allowPrivate && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || (isIP(host) && !isPublicAddress(host)))) {
    throw new Error("Webhook 不允许访问本机、内网或保留地址");
  }
  return url;
}

export type ResolvedAddress = { address: string; family: number };
export async function resolveWebhookTarget(url: URL, resolver = lookup, allowPrivate = !isPublicSite && config.webhookAllowPrivate): Promise<ResolvedAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolver(host, { all: true, verbatim: true });
  if (addresses.some((a) => isCloudMetadataAddress(a.address))) {
    throw new Error("Webhook 不允许指向云端元数据地址");
  }
  if (!addresses.length || (!allowPrivate && addresses.some((a) => !isPublicAddress(a.address)))) {
    throw new Error("Webhook 域名解析到了内网或保留地址");
  }
  return addresses[0]!;
}

const WEBHOOK_RESPONSE_LIMIT = 64 * 1024;

/**
 * 模板渠道的响应体业务失败判定：PushMe 等接收端在凭据错误时仍返回 HTTP 200，
 * 只在 JSON 体里写 success=false（或非 true）。只对已知渠道做这项检查，
 * 其余渠道保持「2xx 即成功」的既有语义。返回 null 表示未发现业务失败。
 */
export function webhookResponseFailure(type: WebhookChannelType | undefined, body: string): string | null {
  if (type !== "pushme" || !body.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (!("success" in record) || record.success === true) return null;
  const detail = [record.message, record.msg, record.error, record.info].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  return `PushMe 返回业务失败（success=${JSON.stringify(record.success)}）${detail ? `：${detail.slice(0, 200)}` : ""}`;
}
/** DNS validated once, then pinned in the actual socket lookup; redirects are never followed. */
export async function postWebhook(
  urlString: string,
  text: string,
  secret = "",
  resolver = lookup,
  options: { type?: WebhookChannelType; template?: string } = {},
): Promise<void> {
  const url = validateWebhookUrl(urlString);
  const payload = buildWebhookPayload(text, { type: options.type, template: options.template, secret });
  const signal = AbortSignal.timeout(15_000);
  const target = await Promise.race([
    resolveWebhookTarget(url, resolver),
    new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Webhook DNS 查询超时")), { once: true })),
  ]);
  await new Promise<void>((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = request(url, {
      method: "POST",
      agent: false,
      signal,
      headers: { "content-type": "application/json", ...(secret ? { "x-radar-secret": secret } : {}) },
      lookup: (_hostname, options, callback) => {
        if (options.all) {
          (callback as unknown as (err: null, addresses: ResolvedAddress[]) => void)(null, [target]);
        } else callback(null, target.address, target.family);
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 200 && status < 300 && options.type === "pushme") {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => { if (body.length < WEBHOOK_RESPONSE_LIMIT) body += chunk; });
        res.on("end", () => {
          const failure = webhookResponseFailure(options.type, body);
          if (failure) reject(new Error(failure));
          else resolve();
        });
        res.on("error", reject);
        return;
      }
      res.destroy();
      if (status >= 200 && status < 300) resolve();
      else reject(new Error(status >= 300 && status < 400 ? "Webhook 不允许重定向，请填写最终地址" : `Webhook 返回 ${status}`));
    });
    req.on("error", reject);
    req.end(payload);
  });
}
