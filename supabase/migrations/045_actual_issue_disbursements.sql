-- ============================================================================
-- 045 — Two-stage material disbursement (صرفية):
--   Stage 1: Material Request (طلب صرف) — numbered authorisation, moves NO
--            stock and posts NOTHING to any balance.
--   Stage 2: Actual Issue (الصرف الفعلي / إذن صرف) — DIS-… voucher recording the
--            ACTUAL quantities handed to the contractor (may be partial).
--            Only the actual issue decreases warehouse stock and posts to the
--            contractor's material balance for the WO.
--   Request lifecycle: open → partially_issued → fully_issued | closed_short.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. New status vocabulary on material_requests (legacy rows mapped over)
-- ---------------------------------------------------------------------------
ALTER TABLE material_requests DROP CONSTRAINT IF EXISTS material_requests_status_check;
UPDATE material_requests SET status = 'open'         WHERE status = 'pending';
UPDATE material_requests SET status = 'fully_issued' WHERE status = 'collected';
ALTER TABLE material_requests
    ADD CONSTRAINT material_requests_status_check
    CHECK (status IN ('open', 'partially_issued', 'fully_issued', 'closed_short', 'cancelled'));
ALTER TABLE material_requests ALTER COLUMN status SET DEFAULT 'open';
ALTER TABLE material_requests ADD COLUMN IF NOT EXISTS closed_note TEXT;

-- ---------------------------------------------------------------------------
-- 2. Disbursements (إذن صرف) + lines
-- ---------------------------------------------------------------------------
-- Composite FK needs a matching unique key (same pattern as permits in 043)
CREATE UNIQUE INDEX IF NOT EXISTS uq_material_requests_company_id
    ON material_requests (company_id, id);

CREATE TABLE material_disbursements (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    material_request_id  uuid NOT NULL,
    disbursement_number  text NOT NULL,
    movement_id          uuid REFERENCES material_movements(id),
    issued_at            timestamptz NOT NULL DEFAULT now(),
    issued_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    notes                text,
    created_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (company_id, disbursement_number),
    FOREIGN KEY (company_id, material_request_id) REFERENCES material_requests(company_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_material_disbursements_req ON material_disbursements(material_request_id);
CREATE UNIQUE INDEX uq_material_disbursements_company_id
    ON material_disbursements (company_id, id);

CREATE TABLE material_disbursement_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    disbursement_id  uuid NOT NULL,
    material_id      uuid NOT NULL,
    qty              numeric NOT NULL CHECK (qty > 0),
    UNIQUE (disbursement_id, material_id),
    FOREIGN KEY (company_id, disbursement_id) REFERENCES material_disbursements(company_id, id) ON DELETE CASCADE,
    FOREIGN KEY (company_id, material_id) REFERENCES materials(company_id, id)
);

CREATE TRIGGER trg_set_company_material_disbursements
    BEFORE INSERT ON material_disbursements
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();
CREATE TRIGGER trg_set_company_material_disbursement_lines
    BEFORE INSERT ON material_disbursement_lines
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

ALTER TABLE material_disbursements ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_disbursement_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY material_disbursements_select ON material_disbursements
    FOR SELECT USING (company_id = public.company_id());
CREATE POLICY material_disbursement_lines_select ON material_disbursement_lines
    FOR SELECT USING (company_id = public.company_id());
REVOKE INSERT, UPDATE, DELETE ON material_disbursements, material_disbursement_lines FROM authenticated, anon;

-- ---------------------------------------------------------------------------
-- 3. record_actual_issue: posts the ACTUAL hand-over for a request
--    p_lines: [{ "material_id": uuid, "qty": number }] — each ≤ remaining
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.record_actual_issue(
    p_request_id  uuid,
    p_lines       jsonb,
    p_issued_date date DEFAULT NULL,
    p_notes       text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_req        material_requests;
    v_wo         work_orders;
    v_movement   uuid;
    v_disb_id    uuid;
    v_disb_no    text;
    v_line       jsonb;
    v_requested  numeric;
    v_done       numeric;
    v_qty        numeric;
    v_remaining_open boolean;
    v_seq        int;
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'warehouse_man') THEN
        RAISE EXCEPTION 'You are not allowed to record an issue';
    END IF;

    SELECT * INTO v_req FROM material_requests
    WHERE id = p_request_id AND company_id = public.company_id() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Material request not found'; END IF;
    IF v_req.status NOT IN ('open', 'partially_issued') THEN
        RAISE EXCEPTION 'Only an open or partially issued request can receive an issue';
    END IF;
    IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION 'At least one line is required';
    END IF;

    SELECT * INTO v_wo FROM work_orders WHERE id = v_req.work_order_id;

    -- Validate each actual quantity against what remains on the request
    FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
        v_qty := (v_line->>'qty')::numeric;
        IF v_qty IS NULL OR v_qty <= 0 THEN
            RAISE EXCEPTION 'Every issue quantity must be greater than zero';
        END IF;
        SELECT ri.qty INTO v_requested FROM material_request_items ri
        WHERE ri.material_request_id = v_req.id
          AND ri.material_id = (v_line->>'material_id')::uuid;
        IF v_requested IS NULL THEN
            RAISE EXCEPTION 'Material % is not on this request', v_line->>'material_id';
        END IF;
        SELECT coalesce(sum(dl.qty), 0) INTO v_done
        FROM material_disbursement_lines dl
        JOIN material_disbursements d ON d.id = dl.disbursement_id
        WHERE d.material_request_id = v_req.id
          AND dl.material_id = (v_line->>'material_id')::uuid;
        IF v_qty > v_requested - v_done THEN
            RAISE EXCEPTION 'Issue quantity % exceeds the request remaining % for this material', v_qty, v_requested - v_done;
        END IF;
    END LOOP;

    -- The ISSUE movement: warehouse stock decreases; supplier-direct touches none
    INSERT INTO material_movements (
        company_id, movement_number, movement_date, movement_type,
        supplier_id, source_warehouse_id, destination_work_order_id,
        responsible_user_id, notes
    ) VALUES (
        v_req.company_id, generate_movement_number(v_req.company_id), coalesce(p_issued_date, CURRENT_DATE), 'ISSUE',
        v_req.supplier_id, v_req.warehouse_id, v_req.work_order_id,
        auth.uid(), 'Disbursement on request ' || v_req.request_number
    ) RETURNING id INTO v_movement;

    INSERT INTO material_movement_lines (movement_id, material_id, quantity)
    SELECT v_movement, (l->>'material_id')::uuid, (l->>'qty')::numeric
    FROM jsonb_array_elements(p_lines) l;

    -- The disbursement voucher itself
    SELECT count(*) + 1 INTO v_seq FROM material_disbursements WHERE company_id = v_req.company_id;
    v_disb_no := 'DIS-' || lpad(v_seq::text, 6, '0');
    INSERT INTO material_disbursements (
        company_id, material_request_id, disbursement_number, movement_id,
        issued_at, issued_by, notes
    ) VALUES (
        v_req.company_id, v_req.id, v_disb_no, v_movement,
        coalesce(p_issued_date, CURRENT_DATE)::timestamptz, auth.uid(), nullif(p_notes, '')
    ) RETURNING id INTO v_disb_id;

    INSERT INTO material_disbursement_lines (company_id, disbursement_id, material_id, qty)
    SELECT v_req.company_id, v_disb_id, (l->>'material_id')::uuid, (l->>'qty')::numeric
    FROM jsonb_array_elements(p_lines) l;

    -- Request status: fully issued when every line has zero remaining
    SELECT EXISTS (
        SELECT 1 FROM material_request_items ri
        WHERE ri.material_request_id = v_req.id
          AND ri.qty > coalesce((
              SELECT sum(dl.qty) FROM material_disbursement_lines dl
              JOIN material_disbursements d ON d.id = dl.disbursement_id
              WHERE d.material_request_id = v_req.id AND dl.material_id = ri.material_id), 0)
    ) INTO v_remaining_open;

    UPDATE material_requests
    SET status = CASE WHEN v_remaining_open THEN 'partially_issued' ELSE 'fully_issued' END,
        collected_at = now(), collected_by = auth.uid(), movement_id = v_movement
    WHERE id = v_req.id;

    RETURN v_disb_id;
END $$;

-- Close an open/partial request short (المتبقي لن يُصرف)
CREATE FUNCTION public.close_material_request_short(p_request_id uuid, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control') THEN
        RAISE EXCEPTION 'You are not allowed to close a request';
    END IF;
    UPDATE material_requests
    SET status = 'closed_short', closed_note = nullif(p_note, '')
    WHERE id = p_request_id AND company_id = public.company_id()
      AND status IN ('open', 'partially_issued');
    IF NOT FOUND THEN RAISE EXCEPTION 'Only an open or partially issued request can be closed short'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_material_request(p_request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control') THEN
        RAISE EXCEPTION 'You are not allowed to cancel a request';
    END IF;
    UPDATE material_requests SET status = 'cancelled'
    WHERE id = p_request_id AND company_id = public.company_id() AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only an open request can be cancelled'; END IF;
END $$;

-- Legacy helper kept working: confirm now issues everything remaining
CREATE OR REPLACE FUNCTION public.confirm_material_request(p_request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_lines jsonb;
BEGIN
    SELECT jsonb_agg(jsonb_build_object('material_id', ri.material_id, 'qty', ri.qty))
    INTO v_lines
    FROM material_request_items ri WHERE ri.material_request_id = p_request_id;
    PERFORM public.record_actual_issue(p_request_id, v_lines);
    RETURN (SELECT movement_id FROM material_requests WHERE id = p_request_id);
END $$;

GRANT EXECUTE ON FUNCTION public.record_actual_issue(uuid, jsonb, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_material_request_short(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_material_request(uuid) TO authenticated;
