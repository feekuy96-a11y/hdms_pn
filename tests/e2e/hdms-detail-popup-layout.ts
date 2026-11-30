import { expect, type Locator } from "@playwright/test";

export async function expectDetailPopupLayout(dialog: Locator, panel: string, bottomOnMobile = true) {
  await expect(dialog).toHaveAttribute("data-hdms-detail-panel", panel);
  await expect.poll(() => dialog.evaluate((element, bottomOnMobile) => {
    const box = element.getBoundingClientRect();
    const container = element.parentElement!;
    const outer = container.getBoundingClientRect();
    const css = getComputedStyle(container);
    const bottom = bottomOnMobile && !matchMedia("(min-width: 40rem)").matches;
    const yDelta = bottom
      ? outer.bottom - parseFloat(css.paddingBottom) - box.bottom
      : (box.top + box.bottom - outer.top - outer.bottom) / 2;
    const xDelta = (box.left + box.right - outer.left - outer.right) / 2;
    return css.display === "grid" && box.width > 0 && box.height > 0 &&
      box.left >= outer.left && box.right <= outer.right &&
      box.top >= outer.top && box.bottom <= outer.bottom &&
      Math.abs(xDelta) <= 1 && Math.abs(yDelta) <= 1;
  }, bottomOnMobile)).toBe(true);
}
