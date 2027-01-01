-- ============================================================================
-- Workflow Phase C, step 1 (expand) — WO status lifecycle
-- Accepts both the legacy 'active' and the new statuses, so the deployed app
-- keeps working until the new build is live. Step 2 converts the old rows.
-- ============================================================================

ALTER TABLE work_orders DROP CONSTRAINT work_orders_status_check;
ALTER TABLE work_orders ADD CONSTRAINT work_orders_status_check CHECK (status IN (
  'active',
  'not_started', 'in_progress', 'completed', 'pat', 'handover', 'under_billing', 'billed',
  'on_hold', 'cancelled'));

CREATE TABLE work_order_status_history (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  work_order_id uuid NOT NULL,
  from_status   text,
  to_status     text NOT NULL,
  reason        text,
  changed_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_wo_status_history ON work_order_status_history(work_order_id, changed_at);

-- Read-only for clients: rows are written only by the trigger below
ALTER TABLE work_order_status_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY wo_status_history_select ON work_order_status_history
  FOR SELECT USING (company_id = public.company_id());
REVOKE INSERT, UPDATE, DELETE ON work_order_status_history FROM authenticated, anon;
GRANT SELECT ON work_order_status_history TO authenticated;

CREATE FUNCTION public.log_work_order_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO work_order_status_history (company_id, work_order_id, from_status, to_status, reason, changed_by)
    VALUES (NEW.company_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
            nullif(current_setting('app.status_reason', true), ''), auth.uid());
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER trg_log_work_order_status
  AFTER INSERT OR UPDATE OF status ON work_orders
  FOR EACH ROW EXECUTE FUNCTION public.log_work_order_status();

-- The one way to move a WO through its lifecycle
CREATE FUNCTION public.change_work_order_status(p_work_order_id uuid, p_to text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_stages constant text[] := ARRAY['not_started','in_progress','completed','pat','handover','under_billing','billed'];
  v_reason text := nullif(btrim(p_reason), '');
  v_role   text := public.user_role();
  v_from   text;
  v_base   text;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('company_admin', 'project_manager', 'project_control') THEN
    RAISE EXCEPTION 'You are not allowed to change the work order status';
  END IF;

  SELECT status INTO v_from FROM work_orders
  WHERE id = p_work_order_id AND company_id = public.company_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
  IF v_from = 'active' THEN v_from := 'in_progress'; END IF;
  IF v_from = p_to THEN RETURN; END IF;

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
    WHERE work_order_id = p_work_order_id AND to_status IN ('on_hold', 'cancelled')
      AND from_status NOT IN ('on_hold', 'cancelled')
    ORDER BY changed_at DESC LIMIT 1;
    IF p_to <> coalesce(v_base, 'not_started') THEN
      RAISE EXCEPTION 'Work can only resume at %', coalesce(v_base, 'not_started');
    END IF;
    IF v_from = 'cancelled' AND (v_role <> 'company_admin' OR v_reason IS NULL) THEN
      RAISE EXCEPTION 'Only a Company Admin can reopen a cancelled work order, with a reason';
    END IF;
  ELSIF array_position(v_stages, p_to) < array_position(v_stages, v_from) THEN
    IF v_role <> 'company_admin' THEN RAISE EXCEPTION 'Only a Company Admin can move a status backward'; END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'A reason is required'; END IF;
  ELSIF array_position(v_stages, p_to) <> array_position(v_stages, v_from) + 1 THEN
    RAISE EXCEPTION 'Stages cannot be skipped: % must be followed by %', v_from, v_stages[array_position(v_stages, v_from) + 1];
  END IF;

  PERFORM set_config('app.status_change', 'on', true);
  PERFORM set_config('app.status_reason', coalesce(v_reason, ''), true);
  UPDATE work_orders SET status = p_to WHERE id = p_work_order_id;
  PERFORM set_config('app.status_change', '', true);
  PERFORM set_config('app.status_reason', '', true);
END $$;

REVOKE ALL ON FUNCTION public.change_work_order_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_work_order_status(uuid, text, text) TO authenticated;
