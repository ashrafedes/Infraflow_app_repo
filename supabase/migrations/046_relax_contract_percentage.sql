-- 046: The percentage VALUE lives on each PO/assignment, not the contract.
-- Relax the 040 check that forced percentage contracts to store a percentage.

ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_check1;
ALTER TABLE contracts ADD CONSTRAINT contracts_check1 CHECK (
    payment_model IN ('unit_price', 'percentage')
    AND (percentage IS NULL OR (percentage > 0 AND percentage <= 100))
);
