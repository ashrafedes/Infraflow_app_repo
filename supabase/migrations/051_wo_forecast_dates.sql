-- Per-assignment forecast execution window, entered on the Assignment &
-- Payments tab and printed on the Assignment Letter / PO.
ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS forecast_start_date date,
  ADD COLUMN IF NOT EXISTS forecast_end_date date;
