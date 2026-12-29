import { test, expect } from '@playwright/test';
import { CYCLE, OPS, createProspect, gql, priceBush, type Prospect } from './support/graphql';

/**
 * Contract/integration tests for the sign-up GraphQL API (dev-signup-api), designed from the network map
 * (docs/api-map/signup-bush-trimming.md). GraphQL reports most failures as HTTP 200 + `errors[]`, so negative
 * cases assert on the error contract (message + extensions), not only on the status.
 * Tags: @gate = fast PR-blocking smoke; @regression = full suite (own CI job); @negative = error paths.
 */

const startDate = () => `${new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)} 00:00:00`;

test.describe('availability & health', () => {
  test('API is healthy', { tag: ['@api', '@gate'] }, async ({ request }) => {
    const r = await gql(request, OPS.health);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ __typename: 'Query' });
  });

  test('bush trimming is available in 32808', { tag: ['@api', '@gate'] }, async ({ request }) => {
    const r = await gql(request, OPS.availability, { input: [{ zipcode: '32808', serviceType: 'yard_bush_trimming', brandId: 'lawnstarter' }] });
    expect(r.status).toBe(200);
    expect(r.body.data.checkServiceAvailability).toEqual([{ zipcode: '32808', serviceType: 'yard_bush_trimming', brandId: 'lawnstarter', isAvailable: true }]);
  });

  test('unknown zip code is rejected with a field-level validation error', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const r = await gql(request, OPS.availability, { input: [{ zipcode: '00000', serviceType: 'yard_bush_trimming', brandId: 'lawnstarter' }] });
    expect(r.status).toBe(200);
    expect(r.body.errors?.[0].extensions?.validation?.zipcode).toContain('The selected zipcode is invalid.');
    expect(r.body.data).toBeFalsy();
  });

  test('invalid service type enum is rejected and lists the allowed values', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const r = await gql(request, OPS.availability, { input: [{ zipcode: '32808', serviceType: 'nope', brandId: 'lawnstarter' }] });
    expect(r.body.errors?.[0].message).toMatch(/ServiceTypeEnumScalar cannot represent "nope".*Expected one of:.*yard_bush_trimming/s);
  });

  test('missing required variable is rejected', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const r = await gql(request, OPS.availability, {});
    expect(r.body.errors?.[0].message).toMatch(/Variable "\$input" of required type .* was not provided/);
  });
});

test.describe('prospect creation', () => {
  test('createProspect returns an id, an auth token and the service catalogue', { tag: ['@api', '@gate'] }, async ({ request }) => {
    const r = await gql(request, OPS.createProspect, { brandId: 'lawnstarter', primaryIntent: 'yard_bush_trimming', name: 'API Test', phone: '9999999999', address1: '1016 Kirk Street', address2: '', city: 'Orlando', state: 'FL', zip: '32808', country: 'US' });
    expect(r.status).toBe(200);
    const p = r.body.data.createProspect.prospect;
    expect(p.id).toMatch(/^[A-Z0-9]{15}$/);
    expect(p.status).toBe('estimated');
    expect(p.jwt.split('.')).toHaveLength(3); // a JWT
    // The catalogue lists the cross-sell services; bush trimming itself only appears once it is priced (see pricing tests).
    expect(p.services.length).toBeGreaterThan(3);
    expect(p.services.map((s: { type: string }) => s.type)).toEqual(expect.arrayContaining(['mowing', 'aeration']));
    for (const s of p.services) expect(s.inCart).toBe(false);
  });

  test('missing required field (phone) is rejected', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const r = await gql(request, OPS.createProspect, { brandId: 'lawnstarter', primaryIntent: 'yard_bush_trimming', name: 'API Test', phone: null, address1: '1016 Kirk Street', city: 'Orlando', state: 'FL', zip: '32808', country: 'US' });
    expect(r.body.errors?.[0].message).toMatch(/Variable "\$phone" of non-null type "String!" must not be null/);
    expect(r.body.data).toBeFalsy();
  });
});

test.describe('pricing (requires the prospect JWT)', () => {
  let prospect: Prospect;

  test.beforeEach(async ({ request }) => { prospect = await createProspect(request); });

  test('3 small shrubs, full yard = $41 for every recurrence, incl. every 2 months', { tag: ['@api', '@gate'] }, async ({ request }) => {
    const { status, bush } = await priceBush(request, prospect, { small: 3 });
    expect(status).toBe(200);
    expect(bush.priceUnavailable).toBe(false);
    expect(bush.estimates.map((e: { cycle: number }) => e.cycle).sort((a: number, b: number) => a - b)).toEqual([0, 7, 14, 28, 56, 84]);
    for (const e of bush.estimates) expect(e.amount).toBe(4100); // cents
    expect(bush.estimates.find((e: { cycle: number }) => e.cycle === CYCLE.everyTwoMonths)).toBeTruthy();
  });

  for (const c of [
    { name: '6 small', opts: { small: 6 }, cents: 6900 },
    { name: '3 small + 2 medium + 1 large', opts: { small: 3, medium: 2, large: 1 }, cents: 11800 },
    { name: '3 small with haul-away', opts: { small: 3, haul: true }, cents: 5600 },
    { name: '3 small, front yard only', opts: { small: 3, yardAreas: ['FRONT'] }, cents: 4100 },
  ]) {
    test(`price rule: ${c.name} = ${c.cents} cents`, { tag: ['@api', '@regression'] }, async ({ request }) => {
      const { bush } = await priceBush(request, prospect, c.opts);
      expect(bush.estimates[0].amount).toBe(c.cents);
    });
  }

  test('price never decreases when more shrubs are added', { tag: ['@api', '@regression'] }, async ({ request }) => {
    const amounts: number[] = [];
    for (const small of [1, 3, 6, 12]) amounts.push((await priceBush(request, prospect, { small })).bush.estimates[0].amount);
    expect(amounts).toEqual([...amounts].sort((a, b) => a - b));
    expect(amounts[0]).toBeGreaterThan(0); // never a $0 quote (see incident A in the quality plan)
  });

  test('0 shrubs flags the price as unavailable', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const { bush } = await priceBush(request, prospect, { small: 0 });
    expect(bush.priceUnavailable).toBe(true);
  });

  // FINDING: re-pricing a prospect with 0 shrubs flags priceUnavailable=true but keeps the PREVIOUS estimates (stale
  // amounts, e.g. 5600). A client that ignores the flag would sell a phantom quote. The expectation below is the safe
  // contract; test.fail() keeps it green while the defect exists and turns red the day it is fixed (then remove it).
  test('re-pricing with 0 shrubs does not keep serving the previous price', { tag: ['@api', '@negative', '@known-defect'] }, async ({ request }) => {
    test.fail(true, 'known defect: estimates keep stale amounts when priceUnavailable=true');
    await priceBush(request, prospect, { small: 3, haul: true });
    const { bush } = await priceBush(request, prospect, { small: 0 });
    expect(bush.priceUnavailable).toBe(true);
    expect(bush.estimates).toHaveLength(0);
  });

  for (const [label, opts, field] of [
    ['negative count', { small: -1 }, 'bushes0ft5ftCount'],
    ['count above the maximum', { small: 999 }, 'bushes0ft5ftCount'],
  ] as const) {
    test(`rejects ${label}`, { tag: ['@api', '@negative'] }, async ({ request }) => {
      const { body } = await priceBush(request, prospect, opts);
      const validation = body.errors?.[0].extensions?.validation ?? {};
      expect(Object.keys(validation).join()).toContain(field);
    });
  }

  test('rejects an unknown yard area enum value', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const { body } = await priceBush(request, prospect, { yardAreas: ['MOON'] });
    expect(body.errors?.[0].message).toMatch(/Value "MOON" does not exist in "YardArea" enum/);
  });

  test('persists the chosen options as property details', { tag: ['@api', '@regression'] }, async ({ request }) => {
    await priceBush(request, prospect, { small: 3, medium: 2, large: 1, haul: true });
    const r = await gql(request, OPS.propertyDetails, { id: prospect.id, serviceType: 'yard_bush_trimming' }, { 'x-prospect-hash-id': prospect.id });
    expect(r.body.data.prospect.propertyDetails[0].data).toMatchObject({ locations: ['full_yard'], bushes0ft5ftCount: 3, bushes5ft10ftCount: 2, bushesOver10ftCount: 1, desiredHaulaway: true });
  });
});

test.describe('authentication & authorization boundary', () => {
  test('pricing without a token is rejected as Unauthenticated', { tag: ['@api', '@gate', '@negative'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await priceBush(request, { ...p, headers: { 'x-prospect-hash-id': p.id } });
    expect(r.body.errors?.[0].message).toBe('Unauthenticated.');
    expect(r.body.errors?.[0].extensions?.guards).toEqual(expect.arrayContaining(['jwt_contact']));
  });

  test('a garbage token is rejected for mutations', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await priceBush(request, { ...p, headers: { authorization: 'Bearer abc.def.ghi', 'x-prospect-hash-id': p.id } });
    expect(r.body.errors?.[0].message).toMatch(/Unauthenticated/);
  });

  test("one prospect's token cannot price or modify another prospect", { tag: ['@api', '@regression', '@negative'] }, async ({ request }) => {
    const [mine, other] = [await createProspect(request), await createProspect(request)];
    const price = await gql(request, OPS.prices, { input: [{ prospectHashId: other.id, serviceType: 'yard_bush_trimming', dynamicPriceOptions: { yardBushTrimmingInput: { yardAreas: ['FULL'], bushes0ft5ftCount: 3, bushes5ft10ftCount: 0, bushesOver10ftCount: 0, desiredHaulaway: false } } }] }, mine.headers);
    expect(price.body.errors?.[0].message).toBe('Prospect not found.');
    const state = await gql(request, OPS.updateState, { input: { prospectId: other.id, conversionState: 'scheduling' } }, mine.headers);
    expect(state.body.errors?.[0].message).toBe('Prospect not found.');
  });

  test('unknown prospect id is reported, not leaked', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await priceBush(request, { ...p, id: 'NOPE00000000000' });
    expect(r.body.errors?.[0].message).toBe('Prospect not found.');
  });
});

test.describe('conversion state & cart', () => {
  test('accepting the every-2-months estimate puts the service in the cart with the start date', { tag: ['@api', '@regression'] }, async ({ request }) => {
    const p = await createProspect(request);
    const { bush } = await priceBush(request, p);
    const estimate = bush.estimates.find((e: { cycle: number }) => e.cycle === CYCLE.everyTwoMonths);
    const r = await gql(request, OPS.acceptEstimates, { estimates: [{ id: estimate.id }], startDate: startDate(), conversionState: 'account-and-payment' }, p.headers);
    expect(r.status).toBe(200);
    expect(r.body.errors).toBeUndefined();
    const svc = r.body.data.acceptEstimates[0].prospect.services.find((s: { type: string }) => s.type === 'yard_bush_trimming');
    expect(svc.inCart).toBe(true);
    expect(svc.selectedEstimate).toMatchObject({ cycle: CYCLE.everyTwoMonths, amount: 4100 });
    expect(svc.preferredStartDate).toContain(startDate().slice(0, 10));
  });

  test('conversion state moves forward through the funnel', { tag: ['@api', '@regression'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await gql(request, OPS.updateState, { input: { prospectId: p.id, conversionState: 'scheduling' } }, p.headers);
    expect(r.body.data.updateProspectState).toEqual({ id: p.id, conversionState: 'scheduling' });
  });

  // FINDING: conversionState is a free string; any value is accepted and persisted.
  test('rejects an unknown conversion state', { tag: ['@api', '@negative', '@known-defect'] }, async ({ request }) => {
    test.fail(true, 'known defect: updateProspectState persists arbitrary strings ("bogus")');
    const p = await createProspect(request);
    const r = await gql(request, OPS.updateState, { input: { prospectId: p.id, conversionState: 'bogus' } }, p.headers);
    expect(r.body.errors).toBeDefined();
  });

  test('rejects an unparseable start date and an invalid estimate id', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await gql(request, OPS.acceptEstimates, { estimates: [{ id: 'NOPE' }], startDate: 'not-a-date' }, p.headers);
    const messages = (r.body.errors ?? []).map((e) => e.message).join('\n');
    expect(messages).toMatch(/Invalid value for HashID: "NOPE"/);
    expect(messages).toMatch(/"\$startDate" got invalid value "not-a-date"/);
  });

  // FINDING: an empty estimate list triggers an unhandled exception ("Internal server error") instead of a validation error.
  test('empty estimate list is a validation error, not an internal server error', { tag: ['@api', '@negative', '@known-defect'] }, async ({ request }) => {
    test.fail(true, 'known defect: acceptEstimates([]) returns "Internal server error"');
    const p = await createProspect(request);
    const r = await gql(request, OPS.acceptEstimates, { estimates: [], startDate: startDate() }, p.headers);
    expect(r.body.errors?.[0].message).not.toMatch(/Internal server error/i);
  });

  test('rejects an invalid service id when adding to the cart', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const p = await createProspect(request);
    const r = await gql(request, OPS.addToCart, { serviceIds: ['NOPE'] }, p.headers);
    expect(r.body.errors?.[0].message).toMatch(/Invalid value for HashID/);
  });
});
