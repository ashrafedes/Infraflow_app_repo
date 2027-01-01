-- Backfill start_date / end_date for WOs that already passed in_progress
-- or completed before migration 052 began stamping transitions.
-- Sources: earliest matching status-history entry, else assigned_at,
-- else created_at (start), else start_date (end).
UPDATE work_orders w
SET start_date = coalesce(
  (SELECT min(h.changed_at)::date FROM work_order_status_history h
    WHERE h.work_order_id = w.id AND h.to_status IN ('in_progress','active')),
  w.assigned_at::date,
  w.created_at::date
)
WHERE w.start_date IS NULL
  AND w.status IN ('active','in_progress','completed','pat','handover','under_billing','billed');

UPDATE work_orders w
SET end_date = coalesce(
  (SELECT min(h.changed_at)::date FROM work_order_status_history h
    WHERE h.work_order_id = w.id AND h.to_status = 'completed'),
  w.start_date
)
WHERE w.end_date IS NULL
  AND w.status IN ('completed','pat','handover','under_billing','billed');
