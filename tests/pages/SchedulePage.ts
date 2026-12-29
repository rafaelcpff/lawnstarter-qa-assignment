import { expect, type Page } from '@playwright/test';

export class SchedulePage {
  constructor(private readonly page: Page) {}

  async expectLoaded() {
    await expect(this.page.getByText('Pick your Bush Trimming plan')).toBeVisible({ timeout: 60_000 });
  }

  async selectFrequency(name: 'Monthly' | 'One Time' | 'Weekly' | 'Every 2 Weeks' | 'Every 2 Months' | 'Every 3 Months') {
    await this.page.getByRole('button', { name: new RegExp(`^${name}\\b`) }).click();
  }

  /**
   * Picks the first selectable day of next month, guaranteeing a date different from the default.
   *
   * The MUI popover is unreliable under load: it can swallow the first 'Next month' click while animating
   * open, or close itself. The whole open -> navigate -> pick -> verify sequence is therefore retried as a
   * unit (toPass) and verified on the outcome (the input value), not on the clicks.
   */
  async selectNewStartDate(): Promise<string> {
    const input = this.page.getByRole('textbox', { name: /EEEE/ });
    const calendar = this.page.getByRole('dialog');
    const before = await input.inputValue();
    const monthLabel = () =>
      calendar.getByRole('grid').evaluate((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent ?? '');

    await expect(async () => {
      if (!(await calendar.isVisible())) await this.page.getByRole('button', { name: /Choose date/ }).click();
      await expect(calendar).toBeVisible({ timeout: 3_000 });
      const currentMonth = await monthLabel();
      await calendar.getByRole('button', { name: 'Next month' }).click({ timeout: 3_000 });
      await expect.poll(monthLabel, { timeout: 3_000 }).not.toBe(currentMonth);
      // e2e-allow:nth-locator intent is literally "the first selectable day"; any enabled day is valid
      await calendar.getByRole('gridcell', { name: /^\d+$/, disabled: false }).first().click({ timeout: 3_000 });
      await expect(input).not.toHaveValue(before, { timeout: 3_000 });
    }).toPass({ timeout: 40_000 });
    return input.inputValue();
  }

  async continue() {
    await this.page.getByRole('button', { name: 'Continue' }).click();
  }
}
