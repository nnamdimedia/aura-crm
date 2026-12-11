-- ============================================================================
-- NMC & NFINITY BOOKING, RESOURCE LOCKING, VIP HOLDS & PREPAID LEDGER SCHEMA
-- Connects to existing public.companies and public.platform_contacts
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ----------------------------------------------------------------------------
-- 1. ENUMS
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.brand_code AS ENUM ('nfinity', 'nmc');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.portal_role AS ENUM ('client', 'member', 'corporate_vip', 'staff', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.resource_kind AS ENUM ('studio', 'equipment', 'photographer', 'staff');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.deposit_policy AS ENUM ('two_hour_min', 'percent_retainer', 'full_upfront');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.paperwork_requirement AS ENUM (
    'disabled',
    'optional',
    'required_before_confirm',
    'required_before_checkin'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.booking_status AS ENUM (
    'checkout_hold',   -- 10-minute lock during Stripe/Square/PayPal checkout
    'vip_hold',        -- 24-hour $0 courtesy hold for corporate superusers
    'confirmed',       -- Deposit paid, prepaid hours deducted, or Net terms approved
    'completed',
    'cancelled',
    'expired'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_gateway AS ENUM (
    'stripe',          -- Cards, Google Pay, Apple Pay
    'square',
    'paypal',
    'prepaid_hours',
    'corporate_invoice'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_purpose AS ENUM (
    'retainer_deposit',
    'two_hour_min_deposit',
    'remaining_balance',
    'security_hold',
    'hour_pack_purchase',
    'membership_renewal',
    'refund'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.ledger_entry_type AS ENUM (
    'pack_purchase',
    'subscription_grant',
    'booking_deduction',
    'booking_refund',
    'expiration',
    'admin_adjustment'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. PORTAL AUTH BRIDGE (Links auth.users -> platform_contacts & companies)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.portal_accounts (
  auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL UNIQUE REFERENCES public.platform_contacts(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  role public.portal_role NOT NULL DEFAULT 'client',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_portal_accounts_company ON public.portal_accounts(company_id);

-- ----------------------------------------------------------------------------
-- 3. RESOURCES, DEPENDENCIES & ADJUSTABLE BUFFERS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand public.brand_code NOT NULL,
  name text NOT NULL,
  kind public.resource_kind NOT NULL,
  google_calendar_id text,
  default_buffer_before_mins integer NOT NULL DEFAULT 0 CHECK (default_buffer_before_mins >= 0),
  default_buffer_after_mins integer NOT NULL DEFAULT 30 CHECK (default_buffer_after_mins >= 0),
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Controls mutual blocking between Nfinity & NMC until employees are added
CREATE TABLE IF NOT EXISTS public.resource_dependencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  target_resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_resource_id, target_resource_id),
  CHECK (source_resource_id <> target_resource_id)
);

-- ----------------------------------------------------------------------------
-- 4. SERVICES, FD-STYLE HOURLY TIERS & GEAR/CREW ADD-ONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand public.brand_code NOT NULL,
  primary_resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE RESTRICT,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  is_hourly boolean NOT NULL DEFAULT true,
  base_rate_cents integer NOT NULL CHECK (base_rate_cents >= 0),
  min_duration_mins integer NOT NULL DEFAULT 120 CHECK (min_duration_mins > 0),
  max_duration_mins integer NOT NULL DEFAULT 720,
  duration_increment_mins integer NOT NULL DEFAULT 60,
  deposit_rule public.deposit_policy NOT NULL DEFAULT 'percent_retainer',
  deposit_percent numeric(5,2) NOT NULL DEFAULT 50.00,
  security_hold_cents integer NOT NULL DEFAULT 0,
  paperwork_mode public.paperwork_requirement NOT NULL DEFAULT 'optional',
  contract_template_markdown text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Bulk hourly discounts (e.g., 1-3 hrs @ $100/hr, 4-7 hrs @ $85/hr, 8+ hrs @ $75/hr)
CREATE TABLE IF NOT EXISTS public.pricing_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  min_hours numeric(5,2) NOT NULL CHECK (min_hours > 0),
  max_hours numeric(5,2), -- NULL means unlimited upper bound
  hourly_rate_cents integer NOT NULL CHECK (hourly_rate_cents >= 0),
  label text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand public.brand_code NOT NULL,
  name text NOT NULL,
  description text,
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  per_hour boolean NOT NULL DEFAULT false,
  linked_resource_id uuid REFERENCES public.resources(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. CORPORATE RETAINER SUPERUSERS & PREPAID MEMBER WALLETS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.corporate_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
  primary_contact_id uuid REFERENCES public.platform_contacts(id) ON DELETE SET NULL,
  vip_holds_available integer NOT NULL DEFAULT 1 CHECK (vip_holds_available >= 0),
  vip_hold_duration_hours integer NOT NULL DEFAULT 24 CHECK (vip_hold_duration_hours > 0),
  custom_discount_pct numeric(5,2) NOT NULL DEFAULT 0.00 CHECK (custom_discount_pct BETWEEN 0 AND 100),
  waive_deposit boolean NOT NULL DEFAULT false,
  net_terms_days integer NOT NULL DEFAULT 0 CHECK (net_terms_days >= 0), -- 0 = pay at booking; 15/30 = Net invoice
  coi_verified_until date,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.member_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid REFERENCES public.platform_contacts(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  available_hours numeric(8,2) NOT NULL DEFAULT 0.00 CHECK (available_hours >= 0),
  rollover_cap_hours numeric(8,2),
  member_hourly_rate_cents integer, -- Discounted overage rate when prepaid hours run out
  subscription_gateway public.payment_gateway,
  subscription_external_id text,
  subscription_status text NOT NULL DEFAULT 'none',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_id IS NOT NULL OR company_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_wallets_contact ON public.member_wallets(contact_id) WHERE contact_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_member_wallets_company ON public.member_wallets(company_id) WHERE company_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 6. BOOKINGS, RESOURCE BLOCKS, DOCUMENTS & MULTI-GATEWAY PAYMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_number text NOT NULL UNIQUE DEFAULT ('BK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  brand public.brand_code NOT NULL,
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
  primary_resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE RESTRICT,
  contact_id uuid NOT NULL REFERENCES public.platform_contacts(id) ON DELETE RESTRICT,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  guardian_contact_id uuid REFERENCES public.platform_contacts(id) ON DELETE RESTRICT,

  status public.booking_status NOT NULL DEFAULT 'checkout_hold',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  buffer_before_mins integer NOT NULL DEFAULT 0 CHECK (buffer_before_mins >= 0),
  buffer_after_mins integer NOT NULL DEFAULT 30 CHECK (buffer_after_mins >= 0),
  hold_expires_at timestamptz,

  -- Financials (stored in integer cents to prevent floating-point drift)
  subtotal_cents integer NOT NULL DEFAULT 0,
  discount_cents integer NOT NULL DEFAULT 0,
  prepaid_hours_used numeric(8,2) NOT NULL DEFAULT 0.00,
  prepaid_credit_cents integer NOT NULL DEFAULT 0,
  total_due_cents integer NOT NULL DEFAULT 0,
  deposit_due_cents integer NOT NULL DEFAULT 0,
  amount_paid_cents integer NOT NULL DEFAULT 0,
  balance_due_cents integer GENERATED ALWAYS AS (GREATEST(0, total_due_cents - amount_paid_cents)) STORED,
  security_hold_cents integer NOT NULL DEFAULT 0,
  po_number text,

  -- Paperwork, Google Calendar & Access
  paperwork_requirement public.paperwork_requirement NOT NULL DEFAULT 'optional',
  paperwork_completed boolean NOT NULL DEFAULT false,
  google_event_id text,
  access_code text,
  client_notes text,
  internal_notes text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_bookings_contact ON public.bookings(contact_id);
CREATE INDEX IF NOT EXISTS idx_bookings_company ON public.bookings(company_id);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON public.bookings(starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_hold_expiry ON public.bookings(hold_expires_at)
  WHERE status IN ('checkout_hold', 'vip_hold');

-- Append-only audit ledger for prepaid hours
CREATE TABLE IF NOT EXISTS public.credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.member_wallets(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  delta_hours numeric(8,2) NOT NULL CHECK (delta_hours <> 0),
  entry_type public.ledger_entry_type NOT NULL,
  gateway public.payment_gateway,
  gateway_tx_id text,
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_wallet ON public.credit_ledger(wallet_id, created_at DESC);

-- Physical time-range lock table with GIST exclusion constraint (prevents all double-bookings)
CREATE TABLE IF NOT EXISTS public.resource_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  block_source text NOT NULL CHECK (block_source IN ('booking', 'dependency', 'google_calendar', 'admin_blackout')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  blocked_range tstzrange NOT NULL,
  google_event_id text,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT no_overlapping_active_resource_blocks
    EXCLUDE USING gist (resource_id WITH =, blocked_range WITH &&)
    WHERE (status = 'active')
);

CREATE INDEX IF NOT EXISTS idx_resource_blocks_lookup ON public.resource_blocks(resource_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_blocks_gcal ON public.resource_blocks(resource_id, google_event_id)
  WHERE google_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.booking_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL REFERENCES public.addons(id) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price_cents integer NOT NULL,
  total_price_cents integer NOT NULL
);

-- Contracts, e-signatures, COIs, moodboards & call sheets (files stored in Supabase Storage)
CREATE TABLE IF NOT EXISTS public.booking_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.platform_contacts(id) ON DELETE CASCADE,
  doc_type text NOT NULL CHECK (doc_type IN ('rental_agreement', 'model_release', 'coi', 'moodboard', 'call_sheet', 'other')),
  storage_path text NOT NULL,
  file_name text NOT NULL,
  signed_at timestamptz,
  signer_name text,
  signer_ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Multi-gateway payment & vaulted card/token log (Stripe, Square, PayPal, Prepaid, Invoice)
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  wallet_id uuid REFERENCES public.member_wallets(id) ON DELETE SET NULL,
  contact_id uuid NOT NULL REFERENCES public.platform_contacts(id) ON DELETE RESTRICT,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  gateway public.payment_gateway NOT NULL,
  purpose public.payment_purpose NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL DEFAULT 'USD',
  status text NOT NULL CHECK (status IN ('pending', 'authorized', 'succeeded', 'failed', 'refunded', 'released')),
  external_payment_id text,
  external_customer_id text,
  vaulted_payment_method_id text, -- Used to capture remaining balance or security holds later
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON public.payment_transactions(booking_id);

-- Two-way Google Calendar Watch webhook state
CREATE TABLE IF NOT EXISTS public.calendar_sync_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL UNIQUE REFERENCES public.resources(id) ON DELETE CASCADE,
  google_calendar_id text NOT NULL,
  channel_id text NOT NULL UNIQUE,
  google_resource_id text,
  sync_token text,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 7. TRIGGERS: WALLET BALANCE, RESOURCE BLOCK SYNC & CRM TIMELINE LOGGING
-- ----------------------------------------------------------------------------

-- A) Sync member_wallets.available_hours whenever credit_ledger receives an entry
CREATE OR REPLACE FUNCTION public.fn_apply_credit_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance numeric(8,2);
BEGIN
  UPDATE public.member_wallets
  SET available_hours = available_hours + NEW.delta_hours,
      updated_at = now()
  WHERE id = NEW.wallet_id
  RETURNING available_hours INTO v_new_balance;

  IF v_new_balance IS NULL THEN
    RAISE EXCEPTION 'Member wallet % not found', NEW.wallet_id;
  END IF;

  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Insufficient prepaid hours (resulting balance would be %)', v_new_balance;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_credit_ledger ON public.credit_ledger;
CREATE TRIGGER trg_apply_credit_ledger
  AFTER INSERT ON public.credit_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_apply_credit_ledger();

-- B) Sync resource_blocks across primary resource AND active dependencies
CREATE OR REPLACE FUNCTION public.fn_sync_booking_resource_blocks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_range tstzrange;
  v_dep record;
BEGIN
  -- Release locks if cancelled or expired
  IF NEW.status IN ('cancelled', 'expired') THEN
    UPDATE public.resource_blocks
    SET status = 'released'
    WHERE booking_id = NEW.id AND status = 'active';
    RETURN NEW;
  END IF;

  -- Active hold or confirmed booking: calculate buffered range
  v_range := tstzrange(
    NEW.starts_at - make_interval(mins => NEW.buffer_before_mins),
    NEW.ends_at + make_interval(mins => NEW.buffer_after_mins),
    '[)'
  );

  -- Refresh blocks for this booking cleanly so buffer/time edits re-validate GIST constraint
  DELETE FROM public.resource_blocks WHERE booking_id = NEW.id;

  -- 1. Lock primary resource (Nfinity Studio or NMC Photographer)
  INSERT INTO public.resource_blocks (resource_id, booking_id, block_source, status, blocked_range, summary)
  VALUES (NEW.primary_resource_id, NEW.id, 'booking', 'active', v_range, NEW.booking_number);

  -- 2. Lock all active dependent resources (blocks NMC when Nfinity is booked, and vice versa)
  FOR v_dep IN
    SELECT target_resource_id
    FROM public.resource_dependencies
    WHERE source_resource_id = NEW.primary_resource_id
      AND is_active = true
  LOOP
    INSERT INTO public.resource_blocks (resource_id, booking_id, block_source, status, blocked_range, summary)
    VALUES (v_dep.target_resource_id, NEW.id, 'dependency', 'active', v_range, NEW.booking_number || ' (linked)');
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_booking_resource_blocks ON public.bookings;
CREATE TRIGGER trg_sync_booking_resource_blocks
  AFTER INSERT OR UPDATE OF status, starts_at, ends_at, buffer_before_mins, buffer_after_mins, primary_resource_id
  ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_booking_resource_blocks();

-- C) Append booking/hold milestones directly into platform_contacts.notes_thread
CREATE OR REPLACE FUNCTION public.fn_log_booking_to_crm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note jsonb;
BEGIN
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status) THEN
    v_note := jsonb_build_object(
      'timestamp', now(),
      'source', 'booking_engine',
      'brand', NEW.brand,
      'booking_number', NEW.booking_number,
      'status', NEW.status,
      'starts_at', NEW.starts_at,
      'ends_at', NEW.ends_at,
      'total_due_cents', NEW.total_due_cents
    );

    UPDATE public.platform_contacts
    SET notes_thread = COALESCE(notes_thread, '[]'::jsonb) || jsonb_build_array(v_note),
        updated_at = now()
    WHERE id = NEW.contact_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_booking_to_crm ON public.bookings;
CREATE TRIGGER trg_log_booking_to_crm
  AFTER INSERT OR UPDATE OF status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_log_booking_to_crm();

-- ----------------------------------------------------------------------------
-- 8. ATOMIC RPCs (AVAILABILITY CHECK, HOLD CREATION & CRON CLEANUP)
-- ----------------------------------------------------------------------------

-- Check if a time window (plus resource buffers) is free across the resource + dependencies
CREATE OR REPLACE FUNCTION public.fn_check_slot_available(
  p_resource_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_custom_buffer_before integer DEFAULT NULL,
  p_custom_buffer_after integer DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before integer;
  v_after integer;
  v_range tstzrange;
  v_conflict_exists boolean;
BEGIN
  SELECT
    COALESCE(p_custom_buffer_before, default_buffer_before_mins),
    COALESCE(p_custom_buffer_after, default_buffer_after_mins)
  INTO v_before, v_after
  FROM public.resources
  WHERE id = p_resource_id AND is_active = true;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_range := tstzrange(
    p_starts_at - make_interval(mins => v_before),
    p_ends_at + make_interval(mins => v_after),
    '[)'
  );

  SELECT EXISTS (
    SELECT 1
    FROM public.resource_blocks rb
    WHERE rb.status = 'active'
      AND rb.blocked_range && v_range
      AND (
        rb.resource_id = p_resource_id
        OR rb.resource_id IN (
          SELECT target_resource_id
          FROM public.resource_dependencies
          WHERE source_resource_id = p_resource_id AND is_active = true
        )
      )
  ) INTO v_conflict_exists;

  RETURN NOT v_conflict_exists;
END;
$$;

-- Atomic booking/hold creator (handles 10-min checkout holds, 24-hr VIP holds & prepaid hours)
CREATE OR REPLACE FUNCTION public.fn_create_booking_hold(
  p_service_id uuid,
  p_contact_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_mode text DEFAULT 'checkout', -- 'checkout' | 'vip_hold'
  p_prepaid_hours_to_apply numeric DEFAULT 0,
  p_client_notes text DEFAULT NULL,
  p_po_number text DEFAULT NULL
)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_service public.services%ROWTYPE;
  v_resource public.resources%ROWTYPE;
  v_contact public.platform_contacts%ROWTYPE;
  v_corp public.corporate_accounts%ROWTYPE;
  v_wallet public.member_wallets%ROWTYPE;
  v_hours numeric(8,2);
  v_hourly_rate integer;
  v_subtotal integer;
  v_discount integer := 0;
  v_prepaid_credit integer := 0;
  v_total_due integer;
  v_deposit_due integer;
  v_status public.booking_status;
  v_hold_expires timestamptz;
  v_booking public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_service FROM public.services WHERE id = p_service_id AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service not found or inactive'; END IF;

  SELECT * INTO v_resource FROM public.resources WHERE id = v_service.primary_resource_id;
  SELECT * INTO v_contact FROM public.platform_contacts WHERE id = p_contact_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contact not found in CRM'; END IF;

  -- Enforce CRM minor protection rule
  IF (COALESCE(v_contact.is_minor, false) OR COALESCE(v_contact.minor_direct_block, false))
     AND v_contact.guardian_contact_id IS NULL THEN
    RAISE EXCEPTION 'Minor contact requires a guardian_contact_id on file before booking';
  END IF;

  v_hours := EXTRACT(EPOCH FROM (p_ends_at - p_starts_at)) / 3600.0;
  IF (v_hours * 60) < v_service.min_duration_mins THEN
    RAISE EXCEPTION 'Minimum booking duration is % minutes', v_service.min_duration_mins;
  END IF;

  -- Resolve FD-style tiered hourly rate if applicable
  SELECT hourly_rate_cents INTO v_hourly_rate
  FROM public.pricing_tiers
  WHERE service_id = v_service.id
    AND v_hours >= min_hours
    AND (max_hours IS NULL OR v_hours <= max_hours)
  ORDER BY min_hours DESC
  LIMIT 1;

  v_hourly_rate := COALESCE(v_hourly_rate, v_service.base_rate_cents);
  v_subtotal := CASE WHEN v_service.is_hourly THEN ROUND(v_hourly_rate * v_hours) ELSE v_service.base_rate_cents END;

  -- Apply corporate account perks if linked to company
  IF v_contact.company_id IS NOT NULL THEN
    SELECT * INTO v_corp FROM public.corporate_accounts
    WHERE company_id = v_contact.company_id AND is_active = true;
    IF FOUND AND v_corp.custom_discount_pct > 0 THEN
      v_discount := ROUND(v_subtotal * (v_corp.custom_discount_pct / 100.0));
    END IF;
  END IF;

  -- Apply prepaid member hours if requested
  IF p_prepaid_hours_to_apply > 0 THEN
    SELECT * INTO v_wallet FROM public.member_wallets
    WHERE contact_id = p_contact_id OR (v_contact.company_id IS NOT NULL AND company_id = v_contact.company_id)
    ORDER BY (contact_id = p_contact_id) DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND OR v_wallet.available_hours < p_prepaid_hours_to_apply THEN
      RAISE EXCEPTION 'Insufficient prepaid member hours available';
    END IF;

    v_prepaid_credit := ROUND(LEAST(p_prepaid_hours_to_apply, v_hours) * v_hourly_rate);
  END IF;

  v_total_due := GREATEST(0, v_subtotal - v_discount - v_prepaid_credit);

  -- Calculate required upfront deposit (2-hr min for Nfinity, 50% retainer for NMC)
  IF v_total_due = 0 OR COALESCE(v_corp.waive_deposit, false) OR COALESCE(v_corp.net_terms_days, 0) > 0 THEN
    v_deposit_due := 0;
  ELSIF v_service.deposit_rule = 'two_hour_min' THEN
    v_deposit_due := LEAST(v_total_due, v_hourly_rate * 2);
  ELSIF v_service.deposit_rule = 'percent_retainer' THEN
    v_deposit_due := ROUND(v_total_due * (v_service.deposit_percent / 100.0));
  ELSE
    v_deposit_due := v_total_due;
  END IF;

  -- Determine status & hold expiration
  IF p_mode = 'vip_hold' THEN
    IF v_corp.id IS NULL OR v_corp.vip_holds_available < 1 THEN
      RAISE EXCEPTION 'No 24-hour VIP hold credits available for this corporate account';
    END IF;
    UPDATE public.corporate_accounts
    SET vip_holds_available = vip_holds_available - 1, updated_at = now()
    WHERE id = v_corp.id;

    v_status := 'vip_hold';
    v_hold_expires := now() + make_interval(hours => v_corp.vip_hold_duration_hours);
  ELSIF v_total_due = 0 OR v_deposit_due = 0 THEN
    v_status := 'confirmed';
    v_hold_expires := NULL;
  ELSE
    v_status := 'checkout_hold';
    v_hold_expires := now() + interval '10 minutes';
  END IF;

  INSERT INTO public.bookings (
    brand, service_id, primary_resource_id, contact_id, company_id, guardian_contact_id,
    status, starts_at, ends_at, buffer_before_mins, buffer_after_mins, hold_expires_at,
    subtotal_cents, discount_cents, prepaid_hours_used, prepaid_credit_cents,
    total_due_cents, deposit_due_cents, security_hold_cents, po_number,
    paperwork_requirement, client_notes
  ) VALUES (
    v_service.brand, v_service.id, v_resource.id, p_contact_id, v_contact.company_id, v_contact.guardian_contact_id,
    v_status, p_starts_at, p_ends_at, v_resource.default_buffer_before_mins, v_resource.default_buffer_after_mins, v_hold_expires,
    v_subtotal, v_discount, p_prepaid_hours_to_apply, v_prepaid_credit,
    v_total_due, v_deposit_due, v_service.security_hold_cents, p_po_number,
    v_service.paperwork_mode, p_client_notes
  )
  RETURNING * INTO v_booking;

  -- Record prepaid hour deduction in append-only ledger
  IF p_prepaid_hours_to_apply > 0 THEN
    INSERT INTO public.credit_ledger (wallet_id, booking_id, delta_hours, entry_type, gateway, notes)
    VALUES (v_wallet.id, v_booking.id, -p_prepaid_hours_to_apply, 'booking_deduction', 'prepaid_hours', 'Applied to ' || v_booking.booking_number);
  END IF;

  RETURN v_booking;
END;
$$;

-- Scheduled cleanup RPC (invoke every 5 minutes via pg_cron or Edge Function)
CREATE OR REPLACE FUNCTION public.fn_release_expired_holds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_released_count integer := 0;
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT id, prepaid_hours_used
    FROM public.bookings
    WHERE status IN ('checkout_hold', 'vip_hold')
      AND hold_expires_at IS NOT NULL
      AND hold_expires_at < now()
    FOR UPDATE
  LOOP
    -- Refund prepaid hours if a hold expired before cash balance was paid
    IF v_rec.prepaid_hours_used > 0 THEN
      INSERT INTO public.credit_ledger (wallet_id, booking_id, delta_hours, entry_type, gateway, notes)
      SELECT wallet_id, v_rec.id, v_rec.prepaid_hours_used, 'booking_refund', 'prepaid_hours', 'Auto-refunded on hold expiry'
      FROM public.credit_ledger
      WHERE booking_id = v_rec.id AND entry_type = 'booking_deduction'
      LIMIT 1;
    END IF;

    UPDATE public.bookings
    SET status = 'expired', updated_at = now()
    WHERE id = v_rec.id;

    v_released_count := v_released_count + 1;
  END LOOP;

  RETURN v_released_count;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.portal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corporate_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_addons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_channels ENABLE ROW LEVEL SECURITY;

-- Helper to check admin/staff role cleanly in policies
CREATE OR REPLACE FUNCTION public.is_portal_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.portal_accounts
    WHERE auth_user_id = auth.uid() AND role IN ('staff', 'admin')
  );
$$;

-- Public catalog read (for Squarespace embeds)
CREATE POLICY "Public read active resources" ON public.resources FOR SELECT USING (is_active = true);
CREATE POLICY "Public read active services" ON public.services FOR SELECT USING (is_active = true);
CREATE POLICY "Public read pricing tiers" ON public.pricing_tiers FOR SELECT USING (true);
CREATE POLICY "Public read active addons" ON public.addons FOR SELECT USING (is_active = true);

-- Staff/Admin full access
CREATE POLICY "Staff full access portal_accounts" ON public.portal_accounts FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access resources" ON public.resources FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access dependencies" ON public.resource_dependencies FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access services" ON public.services FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access corporate_accounts" ON public.corporate_accounts FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access wallets" ON public.member_wallets FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access ledger" ON public.credit_ledger FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access bookings" ON public.bookings FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access resource_blocks" ON public.resource_blocks FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access documents" ON public.booking_documents FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access payments" ON public.payment_transactions FOR ALL USING (public.is_portal_staff());
CREATE POLICY "Staff full access sync_channels" ON public.calendar_sync_channels FOR ALL USING (public.is_portal_staff());

-- Client / Member / Corporate VIP self-service access
CREATE POLICY "Users view own portal account" ON public.portal_accounts
  FOR SELECT USING (auth_user_id = auth.uid());

CREATE POLICY "Users view own or company bookings" ON public.bookings
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.portal_accounts pa
      WHERE pa.auth_user_id = auth.uid()
        AND (pa.contact_id = bookings.contact_id OR (pa.company_id IS NOT NULL AND pa.company_id = bookings.company_id))
    )
  );

CREATE POLICY "Users view own corporate account" ON public.corporate_accounts
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.portal_accounts pa
      WHERE pa.auth_user_id = auth.uid() AND pa.company_id = corporate_accounts.company_id
    )
  );

CREATE POLICY "Users view own or company wallet" ON public.member_wallets
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.portal_accounts pa
      WHERE pa.auth_user_id = auth.uid()
        AND (pa.contact_id = member_wallets.contact_id OR (pa.company_id IS NOT NULL AND pa.company_id = member_wallets.company_id))
    )
  );

CREATE POLICY "Users view own credit ledger" ON public.credit_ledger
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.member_wallets mw
      JOIN public.portal_accounts pa ON pa.auth_user_id = auth.uid()
      WHERE mw.id = credit_ledger.wallet_id
        AND (pa.contact_id = mw.contact_id OR (pa.company_id IS NOT NULL AND pa.company_id = mw.company_id))
    )
  );

CREATE POLICY "Users view own documents" ON public.booking_documents
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.portal_accounts pa
      WHERE pa.auth_user_id = auth.uid()
        AND (pa.contact_id = booking_documents.contact_id OR (pa.company_id IS NOT NULL AND pa.company_id = booking_documents.company_id))
    )
  );

CREATE POLICY "Users view own payments" ON public.payment_transactions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.portal_accounts pa
      WHERE pa.auth_user_id = auth.uid()
        AND (pa.contact_id = payment_transactions.contact_id OR (pa.company_id IS NOT NULL AND pa.company_id = payment_transactions.company_id))
    )
  );

-- ----------------------------------------------------------------------------
-- 10. INITIAL SEED: NFINITY & NMC RESOURCES + MUTUAL BLOCKING
-- ----------------------------------------------------------------------------
WITH inserted_resources AS (
  INSERT INTO public.resources (brand, name, kind, default_buffer_before_mins, default_buffer_after_mins)
  VALUES
    ('nfinity', 'Nfinity Studio & Gear', 'studio', 15, 30),
    ('nmc', 'NMC Lead Photographer', 'photographer', 0, 30)
  RETURNING id, brand
)
INSERT INTO public.resource_dependencies (source_resource_id, target_resource_id, is_active, notes)
SELECT a.id, b.id, true, 'Single-operator mutual lock; set is_active = false when employees are added'
FROM inserted_resources a
CROSS JOIN inserted_resources b
WHERE a.id <> b.id
ON CONFLICT DO NOTHING;