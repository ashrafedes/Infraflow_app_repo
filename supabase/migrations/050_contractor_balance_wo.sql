-- ============================================================================
-- 050 — Contractor Balances: aggregate the WO disbursement flow
-- The old view only counted movements that carried contractor_id directly
-- (legacy contractor transfers), which the WO-centric DIS flow never sets —
-- it issues to destination_work_order_id and consumes from source_work_order_id
-- while the contractor lives on work_orders.contractor_id. Result: the report
-- was always empty.
--
-- New view: per contractor × WO × material — Issued (ISSUE to the WO),
-- Consumed (USAGE from the WO), Returned (RETURN back to warehouse),
-- On Hand (current_balance) = issued − consumed − returned.
-- Existing column order is preserved; work_order_id, work_order_number,
-- issued and consumed are appended.
-- ============================================================================
CREATE OR REPLACE VIEW v_contractor_balance AS
SELECT
    wo.company_id,
    wo.contractor_id,
    ml.material_id,
    0::numeric AS transferred_in,
    SUM(CASE WHEN m.movement_type = 'RETURN' THEN ml.quantity ELSE 0 END) AS returned_out,
    SUM(CASE WHEN m.movement_type = 'ISSUE' THEN ml.quantity
             WHEN m.movement_type IN ('USAGE', 'RETURN') THEN -ml.quantity
             ELSE 0 END) AS current_balance,
    con.name AS contractor_name,
    mat.item_number,
    mat.short_description,
    mat.uom,
    wo.id AS work_order_id,
    wo.work_order_number,
    SUM(CASE WHEN m.movement_type = 'ISSUE' THEN ml.quantity ELSE 0 END) AS issued,
    SUM(CASE WHEN m.movement_type = 'USAGE' THEN ml.quantity ELSE 0 END) AS consumed
FROM material_movements m
JOIN material_movement_lines ml ON ml.movement_id = m.id
JOIN work_orders wo
    ON wo.id = COALESCE(m.destination_work_order_id, m.source_work_order_id)
JOIN contractors con ON con.id = wo.contractor_id AND con.company_id = wo.company_id
JOIN materials mat ON mat.id = ml.material_id AND mat.company_id = wo.company_id
WHERE wo.contractor_id IS NOT NULL
  AND m.movement_type IN ('ISSUE', 'USAGE', 'RETURN')
  AND wo.company_id = public.company_id()
GROUP BY wo.company_id, wo.contractor_id, wo.id, wo.work_order_number,
         ml.material_id, con.name, mat.item_number, mat.short_description, mat.uom;

GRANT SELECT ON v_contractor_balance TO authenticated;
