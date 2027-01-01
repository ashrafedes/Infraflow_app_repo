-- ============================================================================
-- 048 — Project-scoped materials + project on material movements
--
--   Each project owns its work items (activities.project_id — already) and its
--   material items. materials.project_id: NULL = shared company catalog item
--   (keeps existing rows usable by every project), non-NULL = that project's
--   own material. Pickers show project items + shared ones.
--
--   material_movements.project_id records which project a receipt/issue is for.
--   For WO-linked movements it is derived automatically from the work order;
--   warehouse receipts without a WO can carry an explicit project.
-- ============================================================================

ALTER TABLE materials ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE materials
    ADD CONSTRAINT fk_materials_project
    FOREIGN KEY (company_id, project_id) REFERENCES projects(company_id, id)
    ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_materials_project ON materials(company_id, project_id);

ALTER TABLE material_movements ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE material_movements
    ADD CONSTRAINT fk_movements_project
    FOREIGN KEY (company_id, project_id) REFERENCES projects(company_id, id)
    ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_movements_project ON material_movements(company_id, project_id);

-- Derive the movement's project from its work order (destination wins).
CREATE OR REPLACE FUNCTION public.derive_movement_project()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE v_project UUID;
BEGIN
    IF NEW.destination_work_order_id IS NOT NULL THEN
        SELECT project_id INTO v_project FROM work_orders WHERE id = NEW.destination_work_order_id;
    END IF;
    IF v_project IS NULL AND NEW.source_work_order_id IS NOT NULL THEN
        SELECT project_id INTO v_project FROM work_orders WHERE id = NEW.source_work_order_id;
    END IF;
    IF v_project IS NOT NULL THEN
        NEW.project_id := v_project;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_movement_project ON material_movements;
CREATE TRIGGER trg_movement_project
    BEFORE INSERT OR UPDATE OF source_work_order_id, destination_work_order_id
    ON material_movements
    FOR EACH ROW EXECUTE FUNCTION public.derive_movement_project();

-- Backfill existing movements from their work orders
UPDATE material_movements m SET project_id = w.project_id
FROM work_orders w WHERE w.id = m.destination_work_order_id;

UPDATE material_movements m SET project_id = w.project_id
FROM work_orders w WHERE w.id = m.source_work_order_id AND m.project_id IS NULL;

-- Expose the movement's project on the movements view (columns may only be
-- appended at the end by CREATE OR REPLACE VIEW).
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
    orig.movement_number AS reversed_movement_number,
    m.project_id,
    prj.code AS project_code,
    prj.name AS project_name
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
LEFT JOIN projects prj       ON prj.id = m.project_id AND prj.company_id = m.company_id
WHERE m.company_id = company_id();
