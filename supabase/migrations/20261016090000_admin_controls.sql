-- Admin control center: platform-wide feature switches, an audit trail of
-- platform-admin actions, and the hooks needed to suspend / remove
-- accounts from /admin. Additive except for one guard trigger, which now
-- also lets the service role (the admin center's server actions) suspend
-- members — previously only an org's own owner/admin could.

-- ---------------------------------------------------------------------------
-- Feature switches. Missing row = enabled, so new flags default to on and
-- nothing breaks before an admin touches them. Readable by anyone (the
-- values aren't secret, and the proxy/mobile app read them with the anon
-- key); writable only through the service role.
-- ---------------------------------------------------------------------------
create table if not exists platform_feature_flags (
  key text primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table platform_feature_flags enable row level security;
create policy platform_feature_flags_read on platform_feature_flags for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Platform-admin audit trail (who suspended/deleted/toggled what, when).
-- ---------------------------------------------------------------------------
create table if not exists admin_actions (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null,
  action text not null,
  target_type text,
  target_id text,
  target_label text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_actions_created_idx on admin_actions (created_at desc);
alter table admin_actions enable row level security;

-- ---------------------------------------------------------------------------
-- Let the service role suspend/reactivate members (platform admin center).
-- Everything else in the guard is unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_privileged_fields()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.org_id <> old.org_id then
    raise exception 'org_id cannot be changed';
  end if;
  if new.role <> old.role and not is_org_admin() then
    raise exception 'only an owner or admin can change a member''s role';
  end if;
  if new.branch_id is distinct from old.branch_id and not is_org_admin() then
    raise exception 'only an owner or admin can change a member''s branch';
  end if;
  if new.suspended_at is distinct from old.suspended_at
     and not is_org_admin()
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'only an owner or admin can suspend or reactivate a member';
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Activity summary per business for the "inactive accounts" view: last
-- sign-in activity of any member, last sale, member and product counts.
-- Service-role only.
-- ---------------------------------------------------------------------------
create or replace function admin_org_activity()
returns table (
  org_id uuid,
  members bigint,
  suspended_members bigint,
  last_active_at timestamptz,
  last_sale_at timestamptz,
  sales bigint,
  products bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.id,
    (select count(*) from profiles p where p.org_id = o.id),
    (select count(*) from profiles p where p.org_id = o.id and p.suspended_at is not null),
    (select max(p.last_active_at) from profiles p where p.org_id = o.id),
    (select max(s.created_at) from sales s where s.org_id = o.id),
    (select count(*) from sales s where s.org_id = o.id),
    (select count(*) from products pr where pr.org_id = o.id and pr.archived_at is null)
  from organizations o;
$$;
revoke execute on function admin_org_activity() from public, anon, authenticated;
