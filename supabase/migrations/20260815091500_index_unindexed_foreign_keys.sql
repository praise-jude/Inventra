-- Supabase's performance advisor flagged 39 foreign keys across this
-- app's own tables (fraudshield_* tables excluded — separate project
-- sharing this Supabase org) with no covering index. Matters both for
-- query/join performance on these columns and for delete/update
-- performance on the referenced row (Postgres has to scan the full
-- child table for matching rows without an index). All plain, safe,
-- additive B-tree indexes.
create index if not exists api_keys_created_by_idx on api_keys (created_by);
create index if not exists api_keys_revoked_by_idx on api_keys (revoked_by);
create index if not exists approval_requests_decided_by_idx on approval_requests (decided_by);
create index if not exists audit_logs_actor_id_idx on audit_logs (actor_id);
create index if not exists audit_logs_branch_id_idx on audit_logs (branch_id);
create index if not exists customer_invoice_items_org_id_idx on customer_invoice_items (org_id);
create index if not exists customer_invoice_items_product_id_idx on customer_invoice_items (product_id);
create index if not exists customer_invoices_created_by_idx on customer_invoices (created_by);
create index if not exists daily_cash_registers_closed_by_idx on daily_cash_registers (closed_by);
create index if not exists daily_cash_registers_opened_by_idx on daily_cash_registers (opened_by);
create index if not exists daily_cash_registers_warehouse_id_idx on daily_cash_registers (warehouse_id);
create index if not exists debtor_payments_created_by_idx on debtor_payments (created_by);
create index if not exists debtors_created_by_idx on debtors (created_by);
create index if not exists expenses_created_by_idx on expenses (created_by);
create index if not exists invite_links_created_by_idx on invite_links (created_by);
create index if not exists notifications_org_id_idx on notifications (org_id);
create index if not exists payment_attempts_invoice_id_idx on payment_attempts (invoice_id);
create index if not exists paystack_webhook_events_org_id_idx on paystack_webhook_events (org_id);
create index if not exists product_variants_org_id_idx on product_variants (org_id);
create index if not exists products_category_id_idx on products (category_id);
create index if not exists products_supplier_id_idx on products (supplier_id);
create index if not exists products_warehouse_id_idx on products (warehouse_id);
create index if not exists profiles_approved_by_idx on profiles (approved_by);
create index if not exists profiles_invited_by_idx on profiles (invited_by);
create index if not exists role_permissions_updated_by_idx on role_permissions (updated_by);
create index if not exists sale_payments_org_id_idx on sale_payments (org_id);
create index if not exists sales_created_by_idx on sales (created_by);
create index if not exists sales_customer_id_idx on sales (customer_id);
create index if not exists sales_warehouse_id_idx on sales (warehouse_id);
create index if not exists stock_movements_created_by_idx on stock_movements (created_by);
create index if not exists stock_movements_supply_record_id_idx on stock_movements (supply_record_id);
create index if not exists stock_movements_warehouse_id_idx on stock_movements (warehouse_id);
create index if not exists supply_record_items_org_id_idx on supply_record_items (org_id);
create index if not exists supply_records_cancelled_by_idx on supply_records (cancelled_by);
create index if not exists supply_records_created_by_idx on supply_records (created_by);
create index if not exists supply_records_supplier_id_idx on supply_records (supplier_id);
create index if not exists supply_records_verified_by_idx on supply_records (verified_by);
create index if not exists supply_records_warehouse_id_idx on supply_records (warehouse_id);
create index if not exists warehouses_manager_profile_id_idx on warehouses (manager_profile_id);
