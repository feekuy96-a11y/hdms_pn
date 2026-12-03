/** This public Pages link is an entry point only, never authorization. */
export function resolveAdminOwnerDetourEntry(value: string | undefined): string | undefined {
  // Match the registered editor's dedicated Sites hostname class, not unrestricted
  // chatgpt.site, and accept only a canonical HTTPS origin with optional root slash.
  // The selected namespace is injected at qualified release, not kept in source.
  if (!value || !/^https:\/\/hdms-owner-detour-editor\.[a-z0-9]{1,63}\.chatgpt\.site\/?$/u.test(value)) return;
  const url = new URL(value);
  if (value !== url.origin && value !== url.href) return;
  return url.href;
}
