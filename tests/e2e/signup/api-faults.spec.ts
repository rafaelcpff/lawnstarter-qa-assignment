import { test, expect } from '@playwright/test';
import { SIGNUP_URL, uniqueEmail } from '../../fixtures/test-data';
import { gqlData, gqlError, httpFault, injectFault } from '../../fixtures/api-faults';
import { QuoteQuestionsPage } from '../../pages/QuoteQuestionsPage';
import { SchedulePage } from '../../pages/SchedulePage';
import { AccountPaymentPage } from '../../pages/AccountPaymentPage';

/**
 * Integration tests with injected API faults (5xx / GraphQL errors / "not available"): we cannot (and must not) break
 * the real server, so the sign-up API is intercepted at the browser. Invariants for every fault:
 *   1. the customer is told something went wrong (never a silent failure),
 *   2. the funnel does not advance past the failing step,
 *   3. no order is created / the customer never reaches onboarding.
 * Network map: docs/api-map/signup-bush-trimming.md.
 */

const OOPS = /Oops, something went wrong/;

async function answerQuoteQuestions(page: import('@playwright/test').Page) {
  const quote = new QuoteQuestionsPage(page);
  await quote.open(SIGNUP_URL);
  await quote.selectArea('Full Yard');
  await quote.setShrubCount(/less than 5 ft tall/, 3);
  await quote.setShrubCount(/between 5 ft to 10 ft tall/, 0);
  await quote.setShrubCount(/more than 10 ft tall/, 0);
  return quote;
}

async function reachPayment(page: import('@playwright/test').Page) {
  const quote = await answerQuoteQuestions(page);
  await quote.getQuote();
  const schedule = new SchedulePage(page);
  await schedule.expectLoaded();
  await schedule.selectFrequency('Every 2 Months');
  await schedule.selectNewStartDate();
  await schedule.continue();
  const account = new AccountPaymentPage(page);
  await account.expectLoaded();
  await account.enterEmail(uniqueEmail());
  await account.enterCard();
  await account.acceptTerms();
  return account;
}

test.describe('sign-up survives API faults', () => {
  test('creating the prospect fails with 500: error shown, stays on contact step', { tag: ['@integration', '@regression', '@5xx'] }, async ({ page }) => {
    const create = await injectFault(page, 'CreateProspect', httpFault(500));
    await page.goto(SIGNUP_URL);
    await expect(page.getByText(OOPS)).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/cart\/contact-info/);
    expect(create.faulted).toBeGreaterThan(0);
  });

  test('creating the prospect returns a GraphQL error: error shown, stays on contact step', { tag: ['@integration', '@regression', '@4xx'] }, async ({ page }) => {
    await injectFault(page, 'CreateProspect', gqlError('Validation failed'));
    await page.goto(SIGNUP_URL);
    await expect(page.getByText(OOPS)).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/cart\/contact-info/);
  });

  test('address not serviceable: customer is told no quote is possible', { tag: ['@integration', '@regression'] }, async ({ page }) => {
    await injectFault(page, 'CheckServiceAvailability', gqlData({ checkServiceAvailability: [{ zipcode: '32808', serviceType: 'yard_bush_trimming', brandId: 'lawnstarter', isAvailable: false }] }));
    await page.goto(SIGNUP_URL);
    await expect(page.getByText("We can't provide a quote for this address")).toBeVisible({ timeout: 60_000 });
    await expect(page).not.toHaveURL(/quote-questions/);
  });

  test('pricing returns 503: error shown, no quote page', { tag: ['@integration', '@gate', '@5xx'] }, async ({ page }) => {
    await injectFault(page, 'GenerateDynamicPrices', httpFault(503, { message: 'Service Unavailable' }));
    const quote = await answerQuoteQuestions(page);
    await quote.getQuote();
    await expect(page.getByText(OOPS)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/quote-questions/);
    await expect(page.getByText('Pick your Bush Trimming plan')).toBeHidden();
  });

  test('pricing returns a GraphQL error: customer is told to start a new sign-up', { tag: ['@integration', '@regression', '@4xx'] }, async ({ page }) => {
    await injectFault(page, 'GenerateDynamicPrices', gqlError('Prospect not found.'));
    const quote = await answerQuoteQuestions(page);
    await quote.getQuote();
    await expect(page.getByText('This signup link is no longer valid')).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/quote-questions/);
  });

  test('accepting the estimate returns 500: error shown, customer stays on scheduling', { tag: ['@integration', '@regression', '@5xx'] }, async ({ page }) => {
    await injectFault(page, 'AcceptEstimates', httpFault(500));
    const quote = await answerQuoteQuestions(page);
    await quote.getQuote();
    const schedule = new SchedulePage(page);
    await schedule.expectLoaded();
    await schedule.selectFrequency('Every 2 Months');
    await schedule.selectNewStartDate();
    await schedule.continue();
    await expect(page.getByText(OOPS)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/scheduling/);
  });

  test('booking returns 500: error shown, no order, customer never reaches onboarding', { tag: ['@integration', '@gate', '@5xx'] }, async ({ page }) => {
    const submit = await injectFault(page, 'SubmitProspectAsOrder', httpFault(500));
    const account = await reachPayment(page);
    await account.bookNow();
    await expect(page.getByText(OOPS)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/account-and-payment/);
    expect(submit.faulted).toBe(1); // the booking was attempted once and never went through
  });

  test('booking is declined by the API: the reason is shown and the customer can retry successfully', { tag: ['@integration', '@regression', '@4xx'] }, async ({ page }) => {
    const submit = await injectFault(page, 'SubmitProspectAsOrder', gqlError('Your card was declined.'), 1);
    const account = await reachPayment(page);
    await account.bookNow();
    await expect(page.getByText('Your card was declined.')).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/account-and-payment/);
    // Recovery: the card form is cleared after a failed submit (Stripe setup intent consumed), so the customer
    // re-enters the card. The fault fires once; the second attempt reaches the real API and books.
    await account.enterCard();
    await account.bookNow();
    await expect(page).toHaveURL(/dev-my\.lawnstarter\.com\/onboarding/, { timeout: 90_000 });
    expect(submit.faulted).toBe(1);
    expect(submit.calls).toBeGreaterThanOrEqual(2);
  });
});
