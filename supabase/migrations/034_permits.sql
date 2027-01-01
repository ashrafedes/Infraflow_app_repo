-- ============================================================================
-- INFRAFLOW — Permits Module
-- Migration 034
--
-- Creates:
--   1. permits table (project permits: excavation, municipality, etc.)
--   2. Auto-set company_id trigger
--   3. RLS policies (view: company members; write: company_admin)
--   4. Extends attachments to support entity_type 'permit'
--
-- Status is computed client-side from expiry_date:
--   expired  : expiry_date < today
--   expiring : today <= expiry_date <= today + 30 days
--   valid    : expiry_date > today + 30 days (or no expiry)
-- ============================================================================

-- ============================================================================
-- 1. PERMITS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS permits (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    project_id    UUID        NOT NULL,
    work_order_id UUID,
    permit_type   TEXT        NOT NULL CHECK (permit_type IN ('excavation', 'municipality', 'coordination', 'other')),
    authority     TEXT        NOT NULL DEFAULT '',
    permit_number TEXT        NOT NULL DEFAULT '',
    issue_date    DATE,
    expiry_date   DATE,
    is_active     BOOLEAN     NOT NULL DEFAULT true,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    FOREIGN KEY (company_id, project_id)
        REFERENCES projects(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, work_order_id)
        REFERENCES work_orders(company_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_permits_company ON permits(company_id);
CREATE INDEX IF NOT EXISTS idx_permits_project ON permits(company_id, project_id);
CREATE INDEX IF NOT EXISTS idx_permits_expiry ON permits(company_id, expiry_date);

-- ============================================================================
-- 2. AUTO-SET company_id TRIGGER
-- ============================================================================
CREATE TRIGGER trg_set_company_permits
    BEFORE INSERT ON permits
    FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

-- ============================================================================
-- 3. RLS POLICIES
-- ============================================================================
ALTER TABLE permits ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the company can view permits
CREATE POLICY permits_select ON permits
    FOR SELECT USING (
        company_id = public.company_id()
    );

-- INSERT/UPDATE/DELETE: company_admin only (master data)
CREATE POLICY permits_insert ON permits
    FOR INSERT WITH CHECK (
        company_id = public.company_id()
        AND public.user_role() = 'company_admin'
    );

CREATE POLICY permits_update ON permits
    FOR UPDATE USING (
        company_id = public.company_id()
        AND public.user_role() = 'company_admin'
    );

CREATE POLICY permits_delete ON permits
    FOR DELETE USING (
        company_id = public.company_id()
        AND public.user_role() = 'company_admin'
    );

-- ============================================================================
-- 4. EXTEND ATTACHMENTS FOR PERMITS
-- ============================================================================
ALTER TABLE attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE attachments
    ADD CONSTRAINT attachments_entity_type_check
    CHECK (entity_type IN ('work_order', 'movement', 'permit'));

-- Extend the company_id derivation trigger for permit attachments
CREATE OR REPLACE FUNCTION public.set_attachment_company_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_company_id UUID;
BEGIN
    -- Derive company_id from the entity being attached to
    IF NEW.entity_type = 'work_order' THEN
        SELECT company_id INTO v_company_id FROM work_orders WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'movement' THEN
        SELECT company_id INTO v_company_id FROM material_movements WHERE id = NEW.entity_id;
    ELSIF NEW.entity_type = 'permit' THEN
        SELECT company_id INTO v_company_id FROM permits WHERE id = NEW.entity_id;
    END IF;

    IF v_company_id IS NULL THEN
        RAISE EXCEPTION 'Cannot find entity % with id %', NEW.entity_type, NEW.entity_id;
    END IF;

    NEW.company_id := v_company_id;
    RETURN NEW;
END;
$$;
