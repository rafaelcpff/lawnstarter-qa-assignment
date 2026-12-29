import { test, expect } from '@playwright/test';
import { GRAPHQL, REST_API, SIGNUP_API } from './support/graphql';

/** HTTP-level behaviour of the platform: redirects (3xx), malformed requests (4xx), auth (401), routing (404/405). */

test.describe('3xx redirects', () => {
  for (const host of ['dev-signup-web', 'dev-my']) {
    test(`http://${host} redirects permanently to https`, { tag: ['@api', '@gate'] }, async ({ request }) => {
      const res = await request.get(`http://${host}.lawnstarter.com/`, { maxRedirects: 0 });
      expect(res.status()).toBe(301);
      expect(res.headers()['location']).toBe(`https://${host}.lawnstarter.com/`);
    });
  }
});

test.describe('2xx web entry points', () => {
  test('sign-up entry page is served', { tag: ['@api', '@regression'] }, async ({ request }) => {
    const res = await request.get('https://dev-signup-web.lawnstarter.com/cart/contact-info/?intent=bushTrimming');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/html');
  });
});

test.describe('2xx public REST catalogue', () => {
  test('GET /v1/services is public and returns JSON', { tag: ['@api', '@regression'] }, async ({ request }) => {
    const res = await request.get(`${REST_API}/v1/services`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/json');
    expect(await res.json()).toBeTruthy();
  });
});

test.describe('4xx malformed requests to the GraphQL endpoint', () => {
  test('invalid JSON body -> 400 with a readable message', { tag: ['@api', '@gate', '@negative'] }, async ({ request }) => {
    const res = await request.post(GRAPHQL, { headers: { 'content-type': 'application/json' }, data: '{not json' });
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toMatch(/expects JSON object or array/);
  });

  test('empty body -> 400', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.post(GRAPHQL, { headers: { 'content-type': 'application/json' }, data: '' });
    expect(res.status()).toBe(400);
  });

  test('syntax error in the query is reported in errors[]', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.post(GRAPHQL, { data: { query: 'query {{{' } });
    expect((await res.json()).errors[0].message).toMatch(/Syntax Error/);
  });

  test('unknown field is rejected by schema validation', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.post(GRAPHQL, { data: { query: 'query Q { doesNotExist }' } });
    expect((await res.json()).errors[0].message).toContain('Cannot query field "doesNotExist" on type "Query"');
  });

  test('unsupported method -> 405', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.put(GRAPHQL, { data: {} });
    expect(res.status()).toBe(405);
  });

  test('unknown path -> 404', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.get(`${SIGNUP_API}/definitely-not-here`);
    expect(res.status()).toBe(404);
  });
});

test.describe('REST API (dev-api): auth and routing', () => {
  test('no token -> 401 with the documented error shape', { tag: ['@api', '@gate', '@negative'] }, async ({ request }) => {
    const res = await request.get(`${REST_API}/v1/me`);
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: { code: 2, message: 'Invalid or Missing X-Auth-Token' } });
  });

  test('invalid token -> 401', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.get(`${REST_API}/v1/me`, { headers: { authorization: 'Bearer abc' } });
    expect(res.status()).toBe(401);
  });

  test('customer resources require auth (no IDOR by id)', { tag: ['@api', '@regression', '@negative'] }, async ({ request }) => {
    for (const path of ['/v1/customers/1', '/v1/customers/1/properties/1/available-services']) {
      const res = await request.get(`${REST_API}${path}`);
      expect([401, 403], `GET ${path} -> ${res.status()}`).toContain(res.status());
    }
    const write = await request.put(`${REST_API}/v1/orders/1`, { data: { status: 'cancelled' } }); // the app's own write endpoint
    expect([401, 403], `PUT /v1/orders/1 -> ${write.status()}`).toContain(write.status());
  });

  test('unknown route -> 404 JSON', { tag: ['@api', '@negative'] }, async ({ request }) => {
    const res = await request.get(`${REST_API}/v1/does-not-exist`);
    expect(res.status()).toBe(404);
    expect((await res.json()).error.message).toBe('Record Not Found');
  });

  // FINDING: the 404 body includes debug_messages.exception (framework internals) - information disclosure.
  test('error responses do not expose framework debug details', { tag: ['@api', '@negative', '@known-defect'] }, async ({ request }) => {
    test.fail(true, 'known defect: 404 body leaks debug_messages.exception (route internals)');
    const res = await request.get(`${REST_API}/v1/does-not-exist`);
    expect(JSON.stringify(await res.json())).not.toContain('debug_messages');
  });
});
