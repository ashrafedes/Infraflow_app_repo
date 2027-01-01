-- ============================================================================
-- INFRAFLOW — Phase 4: Project Control & Daily Progress
-- Migration 036
--
-- Creates:
--   1. activities (per-project activity master)
--   2. milestones (per-project milestones)
--   3. progress_entries (daily progress records)
--   4. Default-activity seeding on project creation
--   5. RLS policies (view: company members; write: admin for master data,
--      members for progress entries with admin-or-owner edit/delete)
--   6. Views: v_activity_progress, v_project_costs
-- ============================================================================

-- ============================================================================
-- 1. ACTIVITIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS activities (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    project_id  UUID        NOT NULL,
    code        TEXT        NOT NULL DEFAULT '',
    name_en     TEXT        NOT NULL DEFAULT '',
    name_ar     TEXT        NOT NULL DEFAULT '',
    uom         TEXT        NOT NULL DEFAULT 'm',
    target_qty  NUMERIC     NOT NULL DEFAULT 0 CHECK (target_qty >= 0),
    sequence    INTEGER     NOT NULL DEFAULT 0,
    is_active   BOOLEAN     NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (company_id, project_id)
        REFERENCES projects(company_id, id) ON DELETE CASCADE,
    UNIQUE (company_id, id),
    UNIQUE (company_id, project_id, code)
);

CREATE INDEX IF NOT EXISTS idx_activities_project ON activities(company_id, project_id);

CREATE TRIGGER trg_set_company_activities
    BEFORE INSERT ON activities
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

-- ============================================================================
-- 2. MILESTONES
-- ============================================================================
CREATE TABLE IF NOT EXISTS milestones (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    project_id   UUID        NOT NULL,
    name         TEXT        NOT NULL DEFAULT '',
    planned_date DATE,
    actual_date  DATE,
    weight       NUMERIC     CHECK (weight IS NULL OR (weight >= 0 AND weight <= 100)),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (company_id, project_id)
        REFERENCES projects(company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(company_id, project_id);
CREATE INDEX IF NOT EXISTS idx_milestones_planned ON milestones(company_id, planned_date);

CREATE TRIGGER trg_set_company_milestones
    BEFORE INSERT ON milestones
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

-- ============================================================================
-- 3. PROGRESS ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS progress_entries (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    entry_date    DATE        NOT NULL DEFAULT CURRENT_DATE,
    project_id    UUID        NOT NULL,
    work_order_id UUID,
    activity_id   UUID        NOT NULL,
    link_code     TEXT,
    qty_done      NUMERIC     NOT NULL CHECK (qty_done > 0),
    contractor_id UUID,
    notes         TEXT,
    created_by    UUID        REFERENCES user_profiles(id) DEFAULT auth.uid(),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (company_id, project_id)
        REFERENCES projects(company_id, id) ON DELETE CASCADE,
    FOREIGN KEY (company_id, work_order_id)
        REFERENCES work_orders(company_id, id) ON DELETE SET NULL,
    FOREIGN KEY (company_id, activity_id)
        REFERENCES activities(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, contractor_id)
        REFERENCES contractors(company_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_progress_entries_project ON progress_entries(company_id, project_id);
CREATE INDEX IF NOT EXISTS idx_progress_entries_activity ON progress_entries(company_id, activity_id);
CREATE INDEX IF NOT EXISTS idx_progress_entries_date ON progress_entries(company_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_progress_entries_contractor ON progress_entries(company_id, contractor_id);

CREATE TRIGGER trg_set_company_progress_entries
    BEFORE INSERT ON progress_entries
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

-- ============================================================================
-- 4. DEFAULT ACTIVITY SEED ON PROJECT CREATION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.seed_default_activities()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO activities (company_id, project_id, code, name_en, name_ar, uom, sequence)
    VALUES
        (NEW.company_id, NEW.id, 'TRENCH', 'Trenching',                    'الحفر',                  'm',     10),
        (NEW.company_id, NEW.id, 'DUCT',   'Duct Installation',            'تركيب المواسير',          'm',     20),
        (NEW.company_id, NEW.id, 'PULL',   'Cable Pulling',                'سحب الكابل',              'm',     30),
        (NEW.company_id, NEW.id, 'BLOW',   'Fibre Blowing',                'نفخ الفايبر',             'm',     40),
        (NEW.company_id, NEW.id, 'SPLIC',  'Splicing',                     'التلييس',                 'point', 50),
        (NEW.company_id, NEW.id, 'ODB',    'ODB/Closure Installation',     'تركيب ODB/العلب',         'pcs',   60),
        (NEW.company_id, NEW.id, 'TEST',   'Testing & Commissioning',      'الاختبار والتشغيل',       'point', 70);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seed_activities ON projects;
CREATE TRIGGER trg_seed_activities
    AFTER INSERT ON projects
    FOR EACH ROW EXECUTE FUNCTION public.seed_default_activities();

-- ============================================================================
-- 5. RLS
-- ============================================================================
ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_entries ENABLE ROW LEVEL SECURITY;

-- activities: view = members, write = company_admin
CREATE POLICY activities_select ON activities
    FOR SELECT USING (company_id = public.company_id());
CREATE POLICY activities_insert ON activities
    FOR INSERT WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY activities_update ON activities
    FOR UPDATE USING (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY activities_delete ON activities
    FOR DELETE USING (company_id = public.company_id() AND public.user_role() = 'company_admin');

-- milestones: view = members, write = company_admin
CREATE POLICY milestones_select ON milestones
    FOR SELECT USING (company_id = public.company_id());
CREATE POLICY milestones_insert ON milestones
    FOR INSERT WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY milestones_update ON milestones
    FOR UPDATE USING (company_id = public.company_id() AND public.user_role() = 'company_admin');
CREATE POLICY milestones_delete ON milestones
    FOR DELETE USING (company_id = public.company_id() AND public.user_role() = 'company_admin');

-- progress_entries: view = members, insert = members,
-- update/delete = company_admin OR the creator
CREATE POLICY progress_entries_select ON progress_entries
    FOR SELECT USING (company_id = public.company_id());
CREATE POLICY progress_entries_insert ON progress_entries
    FOR INSERT WITH CHECK (company_id = public.company_id());
CREATE POLICY progress_entries_update ON progress_entries
    FOR UPDATE USING (
        company_id = public.company_id()
        AND (public.user_role() = 'company_admin' OR created_by = auth.uid())
    );
CREATE POLICY progress_entries_delete ON progress_entries
    FOR DELETE USING (
        company_id = public.company_id()
        AND (public.user_role() = 'company_admin' OR created_by = auth.uid())
    );

-- ============================================================================
-- 6. VIEWS
-- ============================================================================

-- Per-activity progress: target vs done (not capped — overrun stays visible)
CREATE OR REPLACE VIEW v_activity_progress AS
SELECT
    a.company_id,
    a.project_id,
    a.id AS activity_id,
    a.code,
    a.name_en,
    a.name_ar,
    a.uom,
    a.target_qty,
    a.sequence,
    COALESCE(SUM(pe.qty_done), 0) AS done_qty,
    CASE WHEN a.target_qty > 0
         THEN COALESCE(SUM(pe.qty_done), 0) / a.target_qty * 100
         ELSE 0 END AS progress_pct
FROM activities a
LEFT JOIN progress_entries pe
    ON pe.activity_id = a.id AND pe.company_id = a.company_id
WHERE a.company_id = company_id()
  AND a.is_active
GROUP BY a.company_id, a.project_id, a.id, a.code, a.name_en, a.name_ar, a.uom, a.target_qty, a.sequence;

-- Per-project cost aggregates: consumed material cost + BOQ material value
CREATE OR REPLACE VIEW v_project_costs AS
WITH consumed AS (
    SELECT
        m.company_id,
        wo.project_id,
        SUM(ml.quantity * COALESCE(mat.unit_cost, 0) * CASE WHEN m.is_reversal THEN -1 ELSE 1 END) AS consumed_cost
    FROM material_movements m
    JOIN material_movement_lines ml ON ml.movement_id = m.id
    JOIN work_orders wo ON wo.id = m.source_work_order_id AND wo.company_id = m.company_id
    JOIN materials mat ON mat.id = ml.material_id AND mat.company_id = m.company_id
    WHERE m.movement_type = 'USAGE'
    GROUP BY m.company_id, wo.project_id
),
boq AS (
    SELECT
        wo.company_id,
        wo.project_id,
        SUM(b.planned_quantity * COALESCE(mat.unit_cost, 0)) AS boq_value
    FROM work_order_boq b
    JOIN work_orders wo ON wo.id = b.work_order_id AND wo.company_id = b.company_id
    JOIN materials mat ON mat.id = b.material_id AND mat.company_id = b.company_id
    GROUP BY wo.company_id, wo.project_id
)
SELECT
    COALESCE(c.company_id, b.company_id) AS company_id,
    COALESCE(c.project_id, b.project_id) AS project_id,
    COALESCE(c.consumed_cost, 0) AS consumed_cost,
    COALESCE(b.boq_value, 0)     AS boq_value
FROM consumed c
FULL OUTER JOIN boq b
    ON c.company_id = b.company_id AND c.project_id = b.project_id;
