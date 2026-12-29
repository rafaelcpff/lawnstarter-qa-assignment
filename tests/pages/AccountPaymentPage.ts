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
    // Desktop renders an accordion with "Card" expanded; mobile renders tabs (Card / Bank / Google Pay) whose
    // accordion can be collapsed (or re-collapse while Stripe re-renders between fields).
    const cardMethod = stripe.getByRole('button', { name: 'Card', exact: true });
    await expect(cardMethod).toBeVisible({ timeout: 30_000 });

    // Each field: (re)open the Card form if it is collapsed, fill, verify the digits stuck. Retried as a unit.
    const fill = async (name: string | RegExp, value: string) => {
      const field = stripe.getByRole('textbox', { name });
      await expect(async () => {
        // Decide on the header's state, not on field visibility: during Stripe's re-render a field can be briefly
        // invisible while the form is open, and pressing Enter then would collapse it.
        if ((await cardMethod.getAttribute('aria-expanded', { timeout: 3_000 })) === 'false') {
          // Pointer clicks/taps on the mobile accordion header are ignored by Stripe's iframe (found on the
          // Pixel 7 profile); keyboard activation is reliable and is what assistive tech uses.
          await cardMethod.focus({ timeout: 3_000 });
          await cardMethod.press('Enter', { timeout: 3_000 });
        }
        // Real keystrokes instead of fill(): on mobile the Stripe iframe is clipped (fixed height, narrow), which
        // leaves "Security code" below the cut-off, so fill()'s visibility check never passes. Focus works anyway.
        await field.focus({ timeout: 8_000 });
        await this.page.keyboard.press('ControlOrMeta+a');
        await this.page.keyboard.type(value, { delay: 15 });
        await expect.poll(async () => (await field.inputValue()).replace(/\D/g, ''), { timeout: 2_000 }).toBe(value.replace(/\D/g, ''));
      }).toPass({ timeout: 30_000 });
    };
    await fill('Card number', card.number);
    // Accessible name differs by layout: "Expiration date" (desktop) vs "Expiration (MM/YY)" (mobile).
    await fill(/^Expiration/, card.expiry);
    await fill('Security code', card.cvc);
  }

  /**
   * The terms checkbox is rendered as a div with aria-disabled="true" (app a11y defect), so Playwright's
   * actionability check refuses locator.click(). A real mouse click on its box works once it is in view.
   */
  async acceptTerms() {
    const box = this.page.getByRole('checkbox');
    // Centre it: on mobile a sticky "Book Now" bar covers the bottom of the viewport, where
    // scrollIntoViewIfNeeded() may leave the checkbox. Retry as a unit and verify the state change.
    await expect(async () => {
      await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const rect = await box.boundingBox();
      if (!rect) throw new Error('terms checkbox has no bounding box');
      await this.page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(box).toHaveAttribute('aria-label', 'Checked', { timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
  }

  async bookNow() {
    await this.page.getByRole('button', { name: 'Book Now' }).click();
  }
}
