import { loadStripe, Stripe } from "@stripe/stripe-js";
import type {
  CalculateBookingQuoteRequest,
  CalculateBookingQuoteResponse,
  CatalogAddon,
  CatalogService,
  CreateCheckoutSessionRequest,
  CreateCheckoutSessionResponse,
  LogDeliveryAcceptanceRequest,
  LogDeliveryAcceptanceResponse,
} from "../types/booking-engine";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://vpqglsjocmqrsgsmetip.supabase.co";
const SUPABASE_PUB_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "PASTE_ACTIVE_SB_PUBLISHABLE_KEY";
const STRIPE_PK_LIVE =
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "PASTE_YOUR_STRIPE_PK_LIVE_KEY";

let stripePromise: Promise<Stripe | null> | null = null;
export function getLiveStripe(): Promise<Stripe | null> {
  if (!stripePromise) {
    stripePromise = loadStripe(STRIPE_PK_LIVE);
  }
  return stripePromise;
}

function buildHeaders(userAccessToken?: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_PUB_KEY,
    Authorization: `Bearer ${userAccessToken ?? SUPABASE_PUB_KEY}`,
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : `Request failed with status ${res.status}`
    );
  }
  return data as T;
}

/**
 * Fetches active services visible to the caller's role:
 * - Unauthenticated (no userAccessToken): returns Quadrant AA (NMC) + Quadrant BA (Nfinity).
 * - Authenticated (with userAccessToken): returns AA, AB, BA, and BB.
 */
export async function fetchActiveServices(
  userAccessToken?: string
): Promise<CatalogService[]> {
  const url = `${SUPABASE_URL}/rest/v1/services?select=*&is_active=eq.true&order=brand.asc,quadrant.asc,base_rate_cents.asc`;
  const res = await fetch(url, { headers: buildHeaders(userAccessToken) });
  return parseJsonOrThrow<CatalogService[]>(res);
}

export async function fetchActiveAddons(
  userAccessToken?: string
): Promise<CatalogAddon[]> {
  const url = `${SUPABASE_URL}/rest/v1/addons?select=*&is_active=eq.true&order=name.asc`;
  const res = await fetch(url, { headers: buildHeaders(userAccessToken) });
  return parseJsonOrThrow<CatalogAddon[]>(res);
}

export async function calculateBookingQuote(
  payload: CalculateBookingQuoteRequest,
  userAccessToken?: string
): Promise<CalculateBookingQuoteResponse["quote"]> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/calculate-booking-quote`, {
    method: "POST",
    headers: buildHeaders(userAccessToken),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<
    CalculateBookingQuoteResponse | CalculateBookingQuoteResponse["quote"]
  >(res);
  return "quote" in data ? data.quote : data;
}

export async function createCheckoutSession(
  payload: CreateCheckoutSessionRequest,
  userAccessToken?: string
): Promise<CreateCheckoutSessionResponse> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/create-checkout-session`, {
    method: "POST",
    headers: buildHeaders(userAccessToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<CreateCheckoutSessionResponse>(res);
}

export async function logDeliveryAcceptance(
  payload: LogDeliveryAcceptanceRequest,
  userAccessToken: string
): Promise<LogDeliveryAcceptanceResponse> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/log-delivery-acceptance`, {
    method: "POST",
    headers: buildHeaders(userAccessToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<LogDeliveryAcceptanceResponse>(res);
}