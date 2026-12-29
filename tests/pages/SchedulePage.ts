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
   * Two layouts share one flow:
   *  - desktop: text field + "Choose date" button open a popover; picking a day closes it.
   *  - mobile:  tapping the field opens a modal "Select date" with Cancel/OK; the value only updates on OK.
   * The MUI picker is also unreliable under load (swallows the first click, popover closes on scroll), so the
   * whole open -> navigate -> pick -> confirm -> verify sequence is retried as a unit (toPass) and verified on
   * the outcome (the input value), not on the clicks.
   */
  async selectNewStartDate(): Promise<string> {
    // Desktop name is the placeholder "EEEE, MMMM DD, YYYY"; mobile name is "Choose date, selected date is ...".
    const input = this.page.getByRole('textbox', { name: /EEEE|Choose date/ });
    const openButton = this.page.getByRole('button', { name: /Choose date/ });
    const calendar = this.page.getByRole('dialog');
    const before = await input.inputValue();
    const monthLabel = () =>
      calendar.getByRole('grid').evaluate((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent ?? '');

    await expect(async () => {
      if (!(await calendar.isVisible())) {
        if (await openButton.count()) await openButton.click();
        else await input.click();
      }
      await expect(calendar).toBeVisible({ timeout: 3_000 });
      const currentMonth = await monthLabel();
      await calendar.getByRole('button', { name: 'Next month' }).click({ timeout: 3_000 });
      await expect.poll(monthLabel, { timeout: 3_000 }).not.toBe(currentMonth);
      // e2e-allow:nth-locator intent is literally "the first selectable day"; any enabled day is valid
      await calendar.getByRole('gridcell', { name: /^\d+$/, disabled: false }).first().click({ timeout: 3_000 });
      const ok = calendar.getByRole('button', { name: 'OK', exact: true });
      if (await ok.isVisible()) await ok.click({ timeout: 3_000 }); // mobile modal needs explicit confirmation
      await expect(calendar).toBeHidden({ timeout: 3_000 });
      await expect(input).not.toHaveValue(before, { timeout: 3_000 });
    }).toPass({ timeout: 40_000 });
    return input.inputValue();
  }

  async continue() {
    await this.page.getByRole('button', { name: 'Continue' }).click();
  }
}
