-- Auto-stamp execution dates on lifecycle transitions:
--   start_date when the WO enters in_progress, end_date when it reaches
--   completed. COALESCE keeps any manually entered / forecast dates and
--   does not re-stamp on resume or backward/forward moves.
CREATE OR REPLACE FUNCTION public.change_work_order_status(p_work_order_id uuid, p_to text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_stages constant text[] := ARRAY['not_started','in_progress','completed','pat','handover','under_billing','billed'];
  v_reason text := nullif(btrim(p_reason), '');
  v_role   text := public.user_role();
  v_wo     work_orders;
  v_from   text;
  v_base   text;
BEGIN
  v_wo := lock_managed_work_order(p_work_order_id);
  v_from := CASE v_wo.status WHEN 'active' THEN 'in_progress' ELSE v_wo.status END;
  IF v_from = p_to THEN RETURN; END IF;
  IF v_from = 'unassigned' AND p_to <> 'cancelled' THEN
    RAISE EXCEPTION 'Assign the work order to a contractor under a contract first';
  END IF;

  IF p_to IN ('on_hold', 'cancelled') THEN
    IF v_from IN ('under_billing', 'billed', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot move from % to %', v_from, p_to;
    END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'A reason is required'; END IF;
    IF p_to = 'cancelled' AND v_role <> 'company_admin' THEN
      RAISE EXCEPTION 'Only a Company Admin can cancel a work order';
    END IF;
  ELSIF array_position(v_stages, p_to) IS NULL THEN
    RAISE EXCEPTION 'Unknown status %', p_to;
  ELSIF v_from IN ('on_hold', 'cancelled') THEN
    -- Resume exactly where the work stopped
    SELECT CASE from_status WHEN 'active' THEN 'in_progress' ELSE from_status END INTO v_base
    FROM work_order_status_history
    WHERE work_order_id = v_wo.id AND to_status IN ('on_hold', 'cancelled')
      AND from_status NOT IN ('on_hold', 'cancelled')
    ORDER BY changed_at DESC LIMIT 1;
    IF v_base = 'unassigned' THEN v_base := 'not_started'; END IF;
    IF p_to <> coalesce(v_base, 'not_started') THEN
      RAISE EXCEPTION 'Work can only resume at %', coalesce(v_base, 'not_started');
    END IF;
    IF v_from = 'cancelled' AND (v_role <> 'company_admin' OR v_reason IS NULL) THEN
      RAISE EXCEPTION 'Only a Company Admin can reopen a cancelled work order, with a reason';
    END IF;
  ELSIF array_position(v_stages, p_to) < array_position(v_stages, v_from) THEN
    IF v_role <> 'company_admin' THEN RAISE EXCEPTION 'Only a Company Admin can move a status backward'; END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'A reason is required'; END IF;
    -- Returning to execution means the approved quantities are no longer final
    IF p_to IN ('not_started', 'in_progress') THEN
      UPDATE as_builts SET status = 'draft', client_approver = NULL, client_approval_date = NULL
      WHERE work_order_id = v_wo.id;
    END IF;
  ELSIF array_position(v_stages, p_to) <> array_position(v_stages, v_from) + 1 THEN
    RAISE EXCEPTION 'Stages cannot be skipped: % must be followed by %', v_from, v_stages[array_position(v_stages, v_from) + 1];
  ELSIF p_to IN ('under_billing', 'billed') AND coalesce(current_setting('app.billing', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Billing stages are set by issuing the bill';
  END IF;

  PERFORM set_config('app.status_change', 'on', true);
  PERFORM set_config('app.status_reason', coalesce(v_reason, ''), true);
  UPDATE work_orders
  SET status = p_to,
      start_date = CASE WHEN p_to = 'in_progress' THEN coalesce(start_date, CURRENT_DATE) ELSE start_date END,
      end_date   = CASE WHEN p_to = 'completed'   THEN coalesce(end_date, CURRENT_DATE)   ELSE end_date   END
  WHERE id = v_wo.id;
  PERFORM set_config('app.status_change', '', true);
  PERFORM set_config('app.status_reason', '', true);
END $function$;
