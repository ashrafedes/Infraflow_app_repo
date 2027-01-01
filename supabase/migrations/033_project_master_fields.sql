-- ============================================================================
-- Project master data: client, dates, status, description
-- Existing projects migrate to status = 'active'.
-- ============================================================================
ALTER TABLE projects
    ADD COLUMN client       TEXT NULL,
    ADD COLUMN start_date   DATE NULL,
    ADD COLUMN end_date     DATE NULL,
    ADD COLUMN status       TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('planned', 'active', 'on_hold', 'completed')),
    ADD COLUMN description  TEXT NULL;

UPDATE projects SET status = 'active' WHERE status IS NULL;
