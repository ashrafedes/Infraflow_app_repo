-- ============================================================================
-- 044 — Assignment stage separation + PO-level percentage + stock view
-- 1. The payment MODEL stays on the contract; the percentage VALUE lives on
--    each assignment/PO (work_orders.po_percentage).
-- 2. assign_work_order() RPC: the distinct assignment action — sets contractor,
--    contract, PO number/date/percentage and writes the status-history entry.
-- 3. work_order_status_history gets an "Issued by Design" row automatically on
--    WO creation (trigger) so the two stages are distinct in the history.
-- 4. Unassigned WOs (no contract) cannot receive material requests or permits.
-- 5. v_warehouse_stock: current balance per warehouse per material.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. PO-level percentage + who performed the assignment
-- ---------------------------------------------------------------------------
ALTER TABLE work_orders
    ADD COLUMN IF NOT EXISTS po_percentage NUMERIC,
    ADD COLUMN IF NOT EXISTS assigned_by  UUID;

ALTER TABLE work_orders
    DROP CONSTRAINT IF EXISTS chk_wo_po_percentage;
ALTER TABLE work_orders
    ADD CONSTRAINT chk_wo_po_percentage
    CHECK (po_percentage IS NULL OR (po_percentage > 0 AND po_percentage <= 100));

-- Existing assignments under percentage-model contracts keep their agreed
-- percentage (copied onto the PO; the contract-level value is then ignored).
UPDATE work_orders wo
SET po_percentage = c.percentage
FROM contracts c
WHERE wo.contract_id = c.id
  AND c.payment_model = 'percentage'
  AND c.percentage IS NOT NULL
  AND wo.po_percentage IS NULL;

-- ---------------------------------------------------------------------------
-- 2. "Issued by Design" history row on every new work order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_wo_creation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO work_order_status_history (company_id, work_order_id, from_status, to_status, reason, changed_by)
    VALUES (NEW.company_id, NEW.id, NULL, NEW.status, 'issued_by_design', auth.uid());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wo_created ON work_orders;
CREATE TRIGGER trg_wo_created
    AFTER INSERT ON work_orders
    FOR EACH ROW EXECUTE FUNCTION public.record_wo_creation();

-- ---------------------------------------------------------------------------
-- 3. assign_work_order: the separate assignment action (not the design role)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_work_order(
    p_work_order_id  UUID,
    p_contract_id    UUID,
    p_po_percentage  NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_company_id UUID;
    v_role       TEXT;
    v_wo         work_orders%ROWTYPE;
    v_contract   contracts%ROWTYPE;
    v_contractor TEXT;
BEGIN
    SELECT company_id, role INTO v_company_id, v_role
    FROM user_profiles WHERE id = auth.uid();
    IF v_company_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated user has no company profile';
    END IF;
    -- The assignment department action — inspectors / warehouse staff cannot assign
    IF v_role NOT IN ('company_admin', 'project_manager') THEN
        RAISE EXCEPTION 'Not allowed to assign work orders';
    END IF;

    SELECT * INTO v_wo FROM work_orders
    WHERE id = p_work_order_id AND company_id = v_company_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Work order not found';
    END IF;

    SELECT * INTO v_contract FROM contracts
    WHERE id = p_contract_id AND company_id = v_company_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contract not found';
    END IF;

    -- Percentage-model contract → the PO must carry its own percentage
    IF v_contract.payment_model = 'percentage'
       AND (p_po_percentage IS NULL OR p_po_percentage <= 0 OR p_po_percentage > 100) THEN
        RAISE EXCEPTION 'PO percentage is required for percentage contracts (0-100)';
    END IF;

    SELECT name INTO v_contractor FROM contractors WHERE id = v_contract.contractor_id;

    UPDATE work_orders SET
        contractor_id     = v_contract.contractor_id,
        contract_id       = v_contract.id,
        assignment_number = COALESCE(assignment_number, 'PO-' || work_order_number),
        assigned_at       = now(),
        assigned_by       = auth.uid(),
        po_percentage     = CASE WHEN v_contract.payment_model = 'percentage' THEN p_po_percentage ELSE NULL END
    WHERE id = p_work_order_id;

    INSERT INTO work_order_status_history (company_id, work_order_id, from_status, to_status, reason, changed_by)
    VALUES (v_company_id, p_work_order_id, NULL, v_wo.status,
            'assigned_to::' || COALESCE(v_contractor, '') || '::' || v_contract.contract_number,
            auth.uid());
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_work_order(UUID, UUID, NUMERIC) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Downstream records need an assigned WO (material requests + WO permits)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_wo_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_contract UUID;
BEGIN
    IF NEW.work_order_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT contract_id INTO v_contract FROM work_orders WHERE id = NEW.work_order_id;
    IF v_contract IS NULL THEN
        RAISE EXCEPTION 'WO_NOT_ASSIGNED: work order is not assigned to a contractor yet / أمر العمل غير معمّد بعد';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mr_requires_assignment ON material_requests;
CREATE TRIGGER trg_mr_requires_assignment
    BEFORE INSERT OR UPDATE OF work_order_id ON material_requests
    FOR EACH ROW EXECUTE FUNCTION public.assert_wo_assigned();

DROP TRIGGER IF EXISTS trg_permit_requires_assignment ON permits;
CREATE TRIGGER trg_permit_requires_assignment
    BEFORE INSERT OR UPDATE OF work_order_id ON permits
    FOR EACH ROW EXECUTE FUNCTION public.assert_wo_assigned();

-- ---------------------------------------------------------------------------
-- 5. Warehouse stock balances (same math as get_warehouse_balance)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_warehouse_stock AS
SELECT x.company_id, x.warehouse_id, x.material_id, SUM(x.qty) AS balance
FROM (
    SELECT m.company_id, m.destination_warehouse_id AS warehouse_id, ml.material_id, ml.quantity AS qty
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.destination_warehouse_id IS NOT NULL
      AND (m.movement_type IN ('RECEIPT', 'TRANSFER', 'RETURN')
           OR (m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'increase'))
    UNION ALL
    SELECT m.company_id, m.source_warehouse_id, ml.material_id, -ml.quantity
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.source_warehouse_id IS NOT NULL
      AND (m.movement_type IN ('ISSUE', 'TRANSFER')
           OR (m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'decrease'))
) x
WHERE x.company_id = company_id()
GROUP BY x.company_id, x.warehouse_id, x.material_id;

GRANT SELECT ON v_warehouse_stock TO authenticated;
