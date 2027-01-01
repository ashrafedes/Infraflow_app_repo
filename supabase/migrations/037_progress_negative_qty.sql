-- Phase 5 A0: allow negative progress entries (corrections in the mass-entry grid)
-- Zero stays pointless; only the >0-only restriction is relaxed.
ALTER TABLE progress_entries DROP CONSTRAINT IF EXISTS progress_entries_qty_done_check;
ALTER TABLE progress_entries ADD CONSTRAINT progress_entries_qty_done_check CHECK (qty_done <> 0);
