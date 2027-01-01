-- ============================================================================
-- INFRAFLOW — Movement Reversal + misc fixes
-- Migration 035
--
-- 1. material_movements.is_reversal + reversed_movement_id
--    A reversal row carries the SAME type and same source/destination fields as
--    the original, flagged is_reversal = true. All balance computations multiply
--    its line quantities by -1, netting the original out.
-- 2. Fix: get_warehouse_balance() never counted ADJUSTMENT increases (the
--    'increase' branch was placed under destination_warehouse_id, which is
--    always NULL for adjustments).
-- 3. Balance validation for reversal rows (the side that gained stock in the
--    original must still hold enough to give it back).
-- 4. Views updated to net reversal quantities into their type columns.
-- 5. Enable RLS on internal _migrations table.
-- 6. Enable 'exports' feature on the Basic plan.
-- ============================================================================

ALTER TABLE material_movements
    ADD COLUMN IF NOT EXISTS is_reversal BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS reversed_movement_id UUID REFERENCES material_movements(id) ON DELETE RESTRICT;

-- One reversal per movement
CREATE UNIQUE INDEX IF NOT EXISTS uq_movements_reversal_of
    ON material_movements(reversed_movement_id)
    WHERE reversed_movement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_movements_reversal
    ON material_movements(company_id, is_reversal)
    WHERE is_reversal;

-- ============================================================================
-- get_warehouse_balance — fix adjustment-increase bug + reversal sign
-- ============================================================================
CREATE OR REPLACE FUNCTION get_warehouse_balance(
    p_company_id UUID,
    p_warehouse_id UUID,
    p_material_id UUID
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_balance NUMERIC := 0;
BEGIN
    SELECT COALESCE(SUM(
        CASE
            -- Incoming to this warehouse
            WHEN m.destination_warehouse_id = p_warehouse_id THEN
                CASE m.movement_type
                    WHEN 'RECEIPT'   THEN ml.quantity
                    WHEN 'TRANSFER'  THEN ml.quantity
                    WHEN 'RETURN'    THEN ml.quantity
                    ELSE 0
                END
            -- Outgoing from this warehouse (adjustments live on the source side)
            WHEN m.source_warehouse_id = p_warehouse_id THEN
                CASE
                    WHEN m.movement_type = 'ISSUE'     THEN -ml.quantity
                    WHEN m.movement_type = 'TRANSFER'  THEN -ml.quantity
                    WHEN m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'increase' THEN ml.quantity
                    WHEN m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'decrease' THEN -ml.quantity
                    ELSE 0
                END
            ELSE 0
        END
        * CASE WHEN m.is_reversal THEN -1 ELSE 1 END
    ), 0)
    INTO v_balance
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.company_id = p_company_id
      AND (m.destination_warehouse_id = p_warehouse_id OR m.source_warehouse_id = p_warehouse_id)
      AND ml.material_id = p_material_id;

    RETURN v_balance;
END;
$$;

-- ============================================================================
-- get_wo_on_hand — reversal sign
-- ============================================================================
CREATE OR REPLACE FUNCTION get_wo_on_hand(
    p_company_id UUID,
    p_work_order_id UUID,
    p_material_id UUID
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_balance NUMERIC := 0;
BEGIN
    SELECT COALESCE(SUM(
        CASE
            -- Incoming to this WO
            WHEN m.destination_work_order_id = p_work_order_id THEN
                CASE m.movement_type
                    WHEN 'ISSUE'    THEN ml.quantity
                    WHEN 'TRANSFER' THEN ml.quantity
                    ELSE 0
                END
            -- Outgoing from this WO
            WHEN m.source_work_order_id = p_work_order_id THEN
                CASE m.movement_type
                    WHEN 'USAGE'    THEN -ml.quantity
                    WHEN 'TRANSFER' THEN -ml.quantity
                    WHEN 'RETURN'   THEN -ml.quantity
                    ELSE 0
                END
            ELSE 0
        END
        * CASE WHEN m.is_reversal THEN -1 ELSE 1 END
    ), 0)
    INTO v_balance
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.company_id = p_company_id
      AND (m.destination_work_order_id = p_work_order_id OR m.source_work_order_id = p_work_order_id)
      AND ml.material_id = p_material_id;

    RETURN v_balance;
END;
$$;

-- ============================================================================
-- get_contractor_balance — reversal sign
-- ============================================================================
CREATE OR REPLACE FUNCTION get_contractor_balance(
    p_company_id UUID,
    p_contractor_id UUID,
    p_material_id UUID
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_balance NUMERIC := 0;
BEGIN
    SELECT COALESCE(SUM(
        CASE m.movement_type
            WHEN 'TRANSFER' THEN ml.quantity
            WHEN 'RETURN'   THEN -ml.quantity
            ELSE 0
        END
        * CASE WHEN m.is_reversal THEN -1 ELSE 1 END
    ), 0)
    INTO v_balance
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.company_id = p_company_id
      AND m.contractor_id = p_contractor_id
      AND ml.material_id = p_material_id;

    RETURN v_balance;
END;
$$;

-- ============================================================================
-- validate_movement_line — reversal rows check the side that LOSES stock
-- ============================================================================
CREATE OR REPLACE FUNCTION validate_movement_line()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_movement  material_movements%ROWTYPE;
    v_orig_type TEXT;
    v_available NUMERIC;
BEGIN
    SELECT * INTO v_movement FROM material_movements WHERE id = NEW.movement_id;

    -- ------------------------------------------------------------------
    -- REVERSAL: the entity that gained stock in the original must still
    -- hold enough to give it back.
    -- ------------------------------------------------------------------
    IF v_movement.is_reversal THEN
        IF v_movement.destination_warehouse_id IS NOT NULL THEN
            v_available := get_warehouse_balance(v_movement.company_id, v_movement.destination_warehouse_id, NEW.material_id);
        ELSIF v_movement.destination_work_order_id IS NOT NULL THEN
            v_available := get_wo_on_hand(v_movement.company_id, v_movement.destination_work_order_id, NEW.material_id);
        ELSIF v_movement.contractor_id IS NOT NULL THEN
            -- contractor holds stock only when the original was a TRANSFER out to them
            SELECT movement_type INTO v_orig_type
              FROM material_movements WHERE id = v_movement.reversed_movement_id;
            IF v_orig_type = 'TRANSFER' THEN
                v_available := get_contractor_balance(v_movement.company_id, v_movement.contractor_id, NEW.material_id);
            ELSE
                v_available := NEW.quantity; -- contractor gains back — no check needed
            END IF;
        ELSIF v_movement.movement_type = 'ADJUSTMENT' AND v_movement.adjustment_type = 'increase' THEN
            -- reversing an increase removes stock from the warehouse
            v_available := get_warehouse_balance(v_movement.company_id, v_movement.source_warehouse_id, NEW.material_id);
        ELSE
            v_available := NEW.quantity; -- reversal only restores stock — always safe
        END IF;

        IF v_available < NEW.quantity THEN
            RAISE EXCEPTION 'Reversal quantity % exceeds available balance % — the stock may have already moved on', NEW.quantity, v_available;
        END IF;
        RETURN NEW;
    END IF;

    -- ------------------------------------------------------------------
    -- Normal validations (unchanged)
    -- ------------------------------------------------------------------
    IF v_movement.movement_type = 'ISSUE' THEN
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

-- ============================================================================
-- VIEWS — net reversal quantities into the corresponding type columns
-- ============================================================================
CREATE OR REPLACE VIEW v_warehouse_balance AS
WITH wh_in AS (
    SELECT
        m.company_id,
        m.destination_warehouse_id AS warehouse_id,
        ml.material_id,
        SUM(CASE WHEN m.movement_type = 'RECEIPT'  THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS received,
        SUM(CASE WHEN m.movement_type = 'TRANSFER' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS transfer_in,
        SUM(CASE WHEN m.movement_type = 'RETURN'   THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS returned_in
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.destination_warehouse_id IS NOT NULL
    GROUP BY m.company_id, m.destination_warehouse_id, ml.material_id
),
wh_out AS (
    SELECT
        m.company_id,
        m.source_warehouse_id AS warehouse_id,
        ml.material_id,
        SUM(CASE WHEN m.movement_type = 'ISSUE'     THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS issued,
        SUM(CASE WHEN m.movement_type = 'TRANSFER'  THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS transfer_out
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.source_warehouse_id IS NOT NULL
      AND m.movement_type IN ('ISSUE', 'TRANSFER')
    GROUP BY m.company_id, m.source_warehouse_id, ml.material_id
),
wh_adj AS (
    SELECT
        m.company_id,
        m.source_warehouse_id AS warehouse_id,
        ml.material_id,
        SUM(CASE WHEN m.adjustment_type = 'increase' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS adjustment_positive,
        SUM(CASE WHEN m.adjustment_type = 'decrease' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS adjustment_negative
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.movement_type = 'ADJUSTMENT' AND m.source_warehouse_id IS NOT NULL
    GROUP BY m.company_id, m.source_warehouse_id, ml.material_id
)
SELECT
    COALESCE(i.company_id, o.company_id, a.company_id) AS company_id,
    COALESCE(i.warehouse_id, o.warehouse_id, a.warehouse_id) AS warehouse_id,
    COALESCE(i.material_id, o.material_id, a.material_id) AS material_id,
    COALESCE(i.received, 0)        AS received,
    COALESCE(i.transfer_in, 0)     AS transfer_in,
    COALESCE(i.returned_in, 0)     AS returned_in,
    COALESCE(a.adjustment_positive, 0)  AS adjustment_positive,
    COALESCE(o.issued, 0)          AS issued,
    COALESCE(o.transfer_out, 0)    AS transfer_out,
    COALESCE(a.adjustment_negative, 0)  AS adjustment_negative,
    COALESCE(i.received, 0) + COALESCE(i.transfer_in, 0) + COALESCE(i.returned_in, 0) + COALESCE(a.adjustment_positive, 0)
    - COALESCE(o.issued, 0) - COALESCE(o.transfer_out, 0) - COALESCE(a.adjustment_negative, 0) AS current_balance,
    wh.code AS warehouse_code,
    wh.name AS warehouse_name,
    mat.item_number,
    mat.short_description,
    mat.uom,
    mc.name AS category_name
FROM wh_in i
FULL OUTER JOIN wh_out o
    ON i.company_id = o.company_id AND i.warehouse_id = o.warehouse_id AND i.material_id = o.material_id
FULL OUTER JOIN wh_adj a
    ON COALESCE(i.company_id, o.company_id) = a.company_id
    AND COALESCE(i.warehouse_id, o.warehouse_id) = a.warehouse_id
    AND COALESCE(i.material_id, o.material_id) = a.material_id
JOIN warehouses wh ON wh.id = COALESCE(i.warehouse_id, o.warehouse_id, a.warehouse_id)
    AND wh.company_id = COALESCE(i.company_id, o.company_id, a.company_id)
JOIN materials mat ON mat.id = COALESCE(i.material_id, o.material_id, a.material_id)
    AND mat.company_id = COALESCE(i.company_id, o.company_id, a.company_id)
LEFT JOIN material_categories mc ON mc.id = mat.category_id AND mc.company_id = mat.company_id
WHERE COALESCE(i.company_id, o.company_id, a.company_id) = company_id();

CREATE OR REPLACE VIEW v_work_order_balance AS
WITH wo_in AS (
    SELECT
        m.company_id,
        m.destination_work_order_id AS work_order_id,
        ml.material_id,
        SUM(CASE WHEN m.movement_type = 'ISSUE'    THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS issued,
        SUM(CASE WHEN m.movement_type = 'TRANSFER' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS transfer_in
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.destination_work_order_id IS NOT NULL
    GROUP BY m.company_id, m.destination_work_order_id, ml.material_id
),
wo_out AS (
    SELECT
        m.company_id,
        m.source_work_order_id AS work_order_id,
        ml.material_id,
        SUM(CASE WHEN m.movement_type = 'USAGE'    THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS used,
        SUM(CASE WHEN m.movement_type = 'TRANSFER' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS transfer_out,
        SUM(CASE WHEN m.movement_type = 'RETURN'   THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS returned_out
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.source_work_order_id IS NOT NULL
      AND m.movement_type IN ('USAGE', 'TRANSFER', 'RETURN')
    GROUP BY m.company_id, m.source_work_order_id, ml.material_id
)
SELECT
    COALESCE(i.company_id, o.company_id) AS company_id,
    COALESCE(i.work_order_id, o.work_order_id) AS work_order_id,
    COALESCE(i.material_id, o.material_id) AS material_id,
    COALESCE(i.issued, 0)          AS issued,
    COALESCE(i.transfer_in, 0)     AS transfer_in,
    COALESCE(o.used, 0)            AS used,
    COALESCE(o.transfer_out, 0)    AS transfer_out,
    COALESCE(o.returned_out, 0)    AS returned_out,
    COALESCE(i.issued, 0) + COALESCE(i.transfer_in, 0)
    - COALESCE(o.used, 0) - COALESCE(o.transfer_out, 0) - COALESCE(o.returned_out, 0) AS on_hand,
    COALESCE(o.used, 0) AS consumed,
    mat.item_number,
    mat.short_description,
    mat.uom
FROM wo_in i
FULL OUTER JOIN wo_out o
    ON i.company_id = o.company_id AND i.work_order_id = o.work_order_id AND i.material_id = o.material_id
JOIN materials mat ON mat.id = COALESCE(i.material_id, o.material_id)
    AND mat.company_id = COALESCE(i.company_id, o.company_id)
WHERE COALESCE(i.company_id, o.company_id) = company_id();

CREATE OR REPLACE VIEW v_contractor_balance AS
SELECT
    m.company_id,
    m.contractor_id,
    ml.material_id,
    SUM(CASE WHEN m.movement_type = 'TRANSFER' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS transferred_in,
    SUM(CASE WHEN m.movement_type = 'RETURN'   THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS returned_out,
    SUM(CASE WHEN m.movement_type = 'TRANSFER' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END)
    - SUM(CASE WHEN m.movement_type = 'RETURN' THEN ml.quantity * CASE WHEN m.is_reversal THEN -1 ELSE 1 END ELSE 0 END) AS current_balance,
    con.name AS contractor_name,
    mat.item_number,
    mat.short_description,
    mat.uom
FROM material_movements m
JOIN material_movement_lines ml ON ml.movement_id = m.id
JOIN contractors con ON con.id = m.contractor_id AND con.company_id = m.company_id
JOIN materials mat ON mat.id = ml.material_id AND mat.company_id = m.company_id
WHERE m.contractor_id IS NOT NULL AND m.company_id = company_id()
GROUP BY m.company_id, m.contractor_id, ml.material_id, con.name, mat.item_number, mat.short_description, mat.uom;

CREATE OR REPLACE VIEW v_movement_details AS
SELECT
    m.company_id,
    m.id AS movement_id,
    m.movement_number,
    m.movement_date,
    m.movement_type,
    m.adjustment_type,
    m.adjustment_reason,
    m.notes,
    m.created_at,
    src_wh.code  AS source_warehouse_code,
    src_wh.name  AS source_warehouse_name,
    src_wo.work_order_number AS source_work_order_number,
    src_wo.site_code AS source_site_code,
    sup.code     AS supplier_code,
    sup.name     AS supplier_name,
    dst_wh.code  AS destination_warehouse_code,
    dst_wh.name  AS destination_warehouse_name,
    dst_wo.work_order_number AS destination_work_order_number,
    dst_wo.site_code AS destination_site_code,
    con.name     AS contractor_name,
    up.full_name AS responsible_user_name,
    ml.id AS line_id,
    ml.material_id,
    mat.item_number,
    mat.short_description,
    mat.uom,
    ml.quantity,
    ml.notes AS line_notes,
    m.is_reversal,
    m.reversed_movement_id,
    orig.movement_number AS reversed_movement_number
FROM material_movements m
JOIN material_movement_lines ml ON ml.movement_id = m.id
LEFT JOIN warehouses src_wh  ON src_wh.id = m.source_warehouse_id AND src_wh.company_id = m.company_id
LEFT JOIN work_orders src_wo ON src_wo.id = m.source_work_order_id AND src_wo.company_id = m.company_id
LEFT JOIN suppliers sup      ON sup.id = m.supplier_id AND sup.company_id = m.company_id
LEFT JOIN warehouses dst_wh  ON dst_wh.id = m.destination_warehouse_id AND dst_wh.company_id = m.company_id
LEFT JOIN work_orders dst_wo ON dst_wo.id = m.destination_work_order_id AND dst_wo.company_id = m.company_id
LEFT JOIN contractors con    ON con.id = m.contractor_id AND con.company_id = m.company_id
LEFT JOIN materials mat      ON mat.id = ml.material_id AND mat.company_id = m.company_id
LEFT JOIN user_profiles up   ON up.id = m.responsible_user_id AND up.company_id = m.company_id
LEFT JOIN material_movements orig ON orig.id = m.reversed_movement_id
WHERE m.company_id = company_id();


CREATE OR REPLACE FUNCTION public.reverse_movement(p_movement_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
    v_user_id    UUID;
    v_company_id UUID;
    v_role       TEXT;
    v_orig       material_movements%ROWTYPE;
    v_new_id     UUID;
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

    IF v_role <> 'company_admin' THEN
        RAISE EXCEPTION 'Only company admins can reverse movements';
    END IF;

    SELECT * INTO v_orig
    FROM material_movements
    WHERE id = p_movement_id AND company_id = v_company_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Movement not found';
    END IF;

    IF v_orig.is_reversal THEN
        RAISE EXCEPTION 'Cannot reverse a reversal movement';
    END IF;

    IF EXISTS (SELECT 1 FROM material_movements WHERE reversed_movement_id = p_movement_id) THEN
        RAISE EXCEPTION 'Movement has already been reversed';
    END IF;

    INSERT INTO material_movements (
        company_id, movement_date, movement_type,
        supplier_id, source_warehouse_id, source_work_order_id,
        destination_warehouse_id, destination_work_order_id,
        contractor_id, adjustment_type, adjustment_reason, notes,
        is_reversal, reversed_movement_id
    ) VALUES (
        v_company_id, CURRENT_DATE, v_orig.movement_type,
        v_orig.supplier_id, v_orig.source_warehouse_id, v_orig.source_work_order_id,
        v_orig.destination_warehouse_id, v_orig.destination_work_order_id,
        v_orig.contractor_id, v_orig.adjustment_type, v_orig.adjustment_reason,
        'Reversal of ' || v_orig.movement_number || COALESCE(' — ' || v_orig.notes, ''),
        true, v_orig.id
    )
    RETURNING id INTO v_new_id;

    INSERT INTO material_movement_lines (movement_id, company_id, material_id, quantity, notes)
    SELECT v_new_id, v_company_id, ml.material_id, ml.quantity,
           'Reversal of ' || v_orig.movement_number
    FROM material_movement_lines ml
    WHERE ml.movement_id = v_orig.id;

    RETURN v_new_id;
END;
$$;


ALTER TABLE public._migrations ENABLE ROW LEVEL SECURITY;

UPDATE plan_features pf
SET is_enabled = true
FROM subscription_plans sp
WHERE pf.plan_id = sp.id
  AND pf.feature_key = 'exports'
  AND sp.plan_code = 'basic';
