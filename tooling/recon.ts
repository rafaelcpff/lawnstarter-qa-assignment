/**
 * Page recon: opens a URL and dumps what an automation author needs per page:
 * URL, title, ARIA snapshot (roles+names = candidate locators), form fields, buttons, iframes, screenshot.
 * Usage: npm run recon -- <url> [flow-name] [step-label]
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const [url, flow = 'adhoc', step = 'step'] = process.argv.slice(2);
if (!url) { console.error('usage: npm run recon -- <url> [flow] [step]'); process.exit(2); }
const out = `recon-output/${flow}`;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForLoadState('load');
// Pages often show a loading interstitial first: wait until something interactive renders.
await page.locator('input:visible, button:visible, [role=radio]:visible').first().waitFor({ timeout: 30_000 }).catch(() => console.warn('no interactive element appeared within 30s'));
await page.waitForTimeout(1000); // recon only; never copy into tests
const aria = await page.locator('body').ariaSnapshot();
const fields = await page.$$eval('input,select,textarea,button,a[href],[role=radio],[role=combobox]', (els) =>
  els.map((e) => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type'), id: e.id, name: e.getAttribute('name'), testid: e.getAttribute('data-testid') ?? e.getAttribute('data-test'), aria: e.getAttribute('aria-label'), placeholder: e.getAttribute('placeholder'), text: (e.textContent ?? '').trim().slice(0, 60) })));
const frames = page.frames().map((f) => f.url());
writeFileSync(`${out}/${step}.md`, `# ${step}\nURL: ${page.url()}\nTitle: ${await page.title()}\n\n## ARIA snapshot\n\`\`\`yaml\n${aria}\n\`\`\`\n\n## Fields\n\`\`\`json\n${JSON.stringify(fields, null, 1)}\n\`\`\`\n\n## Frames\n${frames.join('\n')}\n`);
await page.screenshot({ path: `${out}/${step}.png`, fullPage: true });
console.log(`wrote ${out}/${step}.md (+png)`);
await browser.close();
