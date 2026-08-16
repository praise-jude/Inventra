-- profiles: 3 separate permissive UPDATE policies (admin-any,
-- manager-approving-own-branch, self) get OR'd together by Postgres
-- anyway — merges them into one policy with the literal OR of each
-- original USING/WITH CHECK clause verbatim, so the combined behavior is
-- unchanged, just evaluated as one policy instead of three.
create policy profiles_update on profiles
  for update
  using (
    ((org_id = current_org_id()) AND is_org_admin())
    OR ((org_id = current_org_id()) AND (current_user_role() = 'manager'::user_role) AND (status = 'awaiting_approval'::member_status) AND (branch_id IS NOT NULL) AND (branch_id = (SELECT me.branch_id FROM profiles me WHERE (me.id = (select auth.uid())))))
    OR (id = (select auth.uid()))
  )
  with check (
    ((org_id = current_org_id()) AND is_org_admin())
    OR (org_id = current_org_id())
    OR (id = (select auth.uid()))
  );

drop policy if exists profiles_update_admin on profiles;
drop policy if exists profiles_update_manager_approval on profiles;
drop policy if exists profiles_update_self on profiles;

-- role_permissions: role_permissions_select's condition (org_id =
-- current_org_id()) is a strict superset of role_permissions_write_admin's
-- SELECT-implied condition (org_id = current_org_id() AND is_org_admin()
-- AND org_is_premium()) — A AND B AND C implies A, so write_admin's SELECT
-- grant was always fully redundant, select already covered it. Splits the
-- ALL policy into INSERT/UPDATE/DELETE-only (same exact condition, just
-- narrowed off SELECT — Postgres doesn't support a FOR clause covering an
-- arbitrary subset of commands in one policy), leaving SELECT governed
-- solely by role_permissions_select. Zero access change.
create policy role_permissions_insert_admin on role_permissions
  for insert
  with check ((org_id = current_org_id()) AND is_org_admin() AND org_is_premium());

create policy role_permissions_update_admin on role_permissions
  for update
  using ((org_id = current_org_id()) AND is_org_admin() AND org_is_premium())
  with check ((org_id = current_org_id()) AND is_org_admin() AND org_is_premium());

create policy role_permissions_delete_admin on role_permissions
  for delete
  using ((org_id = current_org_id()) AND is_org_admin() AND org_is_premium());

drop policy if exists role_permissions_write_admin on role_permissions;
