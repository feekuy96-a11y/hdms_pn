import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const logo = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDiaKKKzPkz/9k=";

for (const hasLogo of [true, false]) {
  test(`public browser tab uses ${hasLogo ? "the intact agency logo" : "the default icon without a logo"}`, async ({ page }) => {
    await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({
      json: { updatedAt: new Date().toISOString(), floodRoutes: [], detourRoutes: [], timelineUpdates: [],
        mitigationProjects: [], highwayLayers: [], offices: [],
        systemSettings: { name: "ทดสอบโลโก้", org: "แขวงทางหลวงปัตตานี", ...(hasLogo ? { logoUrl: logo } : {}) } },
    }));
    await Promise.all([page.waitForResponse(/\/functions\/v1\/hdms-api\/?$/), page.goto(`${process.env.BASE_PATH || ""}/`)]);
    const icon = hasLogo ? page.locator('link[data-system-favicon="true"]') : page.locator('head link[rel~="icon"]').last();
    if (!hasLogo) {
      await expect(icon).toHaveAttribute("href", /\/icon\.svg(?:\?|$)/);
      return;
    }
    await expect(icon).toHaveAttribute("href", logo);
    expect(await icon.getAttribute("type")).toBeNull();
    expect(await icon.getAttribute("sizes")).toBeNull();
    const width = await icon.evaluate(async (node: HTMLLinkElement) => {
      const image = new Image();
      image.src = node.href;
      await image.decode();
      return image.naturalWidth;
    });
    expect(width).toBe(16);
    // Next may add its default icon after the application config has loaded.
    await page.evaluate(() => {
      const late = document.createElement("link");
      late.rel = "icon";
      late.href = "/late-default.svg";
      document.head.appendChild(late);
    });
    await expect(page.locator('link[rel~="icon"]')).toHaveCount(1);
    await expect(icon).toHaveAttribute("href", logo);
  });
}
