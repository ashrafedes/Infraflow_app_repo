-- ============================================================================
-- Workflow Phase A — Project BOQ as the backbone (additive only)
-- activities = project BOQ items (بنود المشروع); target_qty = BOQ quantity.
-- WO lines reference BOQ items and always price from the one unified price.
-- ============================================================================

ALTER TABLE activities
  ADD COLUMN IF NOT EXISTS unit_price numeric(16,4) NOT NULL DEFAULT 0
    CHECK (unit_price >= 0);

ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS operation_number text,
  ADD COLUMN IF NOT EXISTS link_code text;

-- Composite keys let the FKs below guarantee that a WO line's item belongs to
-- the same project as its work order.
ALTER TABLE activities  ADD CONSTRAINT activities_project_id_id_key  UNIQUE (project_id, id);
ALTER TABLE work_orders ADD CONSTRAINT work_orders_project_id_id_key UNIQUE (project_id, id);

CREATE TABLE work_order_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id    uuid NOT NULL,
  work_order_id uuid NOT NULL,
  activity_id   uuid NOT NULL,
  qty           numeric NOT NULL CHECK (qty > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_order_id, activity_id),
  FOREIGN KEY (company_id, work_order_id) REFERENCES work_orders(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, work_order_id) REFERENCES work_orders(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, activity_id)   REFERENCES activities(company_id, id),
  FOREIGN KEY (project_id, activity_id)   REFERENCES activities(project_id, id)
);

CREATE INDEX idx_work_order_items_activity ON work_order_items(activity_id);

CREATE TRIGGER trg_set_company_work_order_items
  BEFORE INSERT ON work_order_items
  FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

ALTER TABLE work_order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY work_order_items_select ON work_order_items
  FOR SELECT USING (company_id = public.company_id());
CREATE POLICY work_order_items_insert ON work_order_items
  FOR INSERT WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY work_order_items_update ON work_order_items
  FOR UPDATE USING (company_id = public.company_id() AND public.user_role() = 'company_admin')
  WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY work_order_items_delete ON work_order_items
  FOR DELETE USING (company_id = public.company_id() AND public.user_role() = 'company_admin');

GRANT SELECT, INSERT, UPDATE, DELETE ON work_order_items TO authenticated;

-- security_invoker: callers' RLS applies, so companies stay isolated
CREATE VIEW v_work_order_value WITH (security_invoker = true) AS
SELECT i.company_id, i.project_id, i.work_order_id,
       count(*)::int              AS item_count,
       sum(i.qty * a.unit_price)  AS total_value
FROM work_order_items i
JOIN activities a ON a.id = i.activity_id
GROUP BY i.company_id, i.project_id, i.work_order_id;

GRANT SELECT ON v_work_order_value TO authenticated;
