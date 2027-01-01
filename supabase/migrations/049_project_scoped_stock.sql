-- ============================================================================
-- 049 — Structural project scoping for stock
--   1. Backfill materials.project_id where unambiguous (movement history or
--      WO BOQ usage points at exactly one project).
--   2. Backfill material_movements.project_id for legacy rows that carry no
--      work order — derive it from the moved material when all of a
--      movement's materials belong to a single project.
--   3. v_project_warehouse_stock — balances per project × warehouse × material,
--      same math as v_warehouse_stock. NULL project_id rows are the
--      "Unassigned" legacy set surfaced in the Stock page filter.
-- ============================================================================

-- 1. materials.project_id backfill (only when a single project is implied) ----
UPDATE materials m SET project_id = sub.project_id
FROM (
  SELECT material_id, (array_agg(project_id))[1] AS project_id
  FROM (
    SELECT ml.material_id, mm.project_id
    FROM material_movements mm
    JOIN material_movement_lines ml ON ml.movement_id = mm.id
    WHERE mm.project_id IS NOT NULL
    UNION
    SELECT wb.material_id, wo.project_id
    FROM work_order_boq wb
    JOIN work_orders wo ON wo.id = wb.work_order_id
    WHERE wo.project_id IS NOT NULL
  ) u
  GROUP BY material_id
  HAVING COUNT(DISTINCT project_id) = 1
) sub
WHERE m.id = sub.material_id AND m.project_id IS NULL;

-- 2. movements.project_id backfill from the moved material --------------------
UPDATE material_movements mm SET project_id = sub.project_id
FROM (
  SELECT ml.movement_id, (array_agg(mat.project_id))[1] AS project_id
  FROM material_movement_lines ml
  JOIN materials mat ON mat.id = ml.material_id AND mat.project_id IS NOT NULL
  GROUP BY ml.movement_id
  HAVING COUNT(DISTINCT mat.project_id) = 1
) sub
WHERE mm.id = sub.movement_id AND mm.project_id IS NULL;

-- 3. Per-project warehouse stock ---------------------------------------------
CREATE OR REPLACE VIEW v_project_warehouse_stock AS
SELECT x.company_id, x.project_id, x.warehouse_id, x.material_id, SUM(x.qty) AS balance
FROM (
    SELECT m.company_id, m.project_id, m.destination_warehouse_id AS warehouse_id, ml.material_id, ml.quantity AS qty
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.destination_warehouse_id IS NOT NULL
      AND (m.movement_type IN ('RECEIPT', 'TRANSFER', 'RETURN')
           OR (m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'increase'))
    UNION ALL
    SELECT m.company_id, m.project_id, m.source_warehouse_id, ml.material_id, -ml.quantity
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    WHERE m.source_warehouse_id IS NOT NULL
      AND (m.movement_type IN ('ISSUE', 'TRANSFER')
           OR (m.movement_type = 'ADJUSTMENT' AND m.adjustment_type = 'decrease'))
) x
WHERE x.company_id = company_id()
GROUP BY x.company_id, x.project_id, x.warehouse_id, x.material_id;

GRANT SELECT ON v_project_warehouse_stock TO authenticated;
