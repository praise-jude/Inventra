-- ============================================================================
-- Inventra — Delete a branch that has history
-- A branch with past sales, stock movements or supply records can't be
-- removed from the database without breaking those records. Deleting it now
-- marks it deleted: it disappears from the Branches page and every branch
-- list, while old sales and reports keep its name.
-- ============================================================================

alter table warehouses add column if not exists deleted_at timestamptz;
create index if not exists warehouses_org_live_idx on warehouses (org_id) where deleted_at is null;
