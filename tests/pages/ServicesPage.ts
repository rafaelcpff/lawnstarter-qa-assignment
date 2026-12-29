import { expect, test, type Page } from '@playwright/test';

export class ServicesPage {
  constructor(private readonly page: Page) {}

  async expectLoaded() {
    await expect(this.page).toHaveURL(/dev-my\.lawnstarter\.com\/services/, { timeout: 60_000 });
  }

  /**
   * Right after onboarding, /services intermittently renders "No services yet" even though the booking succeeded
   * (stale list / read-model lag; a reload shows the service). Reload until the service shows up and return how many
   * reloads were needed, so the test can annotate it: tolerated here, but visible in the report as a product finding.
   */
  async waitForService(service: string): Promise<number> {
    const title = this.page.getByText(service, { exact: true }).filter({ visible: true });
    const empty = this.page.getByText('No services yet');
    let reloads = 0;
    await expect(async () => {
      if (await empty.isVisible()) { reloads++; await this.page.reload(); }
      await expect(title).not.toHaveCount(0, { timeout: 6_000 });
    }).toPass({ timeout: 60_000 });
    if (reloads) {
      const description = `/services showed "No services yet" right after booking; needed ${reloads} reload(s)`;
      try { test.info().annotations.push({ type: 'issue', description }); } catch { console.warn(description); } // outside a test run (tooling)
    }
    return reloads;
  }

  async expectService(service: string, frequency: string) {
    // The title also exists in hidden duplicates (collapsed card / mobile header): only visible ones count.
    await expect(this.page.getByText(service, { exact: true }).filter({ visible: true })).not.toHaveCount(0);
    // The DOM renders "Active:" and the frequency in separate nodes (no space between), hence \s*.
    await expect(this.page.getByText(new RegExp(`Active:\\s*${frequency}`))).toBeVisible();
  }

  /**
   * Mobile shows only a list card on /services; the details (quote details, pro status) open on tap.
   * Desktop shows list and details side by side, so nothing to do there.
   */
  async openServiceDetails(service: string) {
    const details = this.page.getByText('Quote Details');
    if (!(await details.isVisible())) await this.page.getByText(service, { exact: true }).filter({ visible: true }).click();
    await expect(details).toBeVisible();
  }

  async expectQuoteDetail(label: RegExp, value: string) {
    await expect(this.page.getByText(label)).toBeVisible(); // toContainText alone would also pass on hidden text
    // The value is rendered in a sibling of the label: assert on their shared parent.
    await expect(this.page.getByText(label).locator('..')).toContainText(value);
  }
}
