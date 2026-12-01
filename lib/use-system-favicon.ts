import { useEffect } from "react";

export function useSystemFavicon(logoUrl?: string, systemName?: string, agencyName?: string) {
  useEffect(() => {
    if (systemName) document.title = agencyName ? `${systemName} | ${agencyName}` : systemName;
  }, [systemName, agencyName]);

  useEffect(() => {
    if (!logoUrl) return;

    // Keep data images and signed image URLs byte-for-byte intact. The
    // default Next.js icon describes an SVG, not the uploaded logo.
    const links = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
    if (links.length === 0) {
      const link = document.createElement("link");
      link.rel = "icon";
      link.href = logoUrl;
      document.head.appendChild(link);
      return () => { link.remove(); };
    }

    const attributes = ["href", "type", "sizes"] as const;
    const original = links.map((link) => attributes.map((name) => link.getAttribute(name)));
    links.forEach((link) => {
      link.removeAttribute("type");
      link.removeAttribute("sizes");
      link.href = logoUrl;
    });

    return () => {
      links.forEach((link, index) => {
        attributes.forEach((name, attributeIndex) => {
          const value = original[index][attributeIndex];
          if (value === null) link.removeAttribute(name);
          else link.setAttribute(name, value);
        });
      });
    };
  }, [logoUrl]);
}
