import { test, expect } from '@playwright/test';
import { SIGNUP_URL, uniqueEmail } from '../../fixtures/test-data';
import { QuoteQuestionsPage } from '../../pages/QuoteQuestionsPage';
import { SchedulePage } from '../../pages/SchedulePage';
import { AccountPaymentPage } from '../../pages/AccountPaymentPage';
import { OnboardingPage } from '../../pages/OnboardingPage';
import { ServicesPage } from '../../pages/ServicesPage';

// Risk: R1 (quote), R2 (scheduling), R3 (payment + account creation), R4 (onboarding), R5 (service visible)
test(
  'new customer signs up for bush trimming and sees the service in My Services',
  { tag: ['@gate', '@signup'] },
  async ({ page }) => {
    const quote = new QuoteQuestionsPage(page);
    const schedule = new SchedulePage(page);
    const account = new AccountPaymentPage(page);
    const onboarding = new OnboardingPage(page);
    const services = new ServicesPage(page);

    await test.step('Select bush trimming options: full yard, 3 small shrubs', async () => {
      await quote.open(SIGNUP_URL);
      await quote.selectArea('Full Yard');
      await quote.setShrubCount(/less than 5 ft tall/, 3);
      await quote.setShrubCount(/between 5 ft to 10 ft tall/, 0);
      await quote.setShrubCount(/more than 10 ft tall/, 0);
      await quote.getQuote();
    });

    await test.step('Schedule every 2 months with a new start date', async () => {
      await schedule.expectLoaded();
      await schedule.selectFrequency('Every 2 Months');
      await schedule.selectNewStartDate();
      await schedule.continue();
    });

    await test.step('Create account, pay with test card, accept terms and book', async () => {
      await account.expectLoaded();
      await account.enterEmail(uniqueEmail());
      await account.enterCard();
      await account.acceptTerms();
      await account.bookNow();
    });

    await test.step('Skip extra services and save property details', async () => {
      await onboarding.expectExtraServices();
      await onboarding.skipExtraServices();
      await onboarding.saveProperty();
    });

    await test.step('Bush trimming is listed in My Services with the chosen plan', async () => {
      await services.expectLoaded();
      await services.waitForService('Bush Trimming');
      // "Every 2 months" is rendered as "Every 8 weeks" in the customer app.
      await services.expectService('Bush Trimming', 'Every 8 weeks');
      await services.openServiceDetails('Bush Trimming'); // mobile: opens the details; desktop: already visible
      await services.expectQuoteDetail(/under 5ft tall/, '3');
      await expect(page.getByText('Looking for a Pro')).toBeVisible();
    });
  },
);
