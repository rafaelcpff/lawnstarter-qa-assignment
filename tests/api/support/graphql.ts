import { expect, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export const SIGNUP_API = process.env.SIGNUP_API_URL ?? 'https://dev-signup-api.lawnstarter.com';
export const REST_API = process.env.LS_API_URL ?? 'https://dev-api.lawnstarter.com';
export const GRAPHQL = `${SIGNUP_API}/graphql`;

export interface GqlError { message: string; path?: string[]; extensions?: { validation?: Record<string, string[]>; guards?: string[] } }
export interface GqlResult<T> { status: number; body: { data?: T | null; errors?: GqlError[] } }

const CLIENT_HEADERS = { 'x-ls-client': 'signup-web', 'x-app-env': 'staging' };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- GraphQL payloads are asserted structurally per test
export async function gql<T = any>(request: APIRequestContext, query: string, variables: unknown = {}, headers: Record<string, string> = {}): Promise<GqlResult<T>> {
  const res = await request.post(GRAPHQL, { headers: { ...CLIENT_HEADERS, ...headers }, data: { query, variables } });
  return { status: res.status(), body: await res.json() };
}

/** Operations captured with tooling/netmap.ts (trimmed to the fields the tests assert on). */
export const OPS = {
  health: 'query ApiHealthCheck { __typename }',
  availability: 'query CheckServiceAvailability($input:[CheckServiceAvailabilityInput!]!){checkServiceAvailability(input:$input){zipcode serviceType brandId isAvailable}}',
  createProspect: 'mutation CreateProspect($brandId:String!,$primaryIntent:ServiceTypeEnumScalar!,$name:String!,$phone:String!,$address1:String!,$address2:String,$city:String!,$state:String!,$zip:String!,$country:String!){createProspect(brandId:$brandId,primaryIntent:$primaryIntent,name:$name,phone:$phone,address1:$address1,address2:$address2,city:$city,state:$state,zip:$zip,country:$country){prospect{id status jwt services{id type inCart conversionState}}}}',
  getProspect: 'query GetProspect($id:HashID!){prospect(id:$id){id status services{id type inCart preferredStartDate selectedEstimate{id cycle amount}}}}',
  prices: 'mutation GenerateDynamicPrices($input:[GenerateDynamicPricesInput!]!,$conversionState:String){generateDynamicPrices(input:$input,conversionState:$conversionState){id type priceUnavailable estimates{id cycle amount isRecommended}}}',
  propertyDetails: 'query GetProspectPropertyDetails($id:HashID!,$serviceType:ServiceTypeEnumScalar!){prospect(id:$id){id propertyDetails(serviceType:$serviceType){serviceType data{... on YardBushTrimmingDetailsData{locations bushes0ft5ftCount bushes5ft10ftCount bushesOver10ftCount desiredHaulaway details}}}}}',
  updateState: 'mutation UpdateProspectState($input:UpdateProspectStateInput!){updateProspectState(input:$input){id conversionState}}',
  acceptEstimates: 'mutation AcceptEstimates($estimates:[ProspectServiceEstimateInput!]!,$startDate:DateTime!,$conversionState:String){acceptEstimates(estimates:$estimates,startDate:$startDate,conversionState:$conversionState){prospect{id services{id type inCart preferredStartDate selectedEstimate{id cycle amount}}}}}',
  addToCart: 'mutation AddServicesToCart($serviceIds:[HashID!]!){addServicesToCart(serviceIds:$serviceIds){id}}',
} as const;

export interface Prospect { id: string; jwt: string; headers: Record<string, string> }

export const ADDRESS = { address1: '1016 Kirk Street', address2: '', city: 'Orlando', state: 'FL', zip: '32808', country: 'US' };

/** Creates a fresh prospect (the signup funnel's first call) and returns the auth headers the web app would send. */
export async function createProspect(request: APIRequestContext, over: Record<string, unknown> = {}): Promise<Prospect> {
  const r = await gql(request, OPS.createProspect, { brandId: 'lawnstarter', primaryIntent: 'yard_bush_trimming', name: `API Test ${randomUUID().slice(0, 6)}`, phone: '9999999999', ...ADDRESS, ...over });
  expect(r.body.errors, JSON.stringify(r.body.errors)).toBeUndefined();
  const p = r.body.data.createProspect.prospect;
  return { id: p.id, jwt: p.jwt, headers: { authorization: `Bearer ${p.jwt}`, 'x-prospect-hash-id': p.id } };
}

export interface BushOptions { yardAreas?: string[]; small?: number; medium?: number; large?: number; haul?: boolean }

export function bushInput(prospectId: string, o: BushOptions = {}) {
  return [{ prospectHashId: prospectId, serviceType: 'yard_bush_trimming', dynamicPriceOptions: { yardBushTrimmingInput: {
    yardAreas: o.yardAreas ?? ['FULL'], bushes0ft5ftCount: o.small ?? 3, bushes5ft10ftCount: o.medium ?? 0, bushesOver10ftCount: o.large ?? 0, desiredHaulaway: o.haul ?? false } } }];
}

export async function priceBush(request: APIRequestContext, p: Prospect, o: BushOptions = {}) {
  const r = await gql(request, OPS.prices, { input: bushInput(p.id, o), conversionState: 'available-services' }, p.headers);
  const bush = r.body.data?.generateDynamicPrices?.find((s: { type: string }) => s.type === 'yard_bush_trimming');
  return { ...r, bush };
}

/** Recurrence in days as used by the API: 0 = one time, 7 weekly, 14, 28 monthly, 56 every 2 months, 84 every 3 months. */
export const CYCLE = { oneTime: 0, weekly: 7, biweekly: 14, monthly: 28, everyTwoMonths: 56, everyThreeMonths: 84 } as const;
