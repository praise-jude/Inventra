-- profiles_update (20260815094500_merge_multiple_permissive_policies) read
-- profiles from inside a policy on profiles, so every UPDATE by a signed-in
-- user failed with 42P17 "infinite recursion detected" — including the
-- presence heartbeat (last_active_at stopped on 2026-08-16). Same rule, same
-- behavior; the branch lookup just moves into a SECURITY DEFINER helper,
-- the pattern current_org_id()/is_org_admin() already use.
create or replace function public.current_profile_branch_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select branch_id from profiles where id = auth.uid()
$$;

drop policy if exists profiles_update on profiles;
create policy profiles_update on profiles
  for update
  using (
    ((org_id = current_org_id()) AND is_org_admin())
    OR ((org_id = current_org_id()) AND (current_user_role() = 'manager'::user_role) AND (status = 'awaiting_approval'::member_status) AND (branch_id IS NOT NULL) AND (branch_id = current_profile_branch_id()))
    OR (id = (select auth.uid()))
  )
  with check (
    ((org_id = current_org_id()) AND is_org_admin())
    OR (org_id = current_org_id())
    OR (id = (select auth.uid()))
  );
