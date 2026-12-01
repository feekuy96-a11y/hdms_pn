export function canUseConfiguredLongdoPreview(
  flag: string | undefined,
  origin: string,
  configuredOrigin: string | undefined,
  key: string | undefined
): key is string {
  if (flag !== "1" || !configuredOrigin || origin !== configuredOrigin ||
      typeof key !== "string" || !/^[a-zA-Z0-9_-]{12,128}$/.test(key)) return false;
  try {
    const target = new URL(configuredOrigin);
    const host = target.hostname.replace(/\.$/, "");
    const isLoopback = host === "[::1]" || /^127\./.test(host) || host === "localhost" || host.endsWith(".localhost");
    return target.protocol === "https:" && target.origin === configuredOrigin &&
      !isLoopback && host !== "github.io" && !host.endsWith(".github.io");
  } catch {
    return false;
  }
}
