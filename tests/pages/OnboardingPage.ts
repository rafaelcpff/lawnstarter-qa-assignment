import { expect, type Page } from '@playwright/test';

export class OnboardingPage {
  constructor(private readonly page: Page) {}

  async expectExtraServices() {
    await expect(this.page).toHaveURL(/dev-my\.lawnstarter\.com\/onboarding\/extra-services/, { timeout: 90_000 });
  }

  async skipExtraServices() {
    await this.page.getByRole('button', { name: 'Skip and add services later' }).click();
  }

  async saveProperty() {
    await expect(this.page.getByText('Property Details', { exact: true })).toBeVisible();
    await this.page.getByRole('button', { name: 'Save & continue' }).click();
  }
}
