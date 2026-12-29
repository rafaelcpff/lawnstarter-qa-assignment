import type { Page, Route } from '@playwright/test';

export type Reply = (route: Route) => Promise<void>;

/** HTTP-level fault: the server answers with `status` and a JSON body. */
export const httpFault = (status: number, body: unknown = { message: 'injected fault' }): Reply => (route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** GraphQL-level fault: HTTP 200 with an `errors[]` payload (how this API reports most failures). */
export const gqlError = (message: string): Reply => httpFault(200, { errors: [{ message }] });

export const gqlData = (data: unknown): Reply => httpFault(200, { data });

/**
 * Intercepts one GraphQL operation of the sign-up API. `times` limits how often the fault fires (e.g. 1 = fail once,
 * then let the real API answer, to prove the user can recover). Returns a counter of how often the operation was seen.
 */
export async function injectFault(page: Page, operationName: string, reply: Reply, times = Infinity) {
  const seen = { calls: 0, faulted: 0 };
  await page.route('**/graphql', async (route) => {
    let op: string | undefined;
    try { op = route.request().postDataJSON()?.operationName; } catch { /* not JSON */ }
    if (op !== operationName) return route.continue();
    seen.calls++;
    if (seen.faulted >= times) return route.continue();
    seen.faulted++;
    return reply(route);
  });
  return seen;
}
