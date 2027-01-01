-- ============================================================================
-- Material unit cost (SAR) — optional, nullable
-- Used by Dashboard "Stock Value" and Reports "Cost Breakdown" as
-- balance x unit_cost. Materials without a cost are excluded from value
-- computations (counted as "no cost set"), never treated as zero-priced.
-- ============================================================================
ALTER TABLE materials
    ADD COLUMN unit_cost NUMERIC(14,2) NULL CHECK (unit_cost >= 0);
