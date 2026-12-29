import { expect, type Page } from '@playwright/test';

export class QuoteQuestionsPage {
  constructor(private readonly page: Page) {}

  async open(url: string) {
    await this.page.goto(url);
    // The URL redirects to /cart/<id>/quote-questions after a loading interstitial.
    await expect(this.page.getByText("Let's customize your quote")).toBeVisible({ timeout: 60_000 });
  }

  async selectArea(area: 'Full Yard' | 'Front-yard' | 'Backyard' | 'Left side' | 'Right side') {
    // The checkbox role is aria-disabled in the app; the label text is the working click target.
    await this.page.getByText(area, { exact: true }).click();
  }

  /** react-select comboboxes have no accessible name, so scope them via their question label. */
  async setShrubCount(question: RegExp, count: number) {
    const field = this.page.getByTestId('label').filter({ hasText: question }).locator('..');
    await field.getByRole('combobox').click();
    await this.page.getByRole('option', { name: String(count), exact: true }).click();
    await expect(field).toContainText(String(count));
  }

  async getQuote() {
    await this.page.getByRole('button', { name: 'Get My Quote' }).click();
  }
}
