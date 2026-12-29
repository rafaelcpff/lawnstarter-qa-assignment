import { expect, type Page } from '@playwright/test';

export class ServicesPage {
  constructor(private readonly page: Page) {}

  async expectLoaded() {
    await expect(this.page).toHaveURL(/dev-my\.lawnstarter\.com\/services/, { timeout: 60_000 });
  }

  async expectService(service: string, frequency: string) {
    // The title also exists in hidden duplicates (collapsed card / mobile header): only visible ones count.
    await expect(this.page.getByText(service, { exact: true }).filter({ visible: true })).not.toHaveCount(0);
    // The DOM renders "Active:" and the frequency in separate nodes (no space between), hence \s*.
    await expect(this.page.getByText(new RegExp(`Active:\\s*${frequency}`))).toBeVisible();
  }

  async expectQuoteDetail(label: RegExp, value: string) {
    // The value is rendered in a sibling of the label: assert on their shared parent.
    await expect(this.page.getByText(label).locator('..')).toContainText(value);
  }
}
