import { useEffect } from "react";

export function useSystemFavicon(logoUrl?: string, systemName?: string, agencyName?: string) {
  useEffect(() => {
    if (systemName) document.title = agencyName ? `${systemName} | ${agencyName}` : systemName;
  }, [systemName, agencyName]);

  useEffect(() => {
    if (!logoUrl) return;

    // Keep data images and signed image URLs intact. Own one icon node and
    // suppress defaults, including icons Next may insert after hydration.
    const logo = document.createElement("link");
    logo.rel = "icon";
    logo.dataset.systemFavicon = "true";
    logo.href = logoUrl;
    const fallbackLinks = new Map<HTMLLinkElement, string>();
    const syncIcons = () => {
      for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')) {
        if (link === logo) continue;
        if (!fallbackLinks.has(link)) fallbackLinks.set(link, link.rel);
        link.removeAttribute("rel");
      }
      if (logo.parentNode !== document.head) document.head.appendChild(logo);
    };
    syncIcons();
    const observer = new MutationObserver((changes) => {
      const affectsIcons = changes.some((change) =>
        change.target === document.head || change.target === logo ||
        (change.type === "attributes" && change.target instanceof HTMLLinkElement) ||
        Array.from(change.addedNodes).some((node) =>
          node instanceof Element && (node.matches('link[rel~="icon"]') || node.querySelector('link[rel~="icon"]'))
        )
      );
      if (affectsIcons) syncIcons();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["rel"] });
    return () => {
      observer.disconnect();
      logo.remove();
      for (const [link, rel] of fallbackLinks) link.rel = rel;
    };
  }, [logoUrl]);
}
