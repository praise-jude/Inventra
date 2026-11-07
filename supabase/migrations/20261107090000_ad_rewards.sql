-- Rewarded ads in the mobile app: a Free plan business watches a short ad
-- and gets more room under its Free plan limits. Rewards are written only
-- by the website after Google's signed server-side verification callback
-- (app/api/webhooks/admob-reward), never by the app itself.

create table if not exists ad_rewards (
  transaction_id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  granted_at timestamptz not null default now()
);
create index if not exists ad_rewards_org_idx on ad_rewards (org_id, granted_at desc);

-- No policies: only the service role reads or writes this table.
alter table ad_rewards enable row level security;

-- Room added to each Free plan limit per watched ad. Keep in sync with
-- AD_REWARD_TEXT in the mobile app (src/components/ad-reward-button.tsx).
create or replace function ad_reward_bonus(p_metric text)
returns integer
language sql
immutable
as $$
  select case p_metric
    when 'products' then 5
    when 'sales' then 25
    when 'expenses' then 5
    when 'invoices' then 5
    else 0
  end
$$;

-- Was IMMUTABLE with fixed numbers. Now adds the calling business's ad
-- rewards, so every policy and get_org_entitlements() picks them up
-- without being rewritten.
create or replace function free_plan_limit(p_metric text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case p_metric
    when 'products' then 20
    when 'sales' then 300
    when 'expenses' then 10
    when 'invoices' then 10
    else 0
  end
  + ad_reward_bonus(p_metric) * (select count(*)::int from ad_rewards where org_id = current_org_id())
$$;

-- Ads a business may still watch for a reward in the rolling 24 hours.
-- 0 for Premium, or while the admin "rewarded_ads" switch is off.
create or replace function org_ad_rewards_left(p_org_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_org_id is null or org_is_premium(p_org_id) then 0
    when not coalesce((select enabled from platform_feature_flags where key = 'rewarded_ads'), true) then 0
    else greatest(0, 3 - (select count(*)::int from ad_rewards where org_id = p_org_id and granted_at > now() - interval '24 hours'))
  end
$$;

-- Called by the website (service role) after verifying Google's signature.
-- Idempotent by AdMob transaction id; the advisory lock keeps two
-- callbacks for one business from both passing the daily cap.
create or replace function grant_ad_reward(p_transaction_id text, p_org_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from organizations where id = p_org_id) then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtext('ad_reward:' || p_org_id::text));
  if exists (select 1 from ad_rewards where transaction_id = p_transaction_id) then
    return true;
  end if;
  if org_ad_rewards_left(p_org_id) <= 0 then
    return false;
  end if;
  insert into ad_rewards (transaction_id, org_id) values (p_transaction_id, p_org_id);
  return true;
end;
$$;

revoke all on function grant_ad_reward(text, uuid) from public, anon, authenticated;
revoke all on function org_ad_rewards_left(uuid) from public, anon;

create or replace function get_org_entitlements()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'org_id', p.org_id,
    'tier', case when org_is_premium(p.org_id) then 'premium' else 'free' end,
    'plan_key', s.plan_key,
    'status', s.status,
    'product_count', (select count(*) from products where org_id = p.org_id and archived_at is null),
    'sales_count', (select count(*) from sales where org_id = p.org_id),
    'expense_count', (select count(*) from expenses where org_id = p.org_id),
    'invoice_count', (select count(*) from customer_invoices where org_id = p.org_id),
    'product_limit', free_plan_limit('products'),
    'sales_limit', free_plan_limit('sales'),
    'expense_limit', free_plan_limit('expenses'),
    'invoice_limit', free_plan_limit('invoices'),
    'ad_rewards_left', org_ad_rewards_left(p.org_id)
  )
  from (select auth.uid() as uid) u
  left join profiles p on p.id = u.uid
  left join subscriptions s on s.org_id = p.org_id
$$;

-- Stays OFF until an admin turns it on (after AdMob verification is set up).
insert into platform_feature_flags (key, enabled, updated_by)
values ('rewarded_ads', false, 'migration')
on conflict (key) do nothing;
