-- ============================================================================
-- Migration 031: Movement numbering starts at MOV-000001 for new companies
-- ============================================================================
-- Migration 014 changed the counter seed to 0, producing MOV-000000 as the
-- first movement number. Restore the seed to 1 so new company sequences
-- start at MOV-000001. Existing counter rows are untouched — ON CONFLICT
-- increments from the current value, so no existing movement is renumbered.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.generate_movement_number(p_company_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_next_val INTEGER;
    v_number   TEXT;
BEGIN
    INSERT INTO movement_number_counter (company_id, last_number)
    VALUES (p_company_id, 1)
    ON CONFLICT (company_id) DO UPDATE
        SET last_number = movement_number_counter.last_number + 1
    RETURNING last_number INTO v_next_val;

    v_number := 'MOV-' || lpad(v_next_val::text, 6, '0');
    RETURN v_number;
END;
$$;
