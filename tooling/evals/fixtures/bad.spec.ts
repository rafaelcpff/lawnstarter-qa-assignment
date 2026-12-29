// Deliberately bad fixture for e2e-code-review evals. Excluded from lint/typecheck.
// @ts-nocheck
import { test, expect } from '@playwright/test';

test.only('signup', async ({ page }) => {
  await page.goto('https://dev-signup-web.lawnstarter.com/cart');
  await page.waitForLoadState('networkidle');
  await page.locator('xpath=//div[3]/button').click({ force: true });
  await page.locator('.item').nth(2).click();
  await page.waitForTimeout(5000);
  await page.fill('#email', 'jay@test.com');
});
