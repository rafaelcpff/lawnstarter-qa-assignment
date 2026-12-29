// @ts-nocheck
import { test, expect } from '@playwright/test';

test('customer sees confirmation', { tag: ['@gate'] }, async ({ page }) => {
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
});
