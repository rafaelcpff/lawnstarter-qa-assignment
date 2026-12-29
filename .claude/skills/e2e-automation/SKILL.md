---
name: e2e-automation
description: Generate and validate Playwright + TypeScript E2E tests from a Gherkin feature and page recon, running them until they pass and are stable. Use when asked to automate a flow, write a Playwright test, or add an E2E test for a new user journey.
---

# E2E automation (Playwright + TypeScript)

Never hand back unrun code. The deliverable is a test that **passed locally 3x in a row**.

## Inputs
`docs/<flow>/<flow>.feature`, recon notes (`npm run recon -- <url>` or Claude-in-Chrome walkthrough), `references/conventions.md`.

## Procedure
1. **Recon first**: for every step, capture URL pattern, the stable locator (priority: `getByRole` > `getByLabel` > `getByTestId` > `getByText`; never xpath/nth/css-chains), and the state that proves the step is done (heading/url/element). Save in `recon-output/<flow>/notes.md`. Unknowns: ask the user, never guess.
2. **Page objects** in `tests/pages/<Name>Page.ts`: one per page, methods are user intents (`selectFrequency('Every 2 months')`), they own locators, no assertions except readiness (`expectLoaded`).
3. **Test data** in `tests/fixtures/test-data.ts`: unique email per run (`qa+<timestamp>-<rand>@example.com`), test card constants. No secrets in code; env overrides.
4. **Spec** in `tests/e2e/<area>/<flow>.spec.ts`: title and tags mirror the feature (`{ tag: ['@gate','@signup'] }`), use `test.step` per feature step, final assertions on the system of record.
5. **Run loop** (max 5 iterations): `npx playwright test <spec> --headed` (first) -> read failure + trace/screenshot -> fix locator/wait *root cause* (never add sleeps, never `force: true`, never raise timeouts to hide a problem).
6. **Stability**: `npx playwright test <spec> --repeat-each=3` must be 3/3 green **on every project** (mobile first, then desktop). Mobile is the primary viewport: build and debug the mobile run first.
7. `npm run typecheck && npm run lint` must be clean.
8. Run the `e2e-code-review` skill on the result; fix blocking findings.
9. Write `docs/<flow>/run-log.md`: iterations, failures + root cause, final command output summary.

## Hard rules
No `waitForTimeout`, no `networkidle`, no `force`, no xpath, no hard-coded emails, web-first assertions only (`await expect(locator).toBeVisible()`), no test-order dependence, no `test.skip` to get green. Gate tests carry `@gate`.

## Failure playbook
Element not found -> check iframe (payment), shadow DOM, or role/name mismatch in a11y tree. Date pickers -> pick the first *enabled* future date, not a hard-coded date. Third-party iframes -> `frameLocator`. Auto-complete/places inputs -> pre-filled by URL params; assert value, don't retype.

### Lessons learned from real runs (keep updating)
- **Loading interstitials / redirects**: wait for a *page-specific ready signal* (heading text), never `networkidle` or a sleep. Recon must wait for an interactive element too (`tooling/recon.ts` does).
- **Custom widgets with no accessible name** (react-select): scope through the visible question label (`getByTestId('label').filter({hasText})` -> parent -> `getByRole('combobox')`), then pick `getByRole('option')`.
- **`aria-disabled="true"` on a working control** (terms checkbox): Playwright refuses to click; do NOT use `force: true`. Scroll into view and use a real `page.mouse.click` on its bounding box, then assert the state change. Report it as an app a11y defect.
- **Popovers/date pickers** can close on scroll or swallow clicks while animating: pin a viewport tall enough to avoid scrolling, wait for month/label change, and retry the *whole* open->navigate->pick->verify sequence with `expect(async () => {...}).toPass()`, verifying the outcome (input value).
- **Duplicate iframes / strict-mode violations**: disambiguate with a stable attribute (title + src fragment), not `.first()`. Where `.first()` is truly the intent add `// e2e-allow:nth-locator <reason>`.
- **Text split across nodes** ("Active:" + "Every 8 weeks" without a space): use regex with `\s*`.
- **Responsive duplicates** (hidden mobile header copies): `exact: true` and/or `.filter({ visible: true })`.
- **Displayed vs stored labels** differ ("Every 2 months" renders as "Every 8 weeks"): assert what the user sees, note the mapping in the feature.

- **Mobile vs desktop** (mobile is primary): never assume one layout. Date pickers, payment widgets and master/detail screens differ. Branch on the *DOM that exists* (`count()`/`isVisible()` on a distinguishing control) inside the page object, and use the `isMobile` fixture in specs only when the user journey itself differs.
- **Accessible names differ per layout** ("Expiration date" vs "Expiration (MM/YY)"): match with a regex on the stable part.
- **Clipped/third-party iframes**: when `fill()` can't pass its visibility check, `focus()` + `keyboard.type()` is acceptable; verify the value afterwards.
- **Pointer events ignored by widgets** (Stripe accordion on mobile): keyboard activation (`focus()` + `Enter`) is the sanctioned alternative to `force: true`. Decide on state attributes (`aria-expanded`), never toggle blindly.
- **`toContainText` passes on hidden text**: pair it with `toBeVisible()`.
- **Intermittent empty states after a successful action**: if tolerated with a reload, annotate the test (`test.info().annotations.push({type:'issue',...})`) so the report shows it; never hide it silently.
