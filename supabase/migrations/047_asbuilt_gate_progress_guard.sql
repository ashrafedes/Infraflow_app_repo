-- ============================================================================
-- 047 — Round-3 fixes:
--   1. The As-Built must exist/record on ANY assigned WO (not only after
--      'completed'): relax save_as_built to require an assigned contract and
--      reject only cancelled orders. Submit/approve/bill keep their own gates
--      (billing still requires 'handover').
--   2. Daily Progress entries must be blocked when the link's work order is
--      unassigned — enforce at the database, not only in the grid UI.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. save_as_built — the gate is "assigned", not "completed"
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_as_built(p_work_order_id uuid, p_items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_wo work_orders; v_status text;
BEGIN
  v_wo := lock_managed_work_order(p_work_order_id);
  IF v_wo.contract_id IS NULL THEN
    RAISE EXCEPTION 'Assign the work order to a contractor before recording the As-Built';
  END IF;
  IF v_wo.status IN ('unassigned', 'cancelled') THEN
    RAISE EXCEPTION 'The As-Built cannot be recorded on an unassigned or cancelled work order';
  END IF;
  SELECT status INTO v_status FROM as_builts WHERE work_order_id = v_wo.id;
  IF v_status IS NOT NULL AND v_status <> 'draft' THEN RAISE EXCEPTION 'Only a draft As-Built can be edited'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one As-Built item is required';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) i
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

-- ---------------------------------------------------------------------------
-- 2. progress_entries — refuse rows whose work order is not assigned yet.
--    Resolution: explicit work_order_id first, else the link's work orders.
--    A link with no work order stays allowed (plain site measurement).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_progress_wo_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.work_order_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM work_orders w
            WHERE w.id = NEW.work_order_id AND w.contract_id IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'WO_NOT_ASSIGNED: work order is not assigned to a contractor yet / أمر العمل غير معمّد بعد';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.link_code IS NOT NULL AND btrim(NEW.link_code) <> '' THEN
        IF EXISTS (
            SELECT 1 FROM work_orders w
            WHERE w.company_id = NEW.company_id
              AND w.project_id = NEW.project_id
              AND w.link_code = btrim(NEW.link_code)
        ) AND NOT EXISTS (
            SELECT 1 FROM work_orders w
            WHERE w.company_id = NEW.company_id
              AND w.project_id = NEW.project_id
              AND w.link_code = btrim(NEW.link_code)
              AND w.contract_id IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'WO_NOT_ASSIGNED: work order is not assigned to a contractor yet / أمر العمل غير معمّد بعد';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_progress_requires_assignment ON progress_entries;
CREATE TRIGGER trg_progress_requires_assignment
    BEFORE INSERT OR UPDATE OF work_order_id, link_code ON progress_entries
    FOR EACH ROW EXECUTE FUNCTION public.assert_progress_wo_assigned();
