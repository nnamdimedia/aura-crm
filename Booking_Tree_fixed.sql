-- ============================================================================
-- BOOKING_TREE CORRECTIONS
-- Run after Booking_Tree.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- FIX 1: GRANTs for anon (Squarespace public embeds) and authenticated users
-- The RLS policies exist but base table permissions were missing — policies
-- are never evaluated without an underlying GRANT.
-- ----------------------------------------------------------------------------

-- Public catalog (anon = unauthenticated Squarespace visitors)
GRANT SELECT ON public.resources        TO anon;
GRANT SELECT ON public.services         TO anon;
GRANT SELECT ON public.pricing_tiers    TO anon;
GRANT SELECT ON public.addons           TO anon;

-- Authenticated portal users (clients, members, corporate VIPs, staff, admin)
GRANT SELECT, INSERT, UPDATE            ON public.portal_accounts         TO authenticated;
GRANT SELECT                            ON public.resources                TO authenticated;
GRANT SELECT                            ON public.services                 TO authenticated;
GRANT SELECT                            ON public.pricing_tiers            TO authenticated;
GRANT SELECT                            ON public.addons                   TO authenticated;
GRANT SELECT                            ON public.corporate_accounts       TO authenticated;
GRANT SELECT                            ON public.member_wallets           TO authenticated;
GRANT SELECT                            ON public.credit_ledger            TO authenticated;
GRANT SELECT, INSERT                    ON public.bookings                 TO authenticated;
GRANT SELECT                            ON public.resource_blocks          TO authenticated;
GRANT SELECT, INSERT                    ON public.booking_addons           TO authenticated;
GRANT SELECT, INSERT                    ON public.booking_documents        TO authenticated;
GRANT SELECT                            ON public.payment_transactions     TO authenticated;

-- Service role (Edge Functions) — full access
GRANT ALL ON public.portal_accounts         TO service_role;
GRANT ALL ON public.resources               TO service_role;
GRANT ALL ON public.resource_dependencies   TO service_role;
GRANT ALL ON public.services                TO service_role;
GRANT ALL ON public.pricing_tiers           TO service_role;
GRANT ALL ON public.addons                  TO service_role;
GRANT ALL ON public.corporate_accounts      TO service_role;
GRANT ALL ON public.member_wallets          TO service_role;
GRANT ALL ON public.credit_ledger           TO service_role;
GRANT ALL ON public.bookings                TO service_role;
GRANT ALL ON public.resource_blocks         TO service_role;
GRANT ALL ON public.booking_addons          TO service_role;
GRANT ALL ON public.booking_documents       TO service_role;
GRANT ALL ON public.payment_transactions    TO service_role;
GRANT ALL ON public.calendar_sync_channels  TO service_role;


-- ----------------------------------------------------------------------------
-- FIX 2: updated_at triggers for all tables that have the column
-- Reuses the set_updated_at() function created in migration_phase1.sql
-- ----------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TRIGGER trg_portal_accounts_updated_at
    BEFORE UPDATE ON public.portal_accounts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_resources_updated_at
    BEFORE UPDATE ON public.resources
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_services_updated_at
    BEFORE UPDATE ON public.services
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_corporate_accounts_updated_at
    BEFORE UPDATE ON public.corporate_accounts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_member_wallets_updated_at
    BEFORE UPDATE ON public.member_wallets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ----------------------------------------------------------------------------
-- FIX 3: Add availability pre-check inside fn_create_booking_hold
-- The original relied solely on the GIST constraint exception — correct but
-- produces an opaque error. This version pre-checks and raises a clean message.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_create_booking_hold(
  p_service_id uuid,
  p_contact_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_mode text DEFAULT 'checkout',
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

  IF (COALESCE(v_contact.is_minor, false) OR COALESCE(v_contact.minor_direct_block, false))
     AND v_contact.guardian_contact_id IS NULL THEN
    RAISE EXCEPTION 'Minor contact requires a guardian_contact_id on file before booking';
  END IF;

  v_hours := EXTRACT(EPOCH FROM (p_ends_at - p_starts_at)) / 3600.0;
  IF (v_hours * 60) < v_service.min_duration_mins THEN
    RAISE EXCEPTION 'Minimum booking duration is % minutes', v_service.min_duration_mins;
  END IF;

  -- FIX 3: Pre-check availability before any writes
  IF NOT public.fn_check_slot_available(v_service.primary_resource_id, p_starts_at, p_ends_at) THEN
    RAISE EXCEPTION 'Time slot is not available — resource is already booked or blocked for that window';
  END IF;

  SELECT hourly_rate_cents INTO v_hourly_rate
  FROM public.pricing_tiers
  WHERE service_id = v_service.id
    AND v_hours >= min_hours
    AND (max_hours IS NULL OR v_hours <= max_hours)
  ORDER BY min_hours DESC
  LIMIT 1;

  v_hourly_rate := COALESCE(v_hourly_rate, v_service.base_rate_cents);
  v_subtotal := CASE WHEN v_service.is_hourly THEN ROUND(v_hourly_rate * v_hours) ELSE v_service.base_rate_cents END;

  IF v_contact.company_id IS NOT NULL THEN
    SELECT * INTO v_corp FROM public.corporate_accounts
    WHERE company_id = v_contact.company_id AND is_active = true;
    IF FOUND AND v_corp.custom_discount_pct > 0 THEN
      v_discount := ROUND(v_subtotal * (v_corp.custom_discount_pct / 100.0));
    END IF;
  END IF;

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

  IF v_total_due = 0 OR COALESCE(v_corp.waive_deposit, false) OR COALESCE(v_corp.net_terms_days, 0) > 0 THEN
    v_deposit_due := 0;
  ELSIF v_service.deposit_rule = 'two_hour_min' THEN
    v_deposit_due := LEAST(v_total_due, v_hourly_rate * 2);
  ELSIF v_service.deposit_rule = 'percent_retainer' THEN
    v_deposit_due := ROUND(v_total_due * (v_service.deposit_percent / 100.0));
  ELSE
    v_deposit_due := v_total_due;
  END IF;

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

  IF p_prepaid_hours_to_apply > 0 THEN
    INSERT INTO public.credit_ledger (wallet_id, booking_id, delta_hours, entry_type, gateway, notes)
    VALUES (v_wallet.id, v_booking.id, -p_prepaid_hours_to_apply, 'booking_deduction', 'prepaid_hours', 'Applied to ' || v_booking.booking_number);
  END IF;

  RETURN v_booking;
END;
$$;


-- ----------------------------------------------------------------------------
-- FIX 4: Self-registration INSERT policy for portal_accounts
-- Without this, new clients cannot create their own portal account.
-- ----------------------------------------------------------------------------

CREATE POLICY "Users can create own portal account" ON public.portal_accounts
  FOR INSERT WITH CHECK (auth_user_id = auth.uid());


-- ----------------------------------------------------------------------------
-- FIX 5: Cron job for expired hold cleanup (every 5 minutes)
-- The original schema defined fn_release_expired_holds but never scheduled it.
-- ----------------------------------------------------------------------------

SELECT cron.schedule(
  'release-expired-holds',
  '*/5 * * * *',
  $$
  SELECT public.fn_release_expired_holds();
  $$
);


-- ----------------------------------------------------------------------------
-- VERIFICATION
-- ----------------------------------------------------------------------------

SELECT 'portal_accounts'       AS tbl, COUNT(*) FROM public.portal_accounts
UNION ALL SELECT 'resources',                    COUNT(*) FROM public.resources
UNION ALL SELECT 'resource_dependencies',        COUNT(*) FROM public.resource_dependencies
UNION ALL SELECT 'services',                     COUNT(*) FROM public.services
UNION ALL SELECT 'bookings',                     COUNT(*) FROM public.bookings;
