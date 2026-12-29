# Risk analysis: bush-trimming sign-up (new customer)
Date: 2026-12-29 | Skill: `risk-analysis` | Sources: assignment brief, `recon-notes.md` (live dev walk)

## Flow steps
| ID | Step | Page/URL | Components touched |
|---|---|---|---|
| S1 | Open prefilled sign-up link, answer quote questions (area, shrub counts) | `dev-signup-web /cart/contact-info` -> `/quote-questions` | Signup web, Google Places/address lookup, quote/pricing API |
| S2 | Get quote (price computed) | `/quote-questions` -> `/scheduling` | Pricing service, cart service |
| S3 | Choose frequency (every 2 months) and new start date | `/scheduling` | Scheduling/availability API, date picker |
| S4 | Create account (email) and enter card | `/account-and-payment` | Account/identity service, Stripe Elements (iframe, SetupIntent), hCaptcha |
| S5 | Accept terms and book | `/account-and-payment` | Order/booking service, Stripe, email, cross-domain redirect |
| S6 | Onboarding: skip extra services, save property details | `dev-my /onboarding/extra-services`, `/details/property` | Customer app, upsell catalog, property profile service |
| S7 | Service visible in My Services | `dev-my /services` | Customer app, orders read-model, pro-matching (async) |

## Risk register
| ID | Step | Risk | L | I | Score | Blast radius | Level | Gate? |
|---|---|---|---|---|---|---|---|---|
| R1 | S4,S5 | Card setup or booking fails/ double-books; customer cannot pay or is charged wrongly | 3 | 5 | 15 | All new customers; direct revenue; irreversible if charged | E2E (+ contract on Stripe) | G1 |
| R2 | S5,S7 | Booking succeeds but order/service not persisted or missing in My Services (silent) | 3 | 5 | 15 | Every new signup; customer and pro both unaware; support load | E2E | G1 |
| R4 | S3 | Frequency/start date not carried to the order (e.g. "Every 2 months" stored wrong) | 3 | 4 | 12 | Recurring revenue/ scheduling for all recurring signups | E2E assertion on S7 + API | G1 |
| R5 | S1 | Address/Google Place prefill or redirect fails; user stuck on interstitial | 3 | 4 | 12 | Entry to funnel (marketing traffic) | E2E smoke, synthetic monitor | G1 |
| R3 | S2 | Wrong or $0 quote (pricing/shrub-count mapping) | 2 | 5 | 10 | All quotes for the service; revenue leakage | API + unit (pricing), E2E asserts quote details | No (covered by R2 assertions) |
| R6 | S6 | Onboarding skip/save broken, user blocked from /services | 2 | 4 | 8 | New customers after booking; they already paid | E2E regression | No |
| R7 | S4 | Terms checkbox/validation regression (app exposes `aria-disabled` on it) | 2 | 3 | 6 | Conversion drop at last step; a11y/legal consent | E2E negative + a11y check | No (@regression) |
| R8 | S3 | Date picker edge cases (month rollover, disabled days, timezone) | 3 | 2 | 6 | Subset of users near month end | Component/unit + regression | No |
| R9 | S7 | Pro assignment delay / "Looking for a Pro" never resolves | 2 | 3 | 6 | Pro supply side; not testable deterministically in E2E | Monitoring + async check | No |

## Gate decision
One `@gate` scenario (G1): the full happy path (R1, R2, R4, R5 share it). It satisfies the gate rule: revenue-critical (a), blocks all signups (b), deterministic and ~30s (c), uses Stripe **test mode** only (d). Negative/variant scenarios are `@regression` (nightly/post-deploy) to keep the PR gate fast.

## Variants
- Frequency Scenario Outline: One Time, Monthly, Every 2 Months, Every 3 Months (displayed vs stored label differs - "Every 2 months" shows "Every 8 weeks").
- Shrub counts: boundary 0/0/0 (expect no quote or validation), 30 (max option), mixed heights.
- Area: Front-yard / Backyard instead of Full Yard.
- Negative: terms unchecked -> "Please accept our Terms of Service"; declined card `4000 0000 0000 0002`; invalid email.

## Out of scope / skipped on purpose
- Pro assignment and notifications (async, owned by Pro Experience; cover with monitoring/contract tests).
- Real card charging (post-service, not part of signup).
- Cross-browser/mobile layouts: Chromium desktop only for the gate.
- Pixel/visual checks of the satellite image.

## Assumptions & open questions
- Earliest start date is computed server-side; the test never hard-codes a date.
- "Continue" in the brief is "Save & continue" on the property-details page.
- Dev data accumulates one customer per run (unique `qa+<ts>-<id>@example.com`); assumed acceptable, no cleanup API known. Ask team about a purge job.
- Whether dev-signup allows CI runner IPs is unverified until the first PR run.
