import { randomUUID } from 'node:crypto';

export const SIGNUP_URL =
  'https://dev-signup-web.lawnstarter.com/cart/contact-info/?address=1016%20Kirk%20Street%2C%20Orlando%2C%20FL%2032808%2C%20Orlando%2C%20FL%2032808&name=Jay+Doe&phone=999-999-9999&intent=bushTrimming&googlePlace=true';
export const MY_SERVICES_URL = 'https://dev-my.lawnstarter.com/services';

/** Stripe test card. Expiry is always in the future relative to today. */
export const TEST_CARD = {
  number: '4242 4242 4242 4242',
  expiry: `12 / ${String((new Date().getFullYear() + 3) % 100).padStart(2, '0')}`,
  cvc: '123',
};

/** Unique, disposable address per run so parallel runs and reruns never collide. */
export function uniqueEmail(prefix = 'qa'): string {
  return `${prefix}+${Date.now()}-${randomUUID().slice(0, 8)}@example.com`;
}
