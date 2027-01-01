-- ============================================================================
-- Workflow Phase B — Subcontractor contracts + WO assignment (additive only)
-- ============================================================================

ALTER TABLE contractors ADD CONSTRAINT contractors_company_id_id_key UNIQUE (company_id, id);

-- Company setting: print prices/values on the assignment letter
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS assignment_show_values boolean NOT NULL DEFAULT true;

CREATE TABLE contracts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  contractor_id   uuid NOT NULL,
  name            text NOT NULL CHECK (btrim(name) <> ''),
  contract_number text NOT NULL CHECK (btrim(contract_number) <> ''),
  start_date      date,
  end_date        date,
  status          text NOT NULL DEFAULT 'active'
    CHECK (status IN ('draft', 'active', 'completed', 'terminated')),
  payment_model   text NOT NULL CHECK (payment_model IN ('unit_price', 'percentage')),
  percentage      numeric(6,3),
  notes           text,
  created_by      uuid DEFAULT auth.uid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, contract_number),
  UNIQUE (company_id, id),
  UNIQUE (contractor_id, id),
  FOREIGN KEY (company_id, contractor_id) REFERENCES contractors(company_id, id),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CHECK (
    (payment_model = 'unit_price' AND percentage IS NULL)
    OR (payment_model = 'percentage' AND percentage IS NOT NULL AND percentage > 0 AND percentage <= 100)
  )
);

CREATE TABLE contract_prices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  unit_price  numeric(16,4) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (contract_id, activity_id),
  FOREIGN KEY (company_id, contract_id) REFERENCES contracts(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, activity_id) REFERENCES activities(company_id, id) ON DELETE CASCADE
);

-- Assignment: the contract must belong to the WO's own contractor
ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS contract_id uuid,
  ADD COLUMN IF NOT EXISTS assignment_number text,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD CONSTRAINT work_orders_contract_needs_contractor
    CHECK (contract_id IS NULL OR contractor_id IS NOT NULL),
  ADD CONSTRAINT work_orders_contract_fkey
    FOREIGN KEY (contractor_id, contract_id) REFERENCES contracts(contractor_id, id),
  ADD CONSTRAINT work_orders_company_contract_fkey
    FOREIGN KEY (company_id, contract_id) REFERENCES contracts(company_id, id);

CREATE INDEX idx_work_orders_contract ON work_orders(contract_id);

CREATE TRIGGER trg_set_company_contracts
  BEFORE INSERT ON contracts FOR EACH ROW EXECUTE FUNCTION public.set_company_id();
CREATE TRIGGER trg_set_company_contract_prices
  BEFORE INSERT ON contract_prices FOR EACH ROW EXECUTE FUNCTION public.set_company_id();

-- Contract terms are commercial data: only management roles can read them
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_prices ENABLE ROW LEVEL SECURITY;

CREATE POLICY contracts_select ON contracts FOR SELECT USING (
  company_id = public.company_id()
  AND public.user_role() IN ('company_admin', 'project_control', 'project_manager'));
CREATE POLICY contracts_write ON contracts FOR ALL
  USING (company_id = public.company_id() AND public.user_role() = 'company_admin')
  WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');

CREATE POLICY contract_prices_select ON contract_prices FOR SELECT USING (
  company_id = public.company_id()
  AND public.user_role() IN ('company_admin', 'project_control', 'project_manager'));
CREATE POLICY contract_prices_write ON contract_prices FOR ALL
  USING (company_id = public.company_id() AND public.user_role() = 'company_admin')
  WITH CHECK (company_id = public.company_id() AND public.user_role() = 'company_admin');

GRANT SELECT, INSERT, UPDATE, DELETE ON contracts, contract_prices TO authenticated;

-- Attachments: contracts + document category
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS category text
  CHECK (category IN ('signed_contract', 'commercial_register', 'other'));
ALTER TABLE attachments DROP CONSTRAINT attachments_entity_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_entity_type_check
  CHECK (entity_type IN ('work_order', 'movement', 'permit', 'contract'));

CREATE POLICY attachments_contract_roles ON attachments AS RESTRICTIVE FOR SELECT USING (
  entity_type <> 'contract'
  OR public.user_role() IN ('company_admin', 'project_control', 'project_manager'));

CREATE OR REPLACE FUNCTION public.set_attachment_company_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'auth' AS $$
DECLARE
  v_company_id uuid;
BEGIN
  IF NEW.entity_type = 'work_order' THEN
    SELECT company_id INTO v_company_id FROM work_orders WHERE id = NEW.entity_id;
  ELSIF NEW.entity_type = 'movement' THEN
    SELECT company_id INTO v_company_id FROM material_movements WHERE id = NEW.entity_id;
  ELSIF NEW.entity_type = 'permit' THEN
    SELECT company_id INTO v_company_id FROM permits WHERE id = NEW.entity_id;
  ELSIF NEW.entity_type = 'contract' THEN
    SELECT company_id INTO v_company_id FROM contracts WHERE id = NEW.entity_id;
  END IF;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Cannot find entity % with id %', NEW.entity_type, NEW.entity_id;
  END IF;

  NEW.company_id := v_company_id;
  RETURN NEW;
END;
$$;
