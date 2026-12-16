import { isIP } from "node:net";

const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata.goog", "metadata", "metadata.tencentyun.com"]);
const METADATA_IPV4 = new Set(["169.254.169.254", "169.254.170.2", "169.254.0.23", "100.100.100.200", "192.0.0.192"]);

function isCloudMetadataIpv4(v4: string): boolean {
  if (METADATA_IPV4.has(v4)) return true;
  return isIP(v4) === 4 && v4.startsWith("169.254.");
}

/** 云端元数据地址（IMDS）永不放行：WEBHOOK_ALLOW_PRIVATE 也不能打开。 */
export function isCloudMetadataAddress(address: string): boolean {
  const lower = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (isCloudMetadataIpv4(lower)) return true;
  if (lower.startsWith("::ffff:")) {
    const v4 = lower.slice(7);
    if (isCloudMetadataIpv4(v4)) return true;
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v4);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const lo = Number.parseInt(hexMatch[2]!, 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      if (isCloudMetadataIpv4(dotted)) return true;
    }
  }
  return lower === "fd00:ec2::254";
}

export function isCloudMetadataHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  return METADATA_HOSTS.has(clean) || isCloudMetadataAddress(clean);
}
