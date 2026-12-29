import { expect, type Page } from '@playwright/test';
import { TEST_CARD } from '../fixtures/test-data';

export class AccountPaymentPage {
  constructor(private readonly page: Page) {}

  async expectLoaded() {
    await expect(this.page.getByText('Create your account')).toBeVisible({ timeout: 60_000 });
  }

  async enterEmail(email: string) {
    await this.page.getByRole('textbox', { name: 'Email address' }).fill(email);
  }

  async enterCard(card = TEST_CARD) {
    // Stripe renders two iframes with the same title; the card inputs live in the 'accessory-target' one.
    const stripe = this.page.frameLocator('iframe[title="Secure payment input frame"][src*="elements-inner-accessory-target"]');
    await stripe.getByRole('textbox', { name: 'Card number' }).fill(card.number);
    await stripe.getByRole('textbox', { name: 'Expiration date' }).fill(card.expiry);
    await stripe.getByRole('textbox', { name: 'Security code' }).fill(card.cvc);
  }

  /**
   * The terms checkbox is rendered as a div with aria-disabled="true" (app a11y defect), so Playwright's
   * actionability check refuses locator.click(). A real mouse click on its box works once it is in view.
   */
  async acceptTerms() {
    const box = this.page.getByRole('checkbox');
    await box.scrollIntoViewIfNeeded();
    const rect = await box.boundingBox();
    if (!rect) throw new Error('terms checkbox has no bounding box');
    await this.page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(box).toHaveAttribute('aria-label', 'Checked');
  }

  async bookNow() {
    await this.page.getByRole('button', { name: 'Book Now' }).click();
  }
}
