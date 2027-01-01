-- ============================================================================
-- Workflow Phase E — As-Built with client approval, plus the 'unassigned'
-- (غير معمد) stage that precedes Not Started until a contract is assigned.
-- ============================================================================

CREATE TABLE as_builts (
  work_order_id        uuid PRIMARY KEY,
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  submitted_at         timestamptz,
  submitted_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  client_approver      text,
  client_approval_date date,
  recorded_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  rejection_reason     text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE CASCADE,
  CHECK (status <> 'approved' OR (client_approver IS NOT NULL AND client_approval_date IS NOT NULL))
);

CREATE TABLE as_built_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  work_order_id uuid NOT NULL REFERENCES as_builts(work_order_id) ON DELETE CASCADE,
  activity_id   uuid NOT NULL,
  qty           numeric NOT NULL CHECK (qty >= 0),
  UNIQUE (work_order_id, activity_id),
  FOREIGN KEY (company_id, activity_id) REFERENCES activities(company_id, id)
);

ALTER TABLE as_builts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE as_built_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY as_builts_select ON as_builts FOR SELECT USING (company_id = public.company_id());
CREATE POLICY as_built_items_select ON as_built_items FOR SELECT USING (company_id = public.company_id());
REVOKE ALL ON as_builts, as_built_items FROM authenticated, anon;
GRANT SELECT ON as_builts, as_built_items TO authenticated;

ALTER TABLE attachments DROP CONSTRAINT attachments_category_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_category_check
  CHECK (category IN ('signed_contract', 'commercial_register', 'as_built_drawing', 'other'));

-- Locks and returns a WO of the caller's company, for management roles only
CREATE FUNCTION public.lock_managed_work_order(p_work_order_id uuid) RETURNS work_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_wo work_orders;
BEGIN
  IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control') THEN
    RAISE EXCEPTION 'You are not allowed to perform this action';
  END IF;
  SELECT * INTO v_wo FROM work_orders
  WHERE id = p_work_order_id AND company_id = public.company_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
  RETURN v_wo;
END $$;
REVOKE ALL ON FUNCTION public.lock_managed_work_order(uuid) FROM PUBLIC, anon, authenticated;

-- p_items: [{ "activity_id": uuid, "qty": number }]
CREATE FUNCTION public.save_as_built(p_work_order_id uuid, p_items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_wo work_orders; v_status text;
BEGIN
  v_wo := lock_managed_work_order(p_work_order_id);
  IF v_wo.status NOT IN ('completed', 'pat', 'handover') THEN
    RAISE EXCEPTION 'As-Built can be recorded only after the work is completed and before billing';
  END IF;
  SELECT status INTO v_status FROM as_builts WHERE work_order_id = v_wo.id;
  IF v_status IS NOT NULL AND v_status <> 'draft' THEN RAISE EXCEPTION 'Only a draft As-Built can be edited'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one As-Built item is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) i
    LEFT JOIN activities a ON a.id = (i->>'activity_id')::uuid AND a.project_id = v_wo.project_id
    WHERE a.id IS NULL OR (i->>'qty') IS NULL
  ) THEN RAISE EXCEPTION 'Every item needs a quantity and must belong to the project BOQ'; END IF;

  INSERT INTO as_builts (work_order_id, company_id) VALUES (v_wo.id, v_wo.company_id)
  ON CONFLICT (work_order_id) DO NOTHING;
  DELETE FROM as_built_items WHERE work_order_id = v_wo.id;
  INSERT INTO as_built_items (company_id, work_order_id, activity_id, qty)
  SELECT v_wo.company_id, v_wo.id, (i->>'activity_id')::uuid, (i->>'qty')::numeric
  FROM jsonb_array_elements(p_items) i;
END $$;

CREATE FUNCTION public.submit_as_built(p_work_order_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_wo work_orders;
BEGIN
  v_wo := lock_managed_work_order(p_work_order_id);
  IF NOT EXISTS (SELECT 1 FROM as_built_items WHERE work_order_id = v_wo.id AND qty > 0) THEN
    RAISE EXCEPTION 'The As-Built has no executed quantities';
  END IF;
  UPDATE as_builts SET status = 'submitted', submitted_at = now(), submitted_by = auth.uid(), rejection_reason = NULL
  WHERE work_order_id = v_wo.id AND status = 'draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft As-Built can be submitted'; END IF;
END $$;

-- Records the client's decision. Rejection returns the As-Built to draft.
CREATE FUNCTION public.decide_as_built(
  p_work_order_id uuid, p_approved boolean, p_approver text DEFAULT NULL, p_date date DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_wo work_orders;
BEGIN
  v_wo := lock_managed_work_order(p_work_order_id);
  IF p_approved IS NULL THEN RAISE EXCEPTION 'A decision is required'; END IF;
  IF p_approved AND (nullif(btrim(p_approver), '') IS NULL OR p_date IS NULL) THEN
    RAISE EXCEPTION 'Client approver and approval date are required';
  END IF;
  IF NOT p_approved AND nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'A reason is required'; END IF;
  UPDATE as_builts SET
    status = CASE WHEN p_approved THEN 'approved' ELSE 'draft' END,
    client_approver = CASE WHEN p_approved THEN btrim(p_approver) END,
    client_approval_date = CASE WHEN p_approved THEN p_date END,
    rejection_reason = CASE WHEN p_approved THEN NULL ELSE btrim(p_reason) END,
    recorded_by = auth.uid()
  WHERE work_order_id = v_wo.id AND status = 'submitted';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a submitted As-Built can be approved or rejected'; END IF;
END $$;

-- 'unassigned' stage: follows the contract automatically
ALTER TABLE work_orders DROP CONSTRAINT work_orders_status_check;
ALTER TABLE work_orders ADD CONSTRAINT work_orders_status_check CHECK (status IN (
  'active', 'unassigned',
  'not_started', 'in_progress', 'completed', 'pat', 'handover', 'under_billing', 'billed',
  'on_hold', 'cancelled'));

CREATE FUNCTION public.sync_assignment_status() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status = 'unassigned' AND NEW.contract_id IS NOT NULL THEN NEW.status := 'not_started';
  ELSIF NEW.status = 'not_started' AND NEW.contract_id IS NULL THEN NEW.status := 'unassigned';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_sync_assignment_status BEFORE INSERT OR UPDATE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION public.sync_assignment_status();

-- "UPDATE OF status" does not fire when a BEFORE trigger changes the status
DROP TRIGGER trg_log_work_order_status ON work_orders;
CREATE TRIGGER trg_log_work_order_status AFTER INSERT OR UPDATE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION public.log_work_order_status();

CREATE OR REPLACE FUNCTION public.change_work_order_status(p_work_order_id uuid, p_to text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  UPDATE work_orders SET status = p_to WHERE id = v_wo.id;
  PERFORM set_config('app.status_change', '', true);
  PERFORM set_config('app.status_reason', '', true);
END $$;

REVOKE ALL ON FUNCTION public.save_as_built(uuid, jsonb), public.submit_as_built(uuid),
  public.decide_as_built(uuid, boolean, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_as_built(uuid, jsonb), public.submit_as_built(uuid),
  public.decide_as_built(uuid, boolean, text, date, text) TO authenticated;
