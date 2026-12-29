# Run log: e2e-automation for signup-bush-trimming
Environment: macOS, Node 26 (nvm LTS), Playwright Chromium headless, dev env, 2026-12-29.

| # | Command | Result | Root cause -> fix |
|---|---|---|---|
| 1 | `npx playwright test` | FAIL at schedule step: start date unchanged | `.first()` enabled gridcell matched Dec 31 from the *old* month during the animation. Wait for month label change. |
| 2 | same | FAIL: calendar dialog closed after "Next month" | Popover closes when the page scrolls (720px-high default viewport). Pinned viewport 1280x900 (documented). |
| 3 | same | FAIL: strict mode, 2 Stripe iframes with the same title | Select the `accessory-target` iframe (holds card inputs). |
| 4 | same | FAIL: `getByText('Property Details')` matched 2 (mobile header "Property details") | `exact: true`. |
| 5 | same | FAIL: service title resolved to 3 visible matches | Assert `not.toHaveCount(0)` on visible matches; anchor proof on "Active: Every 8 weeks". |
| 6 | same | FAIL: `Active: Every 8 weeks` not found | DOM has no space between "Active:" and frequency (separate nodes) -> regex `Active:\s*...`. |
| 7 | same | FAIL: quote-detail value not inside label element | Assert on label's parent. |
| 8 | `--repeat-each=4 --workers=2` | 3/4 PASS | Flake: swallowed "Next month" click. |
| 9 | `--repeat-each=6 --workers=3` | 4/6 PASS | Flake: popover closes/ignores click under load. Wrapped whole open->navigate->pick->verify in `toPass` and verified on outcome. |
| 10 | `--repeat-each=6 --workers=3` | **6/6 PASS** | - |

Locator discoveries worth remembering (fed back into SKILL.md "Failure playbook"): terms checkbox is `aria-disabled` (real mouse click needed); react-select comboboxes have no accessible names; text split across nodes; duplicated hidden elements for responsive layouts.


## Round 2: mobile-first viewport (Pixel 7) added
| # | Result | Root cause -> fix |
|---|---|---|
| 11 | mobile FAIL at date field | Mobile uses a modal "Select date" (textbox name "Choose date, selected date is ...", Cancel/OK). `SchedulePage` made layout-agnostic: open via button or the textbox, confirm OK when present. |
| 12 | mobile FAIL: card fields | Stripe renders tabs/accordion collapsed; pointer click/tap on "Card" header ignored -> keyboard Enter, decided on `aria-expanded`, not field visibility (blind toggling collapsed the form). |
| 13 | mobile FAIL: Expiration not found | Accessible name differs by layout ("Expiration date" vs "Expiration (MM/YY)") -> regex. |
| 14 | mobile FAIL: Security code never fillable | Stripe iframe is clipped on mobile; `fill()` visibility check never passes -> focus + real keystrokes. |
| 15 | mobile FAIL: terms checkbox | Sticky "Book Now" bar covers it after scrollIntoViewIfNeeded -> `scrollIntoView({block:'center'})` + retry. |
| 16 | mobile FAIL: quote-detail assertion passed on hidden text | `toContainText` accepts hidden elements -> also `toBeVisible`; mobile needs a tap on the service card to open details. |
| 17 | desktop+mobile intermittent "No services yet" on /services | Tolerated with reload loop + test annotation (`issue`), reported as product finding. |
| 18 | `--repeat-each=4 --workers=4` both projects | **8/8 PASS** (one run annotated with a reload) |
