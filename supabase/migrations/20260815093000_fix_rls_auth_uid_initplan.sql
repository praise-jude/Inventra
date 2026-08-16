-- Supabase's performance advisor flagged 16 RLS policies re-evaluating
-- auth.uid() once PER ROW instead of once per query. Standard fix (see
-- https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select):
-- wrap auth.uid() as (select auth.uid()) so Postgres caches it via an
-- InitPlan. Pure literal substitution against each policy's exact current
-- definition (pulled from pg_policies before writing this) — no other
-- change to any policy's logic. Only the clause(s) that actually contain
-- auth.uid() are specified; ALTER POLICY leaves an omitted clause as-is.

alter policy profiles_select on profiles
  using ((org_id = current_org_id()) OR (id = (select auth.uid())));

alter policy profiles_update_self on profiles
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

alter policy profiles_update_manager_approval on profiles
  using (
    (org_id = current_org_id())
    AND (current_user_role() = 'manager'::user_role)
    AND (status = 'awaiting_approval'::member_status)
    AND (branch_id IS NOT NULL)
    AND (branch_id = (SELECT me.branch_id FROM profiles me WHERE (me.id = (select auth.uid()))))
  );

alter policy audit_logs_insert on audit_logs
  with check ((org_id = current_org_id()) AND (actor_id = (select auth.uid())));

alter policy mfa_recovery_codes_select_own on mfa_recovery_codes
  using (user_id = (select auth.uid()));

alter policy notifications_select_own on notifications
  using (user_id = (select auth.uid()));

alter policy notifications_update_own on notifications
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy push_tokens_select_own on push_tokens
  using (user_id = (select auth.uid()));

alter policy push_tokens_insert_own on push_tokens
  with check (user_id = (select auth.uid()));

alter policy push_tokens_delete_own on push_tokens
  using (user_id = (select auth.uid()));

alter policy push_tokens_update_reassign on push_tokens
  with check (user_id = (select auth.uid()));

alter policy approval_requests_insert_own on approval_requests
  with check ((org_id = current_org_id()) AND (requested_by = (select auth.uid())));

alter policy approval_requests_update on approval_requests
  using (
    (org_id = current_org_id())
    AND (is_org_admin() OR (current_user_role() = 'manager'::user_role) OR (requested_by = (select auth.uid())))
  );

alter policy daily_cash_registers_select on daily_cash_registers
  using (org_id = (SELECT profiles.org_id FROM profiles WHERE (profiles.id = (select auth.uid()))));

alter policy daily_cash_registers_insert on daily_cash_registers
  with check (
    (org_id = (SELECT profiles.org_id FROM profiles WHERE (profiles.id = (select auth.uid()))))
    AND ((SELECT profiles.role FROM profiles WHERE (profiles.id = (select auth.uid()))) = ANY (ARRAY['owner'::user_role, 'admin'::user_role, 'manager'::user_role]))
  );

alter policy daily_cash_registers_update on daily_cash_registers
  using (
    (org_id = (SELECT profiles.org_id FROM profiles WHERE (profiles.id = (select auth.uid()))))
    AND ((SELECT profiles.role FROM profiles WHERE (profiles.id = (select auth.uid()))) = ANY (ARRAY['owner'::user_role, 'admin'::user_role, 'manager'::user_role]))
  )
  with check (
    (org_id = (SELECT profiles.org_id FROM profiles WHERE (profiles.id = (select auth.uid()))))
    AND ((SELECT profiles.role FROM profiles WHERE (profiles.id = (select auth.uid()))) = ANY (ARRAY['owner'::user_role, 'admin'::user_role, 'manager'::user_role]))
  );
