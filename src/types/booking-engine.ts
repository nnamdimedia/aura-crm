export type BrandCode = "nmc" | "nfinity";
export type ServiceQuadrant = "AA" | "AB" | "BA" | "BB";
export type LocationMode = "in_studio" | "on_location";
export type PaymentRail = "card" | "us_bank_account" | "customer_balance";
export type HighPassTier = 1 | 2 | 3;
export type DepositPolicy = "percent_retainer" | "two_hour_min" | "full_upfront";
export type PaperworkRequirement =
  | "optional"
  | "required_before_checkin"
  | "required_before_confirm";

export type BookingStatus =
  | "checkout_hold"
  | "vip_hold"
  | "ach_clearing"
  | "confirmed"
  | "stand_down_unpaid"
  | "balance_delinquent"
  | "completed"
  | "cancelled"
  | "expired";

export interface CatalogService {
  id: string;
  brand: BrandCode;
  quadrant: ServiceQuadrant;
  primary_resource_id: string;
  name: string;
  slug: string;
  description: string | null;
  is_hourly: boolean;
  base_rate_cents: number;
  min_duration_mins: number;
  max_duration_mins: number;
  duration_increment_mins: number;
  deposit_rule: DepositPolicy;
  deposit_percent: number;
  security_hold_cents: number;
  paperwork_mode: PaperworkRequirement;
  is_active: boolean;
  is_public_self_serve: boolean;
}

export interface CatalogAddon {
  id: string;
  name: string;
  price_cents: number;
  percent_of_base: number;
  per_hour: boolean;
  is_active: boolean;
  is_public_self_serve: boolean;
}

/* ============================================================================
 * 1. CALCULATE-BOOKING-QUOTE
 * ========================================================================== */

export interface CalculateBookingQuoteRequest {
  service_id: string;
  starts_at: string; // ISO-8601 with offset, e.g. "2027-01-26T09:00:00-05:00"
  ends_at: string;   // ISO-8601 with offset, e.g. "2027-01-26T17:00:00-05:00"
  location_mode: LocationMode;
  location_address?: string; // Required when location_mode === "on_location"
  addon_ids?: string[];
  contact_id?: string;
  company_id?: string;
  prepaid_hours_to_apply?: number; // Minimum 4 hours for Nfinity monthly retainer redemption
  selected_rail?: PaymentRail;
}

export interface TravelBreakdown {
  zone: 0 | 1 | 2 | 3 | 4;
  distance_miles: number;
  fee_cents: number;
  buffer_before_mins: number;
  buffer_after_mins: number;
  requires_overnight_hotel: boolean;
  requires_custom_approval: boolean;
}

export interface PaymentRoutingSummary {
  tier: HighPassTier;
  ach_eligible_by_lead_time: boolean; // True when >= 7 business days before starts_at
  allowed_rails: PaymentRail[];
  recommended_rail: PaymentRail;
  requires_3ds: boolean; // True when card charge >= $1,000 (100000 cents)
}

export interface BookingQuote {
  service: Pick<
    CatalogService,
    | "id"
    | "name"
    | "brand"
    | "quadrant"
    | "is_hourly"
    | "base_rate_cents"
    | "security_hold_cents"
    | "paperwork_mode"
  >;
  hours: number;
  hourly_rate_cents: number;
  business_days_until_start: number;
  base_subtotal_cents: number;
  short_notice_rush_cents: number; // +40% for NMC bookings <= 120 hours out
  addons_subtotal_cents: number;
  discount_cents: number;          // Includes corporate % + Tier 3 ACH/Wire credits (-$100 / -$150)
  prepaid_hours_used: number;
  prepaid_credit_cents: number;
  travel: TravelBreakdown;
  total_due_cents: number;
  deposit_due_cents: number;
  balance_due_cents: number;
  payment_routing: PaymentRoutingSummary;
  ach_perk_label: string | null;   // Complimentary zero-COGS perk when Tier 2/3 ACH is selected
}

export interface CalculateBookingQuoteResponse {
  ok: boolean;
  quote: BookingQuote;
}

/* ============================================================================
 * 2. CREATE-CHECKOUT-SESSION
 * ========================================================================== */

export interface CheckoutContactInput {
  contact_id?: string;
  full_name: string;
  email: string;
  phone?: string;
  company_name?: string;
  guardian_contact_id?: string; // Required if contact is flagged is_minor / minor_direct_block
}

export interface CreateCheckoutSessionRequest extends CalculateBookingQuoteRequest {
  mode?: "checkout" | "vip_hold"; // Default: "checkout"
  contact: CheckoutContactInput;
  pay_in_full?: boolean;           // Default: false (charges deposit_due_cents; true charges total_due_cents)
  po_number?: string;
  client_notes?: string;
  success_url: string;             // e.g. "https://yourdomain.com/portal/bookings/success?session_id={CHECKOUT_SESSION_ID}"
  cancel_url: string;              // e.g. "https://yourdomain.com/portal/book?cancelled=1"
}

export interface CreateCheckoutSessionResponse {
  ok: boolean;
  booking: {
    id: string;
    booking_number: string;        // e.g. "NMC-2027-0042" or "NF-2027-0019"
    status: BookingStatus;
    hold_expires_at: string | null; // 10-min checkout lock or 24-hr VIP hold expiry
    total_due_cents: number;
    deposit_due_cents: number;
    security_hold_cents: number;
    payment_rail: PaymentRail;
  };
  stripe?: {
    checkout_url?: string | null;  // Present when using Stripe Hosted Checkout redirect
    session_id?: string | null;
    client_secret?: string | null; // Present when using Stripe Elements (pk_live_)
    payment_intent_id?: string | null;
    payment_method_types: PaymentRail[]; // Strictly ["card"], ["us_bank_account"], or ["customer_balance"]
  };
}

/* ============================================================================
 * 3. LOG-DELIVERY-ACCEPTANCE
 * ========================================================================== */

export type DeliveryAuditAction =
  | "proof_approved"
  | "master_downloaded"
  | "license_issued";

export interface DeliveryAuditEntry {
  timestamp: string;
  action: DeliveryAuditAction;
  asset_label: string | null;
  ip: string;
  user_agent: string;
}

export interface LogDeliveryAcceptanceRequest {
  booking_id: string;
  action: DeliveryAuditAction;
  asset_label?: string; // e.g. "Campaign_Masters_300DPI_Final.zip"
}

export interface LogDeliveryAcceptanceResponse {
  ok: boolean;
  booking: {
    id: string;
    booking_number: string;
    proof_approved_at: string | null;
    delivered_at: string | null;
    delivery_audit_log: DeliveryAuditEntry[];
  };
}