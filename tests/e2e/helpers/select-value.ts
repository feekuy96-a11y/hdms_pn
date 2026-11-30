import type { Locator, Page } from "@playwright/test";

/** For data-flow tests: read or set the submitted value independently of its label.
 * Picker interaction tests use the visible combobox and listbox directly. */
export function selectBackingFor(field: Locator) {
  const page = field.page();
  return field.and(page.locator("select")).or(
    field.and(page.locator("[data-hdms-combobox]"))
      .locator("xpath=ancestor::*[@data-hdms-select][1]").locator("select[data-hdms-select-value]"),
  );
}

export function selectValue(scope: Page | Locator, options?: { name?: string | RegExp; exact?: boolean }) {
  return selectBackingFor(scope.getByRole("combobox", options));
}
