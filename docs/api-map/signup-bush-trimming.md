# API map and test design: bush-trimming sign-up
Captured with `npm run netmap` (Playwright network capture through the real flow, mobile viewport, dev environment, 2026-12-29). The raw capture (`recon-output/netmap/*.json`, git-ignored) has request/response bodies; re-run it after a release to diff the contract. (Claude in Chrome was not available in this session; `netmap.ts` does the same job repeatably.)

## 1. What the flow calls
Three first-party backends + third parties. `dev-signup-api` is GraphQL, open on dev: a **prospect JWT** returned by `createProspect` is sent as `Authorization: Bearer`, with `x-prospect-hash-id`, `x-ls-client: signup-web`, `x-app-env: staging`.

| Step | Call | Purpose | Tested by |
|---|---|---|---|
| 1 open | `GET dev-signup-web /cart/contact-info/` (200) | SPA entry; redirects client-side to `/cart/<id>/quote-questions` | `http-edge` 2xx, UI gate |
| 1 | `POST signup-api ApiHealthCheck` | liveness | API @gate |
| 1 | `POST signup-api CreateProspect` | creates prospect, returns `id`, `jwt`, service catalogue | API @gate + negative |
| 1 | `POST signup-api CheckServiceAvailability` | is the service sold in the zip | API @gate + negative; UI fault (not serviceable) |
| 1 | `UpdateProspectState`, `GetProspect` | funnel state | API regression + known defect |
| 2-3 | `POST signup-api GenerateDynamicPrices` | **the quote**: estimates per recurrence (cents) | API @gate + 10 pricing/negative tests; UI faults 503 / GraphQL error |
| 3 | `GetProspectPropertyDetails` | persisted quote answers | API regression |
| 4 | `AddServicesToCart`, `AcceptEstimates` | cart + chosen recurrence + start date | API regression/negative; UI fault 500 |
| 4 | `CreatePaymentSetupIntent`, `IdentifyEmail`, Stripe `elements/sessions` | card setup (SetupIntent, test mode) | UI gate (not asserted at API level: Stripe-owned) |
| 5 | `POST signup-api SubmitProspectAsOrder` | **books**: creates order + customer | UI gate; UI faults 500 + decline/recovery |
| 6 | `dev-my /login`, `dev-api GET /v1/me`, `POST /graphql GetJWT`, `GET /v1/services`, `GET /v1/customers/{id}[/properties/{id}/available-services]`, `MarkExtraServicesAnswered` | customer app session + onboarding | UI gate; REST auth/404 tests |
| 7 | `PUT dev-api /v1/orders/{id}`, `GetScheduleEventsByCustomer` (partners-api), `GetPropertyDetails` (properties-api), `GetManualPriceQuote`, `conversations` | My Services read model | UI gate (asserts the result) |

Third parties seen and deliberately not tested at API level: Stripe, hCaptcha, Segment, Flagsmith, Google.

## 2. Test design (risk -> level -> cases)
| Risk (from `risk-analysis.md`) | Level | Positive (2xx/3xx) | Negative (4xx / error contract) | 5xx |
|---|---|---|---|---|
| R3 wrong / $0 quote | API | price rules in cents: 3 small = 4100, 6 = 6900, 3/2/1 = 11800, haul-away +1500; same price for all 6 recurrences; monotonic in shrubs; never $0 | -1 and 999 shrubs (field validation), bad enum, 0 shrubs => `priceUnavailable`, unknown/foreign prospect, missing/garbage JWT | UI: pricing 503 / GraphQL error |
| R5 entry/funnel | API + UI | health, availability true, prospect created, http->https 301 (3xx), entry page 200 | unknown zip, bad service enum, missing variable, null phone | UI: CreateProspect 500 / GraphQL error, not serviceable |
| R2/R4 order persisted with right plan | API + UI | accept 2-month estimate => in cart + start date + amount; property details persisted | bad date, bad estimate id, bad service id, empty list | UI: AcceptEstimates 500 |
| R1 payment/booking | UI integration | booking succeeds (gate) | declined (GraphQL error): reason shown, retry works | UI: SubmitProspectAsOrder 500: error, no navigation, no order |
| Security/authz | API | - | no token -> `Unauthenticated`, 401 on REST, foreign prospect -> `Prospect not found`, customer resources 401/403, malformed JSON 400, PUT 405, 404 | - |
5xx are **never** provoked on the real server: they are injected at the browser (`page.route`), asserting three invariants: the user is told, the funnel does not advance, no order is created.

GraphQL reports most failures as **HTTP 200 + `errors[]`**, so negative tests assert on the error contract (`message`, `extensions.validation`, `extensions.guards`), not just the status.

## 3. Suites and CI
| Suite | Location | Tags | CI |
|---|---|---|---|
| API contract + negative + edge | `tests/api/*.spec.ts` (44 tests, ~11 s) | `@api` (+`@gate` for 7 smoke tests, `@negative`, `@regression`, `@known-defect`) | PR gate: job **API & integration tests** (whole project) + `@gate` subset in the gate job |
| UI fault injection | `tests/e2e/signup/api-faults.spec.ts` (8 scenarios x mobile/desktop) | `@integration` (+`@gate` for pricing 503 and booking 500) | `@gate` ones in the gate job |
Run: `npx playwright test --project=api` | `npx playwright test tests/e2e/signup/api-faults.spec.ts` | `npm run netmap`.

## 4. Findings (found while designing the tests)
| # | Finding | Severity (proposed) | Test |
|---|---|---|---|
| 1 | `updateProspectState` accepts and persists any string (`"bogus"`) as conversion state | P3 (data integrity of funnel analytics) | `@known-defect` rejects unknown conversion state |
| 2 | `acceptEstimates([])` throws `Internal server error` instead of a validation error | P3 | `@known-defect` |
| 3 | Re-pricing with 0 shrubs returns `priceUnavailable: true` **but keeps the previous estimates** (stale amounts) | P2 (a client ignoring the flag sells a phantom price) | `@known-defect` |
| 4 | REST 404 body exposes `debug_messages.exception` (framework internals) | P3 (info disclosure; check prod config) | `@known-defect` |
| 5 | `GET /graphql` answers 200 + error body; `prospect(id)` read works with no/garbage JWT (hash id acts as the only capability) | to discuss (may be intentional) | documented, not asserted |
| 6 | After a failed booking the card form is cleared (SetupIntent consumed); the user must re-enter the card | UX note | recovery test re-enters the card |
`@known-defect` tests use `test.fail(true, reason)`: green while the defect exists, **red the day it is fixed** (then delete the line and promote the test).
