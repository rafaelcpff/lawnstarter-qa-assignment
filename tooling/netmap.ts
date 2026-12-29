/**
 * Network map: drives the sign-up flow (via the page objects) and records every FIRST-PARTY API call:
 * method, URL, GraphQL operation (name, variables, query), status, response body (truncated), timing.
 * Output: recon-output/netmap/<flow>.json  (git-ignored raw)  - summarise by hand into docs/api-map/.
 * Usage: npm run netmap [-- --project=mobile|desktop]
 * (Stands in for browser DevTools / "Claude in Chrome" network inspection; repeatable and diffable.)
 */
import { chromium, devices } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { SIGNUP_URL, uniqueEmail } from '../tests/fixtures/test-data.ts';
import { QuoteQuestionsPage } from '../tests/pages/QuoteQuestionsPage.ts';
import { SchedulePage } from '../tests/pages/SchedulePage.ts';
import { AccountPaymentPage } from '../tests/pages/AccountPaymentPage.ts';
import { OnboardingPage } from '../tests/pages/OnboardingPage.ts';
import { ServicesPage } from '../tests/pages/ServicesPage.ts';

const FIRST_PARTY = /lawnstarter\.com/;
const NOISE = /\.(js|css|png|jpe?g|svg|woff2?|ico|map)(\?|$)/;
const desktop = process.argv.includes('--project=desktop');

const browser = await chromium.launch();
const ctx = await browser.newContext(desktop ? { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } : { ...devices['Pixel 7'] });
const page = await ctx.newPage();
const calls: unknown[] = [];
const t0 = Date.now();
let step = 'start';

page.on('response', async (res) => {
  const req = res.request();
  const url = req.url();
  if (!FIRST_PARTY.test(url) || NOISE.test(url) || !['fetch', 'xhr', 'document'].includes(req.resourceType())) return;
  let post: { operationName?: string; variables?: unknown; query?: string } | undefined;
  try { post = req.postDataJSON(); } catch { /* not JSON */ }
  const body = await res.text().catch(() => '');
  calls.push({
    t: Date.now() - t0, step, method: req.method(), url, status: res.status(), type: req.resourceType(),
    location: res.headers()['location'],
    gql: post?.query ? { operationName: post.operationName, variables: post.variables, query: post.query.slice(0, 1500) } : undefined,
    response: body.slice(0, 2500),
  });
});

const quote = new QuoteQuestionsPage(page); const schedule = new SchedulePage(page);
const account = new AccountPaymentPage(page); const onboarding = new OnboardingPage(page); const services = new ServicesPage(page);
step = '1 open + quote questions'; await quote.open(SIGNUP_URL); await quote.selectArea('Full Yard');
await quote.setShrubCount(/less than 5 ft tall/, 3); await quote.setShrubCount(/between 5 ft to 10 ft tall/, 0); await quote.setShrubCount(/more than 10 ft tall/, 0);
step = '2 get quote'; await quote.getQuote();
step = '3 scheduling'; await schedule.expectLoaded(); await schedule.selectFrequency('Every 2 Months'); await schedule.selectNewStartDate(); await schedule.continue();
step = '4 account+payment'; await account.expectLoaded(); await account.enterEmail(uniqueEmail()); await account.enterCard(); await account.acceptTerms();
step = '5 book'; await account.bookNow();
step = '6 onboarding'; await onboarding.expectExtraServices(); await onboarding.skipExtraServices(); await onboarding.saveProperty();
step = '7 services'; await services.expectLoaded(); await services.waitForService('Bush Trimming');
await page.waitForTimeout(2000);

mkdirSync('recon-output/netmap', { recursive: true });
writeFileSync(`recon-output/netmap/signup-bush-trimming${desktop ? '-desktop' : ''}.json`, JSON.stringify(calls, null, 2));
const summary = new Map<string, number>();
for (const c of calls as Array<{ step: string; method: string; url: string; status: number; gql?: { operationName?: string } }>)
  { const k = `${c.step} | ${c.method} ${new URL(c.url).host}${new URL(c.url).pathname} ${c.gql?.operationName ?? ''} -> ${c.status}`; summary.set(k, (summary.get(k) ?? 0) + 1); }
for (const [k, n] of summary) console.log(`${n}x ${k}`);
await browser.close();
