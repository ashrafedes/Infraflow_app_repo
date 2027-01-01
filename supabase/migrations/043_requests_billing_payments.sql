-- ============================================================================
-- Workflow Phases G/H/I — permit issue chain, WO-driven material requests,
-- billing on approved As-Built, and subcontractor payments.
--
--  1. ISSUE movements gain a supplier-direct form (no source warehouse):
--     supplier -> work order, recorded without touching warehouse stock.
--  2. permit_issues: New / Extension / Completion / Clearance chain.
--  3. material_requests + items, confirmed into an ISSUE movement.
--  4. invoices + items (one bill per WO, from approved As-Built quantities).
--  5. contractor_payments: instalments against a WO/PO.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Supplier-direct ISSUE: relax the movement validity constraint
-- ----------------------------------------------------------------------------
ALTER TABLE material_movements DROP CONSTRAINT chk_movement_type_validity;
ALTER TABLE material_movements ADD CONSTRAINT chk_movement_type_validity CHECK (
    CASE
        WHEN movement_type = 'RECEIPT' THEN
            supplier_id IS NOT NULL
            AND destination_warehouse_id IS NOT NULL
            AND source_warehouse_id IS NULL
            AND source_work_order_id IS NULL
            AND destination_work_order_id IS NULL
            AND contractor_id IS NULL
            AND adjustment_type IS NULL
            AND adjustment_reason IS NULL

        -- ISSUE: warehouse -> work order, OR supplier-direct -> work order
        WHEN movement_type = 'ISSUE' THEN
            destination_work_order_id IS NOT NULL
            AND source_work_order_id IS NULL
            AND destination_warehouse_id IS NULL
            AND contractor_id IS NULL
            AND adjustment_type IS NULL
            AND adjustment_reason IS NULL
            AND (
                (source_warehouse_id IS NOT NULL AND supplier_id IS NULL)
                OR (source_warehouse_id IS NULL AND supplier_id IS NOT NULL)
            )

        WHEN movement_type = 'USAGE' THEN
            source_work_order_id IS NOT NULL
            AND supplier_id IS NULL
            AND source_warehouse_id IS NULL
            AND destination_warehouse_id IS NULL
            AND destination_work_order_id IS NULL
            AND contractor_id IS NULL
            AND adjustment_type IS NULL
            AND adjustment_reason IS NULL

        WHEN movement_type = 'TRANSFER' THEN
            supplier_id IS NULL
            AND adjustment_type IS NULL
            AND adjustment_reason IS NULL
            AND (
                (source_warehouse_id IS NOT NULL AND destination_warehouse_id IS NOT NULL
                 AND source_work_order_id IS NULL AND destination_work_order_id IS NULL
                 AND contractor_id IS NULL)
                OR (source_work_order_id IS NOT NULL AND destination_work_order_id IS NOT NULL
                    AND source_warehouse_id IS NULL AND destination_warehouse_id IS NULL
                    AND contractor_id IS NULL)
                OR (source_work_order_id IS NOT NULL AND contractor_id IS NOT NULL
                    AND source_warehouse_id IS NULL AND destination_warehouse_id IS NULL
                    AND destination_work_order_id IS NULL)
            )

        WHEN movement_type = 'RETURN' THEN
            destination_warehouse_id IS NOT NULL
            AND supplier_id IS NULL
            AND source_warehouse_id IS NULL
            AND destination_work_order_id IS NULL
            AND adjustment_type IS NULL
            AND adjustment_reason IS NULL
            AND (
                (source_work_order_id IS NOT NULL AND contractor_id IS NULL)
                OR (source_work_order_id IS NULL AND contractor_id IS NOT NULL)
            )

        WHEN movement_type = 'ADJUSTMENT' THEN
            source_warehouse_id IS NOT NULL
            AND adjustment_type IS NOT NULL
            AND adjustment_reason IS NOT NULL
            AND supplier_id IS NULL
            AND source_work_order_id IS NULL
            AND destination_warehouse_id IS NULL
            AND destination_work_order_id IS NULL
            AND contractor_id IS NULL

        ELSE FALSE
    END
);

-- Supplier-direct issues have no warehouse stock to validate
CREATE OR REPLACE FUNCTION public.validate_movement_line()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_movement  material_movements%ROWTYPE;
    v_available NUMERIC;
BEGIN
    SELECT * INTO v_movement FROM material_movements WHERE id = NEW.movement_id;

    IF v_movement.movement_type = 'ISSUE' AND v_movement.source_warehouse_id IS NOT NULL THEN
        v_available := get_warehouse_balance(v_movement.company_id, v_movement.source_warehouse_id, NEW.material_id);
        IF v_available < NEW.quantity THEN
            RAISE EXCEPTION 'Issue quantity % exceeds available warehouse stock % for this material', NEW.quantity, v_available;
        END IF;
    END IF;

    IF v_movement.movement_type = 'USAGE' THEN
        v_available := get_wo_on_hand(v_movement.company_id, v_movement.source_work_order_id, NEW.material_id);
        IF v_available < NEW.quantity THEN
            RAISE EXCEPTION 'Usage quantity % exceeds available work order on-hand % for this material', NEW.quantity, v_available;
        END IF;
    END IF;

    IF v_movement.movement_type = 'TRANSFER' THEN
        IF v_movement.source_warehouse_id IS NOT NULL THEN
            v_available := get_warehouse_balance(v_movement.company_id, v_movement.source_warehouse_id, NEW.material_id);
        ELSIF v_movement.source_work_order_id IS NOT NULL THEN
            v_available := get_wo_on_hand(v_movement.company_id, v_movement.source_work_order_id, NEW.material_id);
        END IF;

        IF v_available < NEW.quantity THEN
            RAISE EXCEPTION 'Transfer quantity % exceeds available source balance %', NEW.quantity, v_available;
        END IF;
    END IF;

    IF v_movement.movement_type = 'RETURN' THEN
        IF v_movement.source_work_order_id IS NOT NULL THEN
            v_available := get_wo_on_hand(v_movement.company_id, v_movement.source_work_order_id, NEW.material_id);
        ELSIF v_movement.contractor_id IS NOT NULL THEN
            v_available := get_contractor_balance(v_movement.company_id, v_movement.contractor_id, NEW.material_id);
        END IF;

        IF v_available < NEW.quantity THEN
            RAISE EXCEPTION 'Return quantity % exceeds available source balance %', NEW.quantity, v_available;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Mirror the new ISSUE shape in the movement RPC
CREATE OR REPLACE FUNCTION public.create_movement_with_lines(p_header jsonb, p_lines jsonb)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_user_id            UUID;
    v_company_id         UUID;
    v_role               TEXT;
    v_movement_id        UUID;
    v_movement_type      TEXT;
    v_movement_date      DATE;
    v_supplier_id        UUID;
    v_source_warehouse_id    UUID;
    v_source_work_order_id   UUID;
    v_destination_warehouse_id UUID;
    v_destination_work_order_id UUID;
    v_contractor_id      UUID;
    v_adjustment_type    TEXT;
    v_adjustment_reason  TEXT;
    v_notes              TEXT;
    v_line               RECORD;
    v_line_material_id   UUID;
    v_line_quantity      NUMERIC;
    v_line_notes         TEXT;
    v_available          NUMERIC;
    v_line_count         INTEGER;
    v_idx                INTEGER;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT company_id, role INTO v_company_id, v_role
    FROM user_profiles
    WHERE id = v_user_id;

    IF NOT FOUND OR v_company_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated user has no company profile';
    END IF;

    IF v_role IS NULL THEN
        RAISE EXCEPTION 'Authenticated user has no role';
    END IF;

    v_movement_type   := p_header->>'movement_type';
    v_movement_date   := COALESCE((p_header->>'movement_date')::DATE, CURRENT_DATE);
    v_supplier_id     := NULLIF(p_header->>'supplier_id', '')::UUID;
    v_source_warehouse_id    := NULLIF(p_header->>'source_warehouse_id', '')::UUID;
    v_source_work_order_id   := NULLIF(p_header->>'source_work_order_id', '')::UUID;
    v_destination_warehouse_id   := NULLIF(p_header->>'destination_warehouse_id', '')::UUID;
    v_destination_work_order_id  := NULLIF(p_header->>'destination_work_order_id', '')::UUID;
    v_contractor_id   := NULLIF(p_header->>'contractor_id', '')::UUID;
    v_adjustment_type := NULLIF(p_header->>'adjustment_type', '');
    v_adjustment_reason := NULLIF(p_header->>'adjustment_reason', '');
    v_notes           := NULLIF(p_header->>'notes', '');

    IF v_movement_type NOT IN ('RECEIPT','ISSUE','USAGE','TRANSFER','RETURN','ADJUSTMENT') THEN
        RAISE EXCEPTION 'Invalid movement_type: %', v_movement_type;
    END IF;

    IF v_movement_type = 'RECEIPT' THEN
        IF NOT (v_supplier_id IS NOT NULL
                AND v_destination_warehouse_id IS NOT NULL
                AND v_source_warehouse_id IS NULL
                AND v_source_work_order_id IS NULL
                AND v_destination_work_order_id IS NULL
                AND v_contractor_id IS NULL
                AND v_adjustment_type IS NULL
                AND v_adjustment_reason IS NULL) THEN
            RAISE EXCEPTION 'RECEIPT requires supplier + destination warehouse only';
        END IF;
    ELSIF v_movement_type = 'ISSUE' THEN
        IF NOT (v_destination_work_order_id IS NOT NULL
                AND v_source_work_order_id IS NULL
                AND v_destination_warehouse_id IS NULL
                AND v_contractor_id IS NULL
                AND v_adjustment_type IS NULL
                AND v_adjustment_reason IS NULL
                AND (
                    (v_source_warehouse_id IS NOT NULL AND v_supplier_id IS NULL)
                    OR (v_source_warehouse_id IS NULL AND v_supplier_id IS NOT NULL)
                )) THEN
            RAISE EXCEPTION 'ISSUE requires a destination work order plus a source warehouse or a supplier';
        END IF;
    ELSIF v_movement_type = 'USAGE' THEN
        IF NOT (v_source_work_order_id IS NOT NULL
                AND v_supplier_id IS NULL
                AND v_source_warehouse_id IS NULL
                AND v_destination_warehouse_id IS NULL
                AND v_destination_work_order_id IS NULL
                AND v_contractor_id IS NULL
                AND v_adjustment_type IS NULL
                AND v_adjustment_reason IS NULL) THEN
            RAISE EXCEPTION 'USAGE requires source work order only';
        END IF;
    ELSIF v_movement_type = 'TRANSFER' THEN
        IF NOT (v_supplier_id IS NULL
                AND v_adjustment_type IS NULL
                AND v_adjustment_reason IS NULL
                AND (
                    (v_source_warehouse_id IS NOT NULL AND v_destination_warehouse_id IS NOT NULL
                     AND v_source_work_order_id IS NULL AND v_destination_work_order_id IS NULL
                     AND v_contractor_id IS NULL)
                    OR (v_source_work_order_id IS NOT NULL AND v_destination_work_order_id IS NOT NULL
                        AND v_source_warehouse_id IS NULL AND v_destination_warehouse_id IS NULL
                        AND v_contractor_id IS NULL)
                    OR (v_source_work_order_id IS NOT NULL AND v_contractor_id IS NOT NULL
                        AND v_source_warehouse_id IS NULL AND v_destination_warehouse_id IS NULL
                        AND v_destination_work_order_id IS NULL)
                )) THEN
            RAISE EXCEPTION 'TRANSFER requires a valid source->destination combination';
        END IF;
    ELSIF v_movement_type = 'RETURN' THEN
        IF NOT (v_destination_warehouse_id IS NOT NULL
                AND v_supplier_id IS NULL
                AND v_source_warehouse_id IS NULL
                AND v_destination_work_order_id IS NULL
                AND v_adjustment_type IS NULL
                AND v_adjustment_reason IS NULL
                AND (
                    (v_source_work_order_id IS NOT NULL AND v_contractor_id IS NULL)
                    OR (v_source_work_order_id IS NULL AND v_contractor_id IS NOT NULL)
                )) THEN
            RAISE EXCEPTION 'RETURN requires destination warehouse + (source work order OR contractor)';
        END IF;
    ELSIF v_movement_type = 'ADJUSTMENT' THEN
        IF NOT (v_source_warehouse_id IS NOT NULL
                AND v_adjustment_type IN ('increase','decrease')
                AND v_adjustment_reason IS NOT NULL
                AND v_supplier_id IS NULL
                AND v_source_work_order_id IS NULL
                AND v_destination_warehouse_id IS NULL
                AND v_destination_work_order_id IS NULL
                AND v_contractor_id IS NULL) THEN
            RAISE EXCEPTION 'ADJUSTMENT requires warehouse + adjustment_type + reason';
        END IF;
    END IF;

    IF v_supplier_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM suppliers WHERE id = v_supplier_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Supplier does not belong to your company';
    END IF;

    IF v_source_warehouse_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM warehouses WHERE id = v_source_warehouse_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Source warehouse does not belong to your company';
    END IF;

    IF v_destination_warehouse_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM warehouses WHERE id = v_destination_warehouse_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Destination warehouse does not belong to your company';
    END IF;

    IF v_source_work_order_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM work_orders WHERE id = v_source_work_order_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Source work order does not belong to your company';
    END IF;

    IF v_destination_work_order_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM work_orders WHERE id = v_destination_work_order_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Destination work order does not belong to your company';
    END IF;

    IF v_contractor_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contractors WHERE id = v_contractor_id AND company_id = v_company_id
    ) THEN
        RAISE EXCEPTION 'Contractor does not belong to your company';
    END IF;

    IF v_role <> 'company_admin' THEN
        IF v_source_warehouse_id IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM user_scope_assignments
                WHERE user_id = v_user_id
                  AND company_id = v_company_id
                  AND warehouse_id = v_source_warehouse_id
            ) THEN
                RAISE EXCEPTION 'You do not have scope access to the source warehouse';
            END IF;
        END IF;

        IF v_source_work_order_id IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM user_scope_assignments
                WHERE user_id = v_user_id
                  AND company_id = v_company_id
                  AND work_order_id = v_source_work_order_id
            ) THEN
                RAISE EXCEPTION 'You do not have scope access to the source work order';
            END IF;
        END IF;

        IF v_movement_type = 'RECEIPT' AND v_destination_warehouse_id IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM user_scope_assignments
                WHERE user_id = v_user_id
                  AND company_id = v_company_id
                  AND warehouse_id = v_destination_warehouse_id
            ) THEN
                RAISE EXCEPTION 'You do not have scope access to the destination warehouse';
            END IF;
        END IF;
    END IF;

    v_line_count := jsonb_array_length(p_lines);
    IF v_line_count IS NULL OR v_line_count = 0 THEN
        RAISE EXCEPTION 'At least one movement line is required';
    END IF;

    INSERT INTO material_movements (
        company_id, movement_number, movement_date, movement_type,
        supplier_id, source_warehouse_id, source_work_order_id,
        destination_warehouse_id, destination_work_order_id, contractor_id,
        responsible_user_id, adjustment_type, adjustment_reason, notes
    ) VALUES (
        v_company_id, generate_movement_number(v_company_id), v_movement_date, v_movement_type,
        v_supplier_id, v_source_warehouse_id, v_source_work_order_id,
        v_destination_warehouse_id, v_destination_work_order_id, v_contractor_id,
        v_user_id, v_adjustment_type, v_adjustment_reason, v_notes
    )
    RETURNING id INTO v_movement_id;

    FOR v_idx IN 0 .. v_line_count - 1 LOOP
        v_line_material_id := NULLIF(p_lines->v_idx->>'material_id', '')::UUID;
        v_line_quantity    := NULLIF(p_lines->v_idx->>'quantity', '')::NUMERIC;
        v_line_notes       := NULLIF(p_lines->v_idx->>'notes', '');

        IF v_line_material_id IS NULL THEN
            RAISE EXCEPTION 'Line % has no material_id', v_idx + 1;
        END IF;

        IF v_line_quantity IS NULL OR v_line_quantity <= 0 THEN
            RAISE EXCEPTION 'Line % has invalid quantity (must be > 0)', v_idx + 1;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM materials WHERE id = v_line_material_id AND company_id = v_company_id
        ) THEN
            RAISE EXCEPTION 'Line % material does not belong to your company', v_idx + 1;
        END IF;

        INSERT INTO material_movement_lines (movement_id, company_id, material_id, quantity, notes)
        VALUES (v_movement_id, v_company_id, v_line_material_id, v_line_quantity, v_line_notes);
    END LOOP;

    RETURN v_movement_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Permit issue chain
-- ----------------------------------------------------------------------------
-- permits lacks the (company_id, id) unique the composite FK needs
CREATE UNIQUE INDEX IF NOT EXISTS uq_permits_company_id ON permits(company_id, id);

CREATE TABLE permit_issues (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    permit_id     uuid NOT NULL,
    issue_type    text NOT NULL CHECK (issue_type IN ('new', 'extension', 'completion', 'clearance')),
    issue_number  text,
    issue_date    date,
    expiry_date   date,
    authority     text,
    notes         text,
    created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, permit_id) REFERENCES permits(company_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_permit_issues_permit ON permit_issues(permit_id, created_at);

CREATE TRIGGER trg_set_company_permit_issues
    BEFORE INSERT ON permit_issues
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

ALTER TABLE permit_issues ENABLE ROW LEVEL SECURITY;
CREATE POLICY permit_issues_select ON permit_issues FOR SELECT USING (company_id = public.company_id());
CREATE POLICY permit_issues_insert ON permit_issues FOR INSERT
    WITH CHECK (company_id = public.company_id() AND public.user_role() IN ('company_admin', 'project_manager'));
CREATE POLICY permit_issues_update ON permit_issues FOR UPDATE
    USING (company_id = public.company_id() AND public.user_role() IN ('company_admin', 'project_manager'))
    WITH CHECK (company_id = public.company_id() AND public.user_role() IN ('company_admin', 'project_manager'));
CREATE POLICY permit_issues_delete ON permit_issues FOR DELETE
    USING (company_id = public.company_id() AND public.user_role() IN ('company_admin', 'project_manager'));

-- ----------------------------------------------------------------------------
-- 3. Material requests (WO-driven) + warehouse letter
-- ----------------------------------------------------------------------------
CREATE TABLE material_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    work_order_id   uuid NOT NULL,
    request_number  text NOT NULL,
    source_type     text NOT NULL CHECK (source_type IN ('warehouse', 'supplier_direct')),
    warehouse_id    uuid REFERENCES warehouses(id),
    supplier_id     uuid REFERENCES suppliers(id),
    status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'cancelled')),
    movement_id     uuid REFERENCES material_movements(id),
    created_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    collected_at    timestamptz,
    collected_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE CASCADE,
    CHECK (
        (source_type = 'warehouse' AND warehouse_id IS NOT NULL AND supplier_id IS NULL)
        OR (source_type = 'supplier_direct' AND supplier_id IS NOT NULL AND warehouse_id IS NULL)
    )
);
CREATE INDEX idx_material_requests_wo ON material_requests(work_order_id, created_at);

CREATE TABLE material_request_items (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    material_request_id  uuid NOT NULL REFERENCES material_requests(id) ON DELETE CASCADE,
    material_id          uuid NOT NULL,
    qty                  numeric NOT NULL CHECK (qty > 0),
    UNIQUE (material_request_id, material_id),
    FOREIGN KEY (company_id, material_id) REFERENCES materials(company_id, id)
);

CREATE TRIGGER trg_set_company_material_requests
    BEFORE INSERT ON material_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();
CREATE TRIGGER trg_set_company_material_request_items
    BEFORE INSERT ON material_request_items
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

ALTER TABLE material_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_request_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY material_requests_select ON material_requests FOR SELECT USING (company_id = public.company_id());
CREATE POLICY material_request_items_select ON material_request_items FOR SELECT USING (company_id = public.company_id());
REVOKE INSERT, UPDATE, DELETE ON material_requests, material_request_items FROM authenticated, anon;

-- p_items: [{ "material_id": uuid, "qty": number }]
CREATE FUNCTION public.create_material_request(
    p_work_order_id uuid,
    p_source_type   text,
    p_warehouse_id  uuid DEFAULT NULL,
    p_supplier_id   uuid DEFAULT NULL,
    p_items         jsonb DEFAULT '[]'::jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_wo work_orders;
    v_id uuid;
    v_seq int;
BEGIN
    v_wo := public.lock_managed_work_order(p_work_order_id);
    IF v_wo.contractor_id IS NULL THEN
        RAISE EXCEPTION 'Assign the work order to a contractor before requesting materials';
    END IF;
    IF p_source_type = 'warehouse' AND (p_warehouse_id IS NULL OR p_supplier_id IS NOT NULL) THEN
        RAISE EXCEPTION 'A warehouse source is required';
    END IF;
    IF p_source_type = 'supplier_direct' AND (p_supplier_id IS NULL OR p_warehouse_id IS NOT NULL) THEN
        RAISE EXCEPTION 'A supplier is required for a supplier-direct request';
    END IF;
    IF p_source_type NOT IN ('warehouse', 'supplier_direct') THEN
        RAISE EXCEPTION 'Unknown source type';
    END IF;
    IF p_warehouse_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM warehouses WHERE id = p_warehouse_id AND company_id = v_wo.company_id
    ) THEN RAISE EXCEPTION 'Warehouse does not belong to your company'; END IF;
    IF p_supplier_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM suppliers WHERE id = p_supplier_id AND company_id = v_wo.company_id
    ) THEN RAISE EXCEPTION 'Supplier does not belong to your company'; END IF;
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one item is required';
    END IF;

    -- Requested quantity may not exceed the WO material BOQ remaining
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) i
        LEFT JOIN work_order_boq b
          ON b.work_order_id = v_wo.id AND b.material_id = (i->>'material_id')::uuid
        WHERE b.id IS NULL
           OR (i->>'qty')::numeric <= 0
           OR (i->>'qty')::numeric > b.planned_quantity - coalesce((
                SELECT sum(ri.qty) FROM material_request_items ri
                JOIN material_requests r ON r.id = ri.material_request_id
                WHERE r.work_order_id = v_wo.id AND r.status <> 'cancelled'
                  AND ri.material_id = b.material_id), 0)
    ) THEN
        RAISE EXCEPTION 'A requested quantity is missing, not on the work order BOQ, or exceeds the remaining BOQ quantity';
    END IF;

    SELECT count(*) + 1 INTO v_seq FROM material_requests WHERE work_order_id = v_wo.id;
    INSERT INTO material_requests (company_id, work_order_id, request_number, source_type, warehouse_id, supplier_id, created_by)
    VALUES (v_wo.company_id, v_wo.id,
            'MR-' || v_wo.work_order_number || '-' || v_seq,
            p_source_type, p_warehouse_id, p_supplier_id, auth.uid())
    RETURNING id INTO v_id;

    INSERT INTO material_request_items (company_id, material_request_id, material_id, qty)
    SELECT v_wo.company_id, v_id, (i->>'material_id')::uuid, (i->>'qty')::numeric
    FROM jsonb_array_elements(p_items) i;
    RETURN v_id;
END $$;

-- Confirms the contractor collected the materials: creates the ISSUE movement.
-- Warehouse source draws stock down; supplier-direct records the issue without
-- touching warehouse stock (validate_movement_line skips it).
CREATE FUNCTION public.confirm_material_request(p_request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_req material_requests;
    v_wo  work_orders;
    v_movement_id uuid;
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control', 'warehouse_man') THEN
        RAISE EXCEPTION 'You are not allowed to confirm collection';
    END IF;
    SELECT * INTO v_req FROM material_requests
    WHERE id = p_request_id AND company_id = public.company_id() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Material request not found'; END IF;
    IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Only a pending request can be confirmed'; END IF;

    SELECT * INTO v_wo FROM work_orders WHERE id = v_req.work_order_id;

    INSERT INTO material_movements (
        company_id, movement_number, movement_date, movement_type,
        supplier_id, source_warehouse_id, destination_work_order_id,
        responsible_user_id, notes
    ) VALUES (
        v_req.company_id, generate_movement_number(v_req.company_id), CURRENT_DATE, 'ISSUE',
        v_req.supplier_id, v_req.warehouse_id, v_req.work_order_id,
        auth.uid(), 'Material request ' || v_req.request_number
    ) RETURNING id INTO v_movement_id;

    INSERT INTO material_movement_lines (movement_id, material_id, quantity)
    SELECT v_movement_id, material_id, qty FROM material_request_items
    WHERE material_request_id = v_req.id;

    UPDATE material_requests
    SET status = 'collected', collected_at = now(), collected_by = auth.uid(), movement_id = v_movement_id
    WHERE id = v_req.id;
    RETURN v_movement_id;
END $$;

CREATE FUNCTION public.cancel_material_request(p_request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control') THEN
        RAISE EXCEPTION 'You are not allowed to cancel a request';
    END IF;
    UPDATE material_requests SET status = 'cancelled'
    WHERE id = p_request_id AND company_id = public.company_id() AND status = 'pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a pending request can be cancelled'; END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Billing: one bill per WO on approved As-Built quantities x client prices
-- ----------------------------------------------------------------------------
CREATE TABLE invoices (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    work_order_id   uuid NOT NULL UNIQUE,
    invoice_number  text NOT NULL,
    total           numeric NOT NULL DEFAULT 0,
    status          text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'billed')),
    issued_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    issued_at       timestamptz NOT NULL DEFAULT now(),
    billed_at       timestamptz,
    UNIQUE (company_id, invoice_number),
    FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE invoice_items (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id  uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    activity_id uuid NOT NULL REFERENCES activities(id),
    qty         numeric NOT NULL CHECK (qty >= 0),
    unit_price  numeric NOT NULL DEFAULT 0
);

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoices_select ON invoices FOR SELECT USING (company_id = public.company_id());
CREATE POLICY invoice_items_select ON invoice_items FOR SELECT
    USING (EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_items.invoice_id AND i.company_id = public.company_id()));
REVOKE INSERT, UPDATE, DELETE ON invoices, invoice_items FROM authenticated, anon;

-- Issues the bill and moves the WO to under_billing in one step.
CREATE FUNCTION public.issue_bill(p_work_order_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_wo work_orders;
    v_invoice_id uuid;
BEGIN
    v_wo := public.lock_managed_work_order(p_work_order_id);
    IF NOT EXISTS (SELECT 1 FROM as_builts WHERE work_order_id = v_wo.id AND status = 'approved') THEN
        RAISE EXCEPTION 'Billing is blocked until the As-Built is approved by the client';
    END IF;
    IF v_wo.status <> 'handover' THEN
        IF EXISTS (SELECT 1 FROM invoices WHERE work_order_id = v_wo.id) THEN
            RAISE EXCEPTION 'This work order already has a bill';
        END IF;
        RAISE EXCEPTION 'The work order must be at handover before billing';
    END IF;

    INSERT INTO invoices (company_id, work_order_id, invoice_number, total, issued_by)
    SELECT v_wo.company_id, v_wo.id, 'INV-' || v_wo.work_order_number,
           coalesce(sum(ai.qty * a.unit_price), 0), auth.uid()
    FROM as_built_items ai
    JOIN activities a ON a.id = ai.activity_id
    WHERE ai.work_order_id = v_wo.id
    RETURNING id INTO v_invoice_id;

    INSERT INTO invoice_items (invoice_id, activity_id, qty, unit_price)
    SELECT v_invoice_id, ai.activity_id, ai.qty, a.unit_price
    FROM as_built_items ai
    JOIN activities a ON a.id = ai.activity_id
    WHERE ai.work_order_id = v_wo.id;

    PERFORM set_config('app.billing', 'on', true);
    PERFORM set_config('app.status_reason', 'Bill issued', true);
    UPDATE work_orders SET status = 'under_billing' WHERE id = v_wo.id;
    PERFORM set_config('app.billing', '', true);
    PERFORM set_config('app.status_reason', '', true);
    RETURN v_invoice_id;
END $$;

CREATE FUNCTION public.mark_billed(p_invoice_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_inv invoices;
BEGIN
    IF coalesce(public.user_role(), '') NOT IN ('company_admin', 'project_manager', 'project_control') THEN
        RAISE EXCEPTION 'You are not allowed to mark a bill';
    END IF;
    SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_id AND company_id = public.company_id() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
    IF v_inv.status = 'billed' THEN RETURN; END IF;

    PERFORM set_config('app.billing', 'on', true);
    PERFORM set_config('app.status_reason', 'Bill marked as billed', true);
    UPDATE work_orders SET status = 'billed' WHERE id = v_inv.work_order_id AND status = 'under_billing';
    PERFORM set_config('app.billing', '', true);
    PERFORM set_config('app.status_reason', '', true);
    UPDATE invoices SET status = 'billed', billed_at = now() WHERE id = v_inv.id;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Subcontractor payments (instalments against the WO/PO)
-- ----------------------------------------------------------------------------
CREATE TABLE contractor_payments (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    work_order_id uuid NOT NULL,
    contractor_id uuid NOT NULL,
    amount        numeric NOT NULL CHECK (amount > 0),
    paid_at       date NOT NULL,
    reference     text,
    note          text,
    created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, contractor_id) REFERENCES contractors(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_contractor_payments ON contractor_payments(company_id, contractor_id);

CREATE TRIGGER trg_set_company_contractor_payments
    BEFORE INSERT ON contractor_payments
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

ALTER TABLE contractor_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY contractor_payments_select ON contractor_payments FOR SELECT USING (company_id = public.company_id());
CREATE POLICY contractor_payments_insert ON contractor_payments FOR INSERT
    WITH CHECK (company_id = public.company_id() AND public.user_role() IN ('company_admin', 'project_manager'));
CREATE POLICY contractor_payments_delete ON contractor_payments FOR DELETE
    USING (company_id = public.company_id() AND public.user_role() = 'company_admin');

-- ----------------------------------------------------------------------------
-- 6. Attachments on permit issues and material requests
-- ----------------------------------------------------------------------------
ALTER TABLE attachments DROP CONSTRAINT attachments_entity_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_entity_type_check
    CHECK (entity_type IN ('work_order', 'movement', 'permit', 'contract', 'permit_issue', 'material_request', 'invoice'));

CREATE OR REPLACE FUNCTION public.set_attachment_company_id()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_company_id UUID;
BEGIN
    IF NEW.entity_type = 'work_order' THEN
        SELECT company_id INTO v_company_id FROM work_orders WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'movement' THEN
        SELECT company_id INTO v_company_id FROM material_movements WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'permit' THEN
        SELECT company_id INTO v_company_id FROM permits WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'contract' THEN
        SELECT company_id INTO v_company_id FROM contracts WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'permit_issue' THEN
        SELECT company_id INTO v_company_id FROM permit_issues WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'material_request' THEN
        SELECT company_id INTO v_company_id FROM material_requests WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'invoice' THEN
        SELECT company_id INTO v_company_id FROM invoices WHERE id = NEW.entity_id;
    END IF;

    IF v_company_id IS NULL THEN
        RAISE EXCEPTION 'Cannot find entity % with id %', NEW.entity_type, NEW.entity_id;
    END IF;

    NEW.company_id := v_company_id;
    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- Grants
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_material_request(uuid, text, uuid, uuid, jsonb),
  public.confirm_material_request(uuid), public.cancel_material_request(uuid),
  public.issue_bill(uuid), public.mark_billed(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_material_request(uuid, text, uuid, uuid, jsonb),
  public.confirm_material_request(uuid), public.cancel_material_request(uuid),
  public.issue_bill(uuid), public.mark_billed(uuid)
TO authenticated;
