-- API Platform: paid API plans, prepaid usage wallet, sandbox/live keys,
-- per-service usage metering, the data tables behind the 18 platform API
-- services (app/api/v1/[...path] via lib/api-platform/), and first-party
-- website/app analytics for the platform admin center.
--
-- Purely additive: new tables, new nullable/defaulted columns on api_keys,
-- api_key_requests and customers. The legacy /api/v1/{products,sales,
-- customers} routes and check_and_log_api_request() are untouched.

-- ---------------------------------------------------------------------------
-- Keys & request log
-- ---------------------------------------------------------------------------
alter table api_keys
  add column if not exists environment text not null default 'live'
  check (environment in ('live', 'test'));

alter table api_key_requests
  add column if not exists org_id uuid references organizations(id) on delete cascade,
  add column if not exists service text,
  add column if not exists environment text,
  add column if not exists latency_ms integer;

create index if not exists api_key_requests_org_created_idx
  on api_key_requests (org_id, created_at desc) where org_id is not null;

-- ---------------------------------------------------------------------------
-- Billing: one API account per org (plan + prepaid wallet)
-- ---------------------------------------------------------------------------
create table if not exists api_accounts (
  org_id uuid primary key references organizations(id) on delete cascade,
  plan_key text not null default 'free',
  status text not null default 'active' check (status in ('active', 'past_due', 'cancelled')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  auto_renew boolean not null default true,
  authorization_code text,
  card_brand text,
  card_last4 text,
  billing_email text,
  failed_renewals integer not null default 0,
  wallet_balance numeric(14, 2) not null default 0 check (wallet_balance >= 0),
  low_balance_alert numeric(14, 2) not null default 1000,
  suspended_at timestamptz,
  suspended_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists api_wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  amount numeric(14, 2) not null,
  balance_after numeric(14, 2) not null,
  kind text not null check (kind in ('topup', 'usage', 'admin_credit', 'admin_debit', 'refund')),
  service text,
  description text,
  reference text unique,
  created_at timestamptz not null default now()
);
create index if not exists api_wallet_transactions_org_idx on api_wallet_transactions (org_id, created_at desc);

-- Pending/settled Paystack checkouts for API plans and wallet top-ups.
create table if not exists api_payments (
  reference text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('plan', 'topup', 'renewal')),
  plan_key text,
  amount numeric(14, 2) not null,
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  created_by uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists api_payments_org_idx on api_payments (org_id, created_at desc);
create index if not exists api_payments_status_idx on api_payments (status, paid_at desc);

create table if not exists api_usage_monthly (
  org_id uuid not null references organizations(id) on delete cascade,
  month date not null,
  environment text not null,
  service text not null,
  calls bigint not null default 0,
  primary key (org_id, month, environment, service)
);

-- ---------------------------------------------------------------------------
-- Gateway metering: rate limit + monthly quota + request log, atomically.
-- Same advisory-lock approach as check_and_log_api_request() (see
-- 20260720142526_add_atomic_api_rate_limit_check) — a separate count-then-
-- insert from the app races under concurrent requests. Locks per org+env so
-- the org-wide monthly quota is serialized too.
-- ---------------------------------------------------------------------------
create or replace function api_gateway_meter(
  p_api_key_id uuid,
  p_org_id uuid,
  p_environment text,
  p_service text,
  p_method text,
  p_path text,
  p_window_seconds integer,
  p_max_requests integer,
  p_monthly_quota bigint
) returns table (result text, request_id uuid, used bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent int;
  v_used bigint;
  v_month date := date_trunc('month', now())::date;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_org_id::text || ':' || p_environment));

  select count(*) into v_recent
  from api_key_requests
  where api_key_id = p_api_key_id
    and created_at > now() - make_interval(secs => p_window_seconds);
  if v_recent >= p_max_requests then
    return query select 'rate_limited'::text, null::uuid, 0::bigint;
    return;
  end if;

  select coalesce(sum(calls), 0) into v_used
  from api_usage_monthly
  where org_id = p_org_id and month = v_month and environment = p_environment;
  if p_monthly_quota is not null and v_used >= p_monthly_quota then
    return query select 'quota_exceeded'::text, null::uuid, v_used;
    return;
  end if;

  insert into api_key_requests (api_key_id, org_id, service, environment, method, path)
  values (p_api_key_id, p_org_id, p_service, p_environment, p_method, p_path)
  returning id into v_id;

  insert into api_usage_monthly (org_id, month, environment, service, calls)
  values (p_org_id, v_month, p_environment, p_service, 1)
  on conflict (org_id, month, environment, service)
  do update set calls = api_usage_monthly.calls + 1;

  return query select 'ok'::text, v_id, v_used + 1;
end;
$$;

-- Atomic wallet debit: returns the new balance, or null when the balance is
-- insufficient (nothing is written in that case). Idempotent on reference.
create or replace function api_wallet_debit(
  p_org_id uuid,
  p_amount numeric,
  p_service text,
  p_description text,
  p_reference text
) returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
begin
  if p_amount <= 0 then
    raise exception 'Debit amount must be positive';
  end if;

  insert into api_accounts (org_id) values (p_org_id) on conflict (org_id) do nothing;
  select wallet_balance into v_balance from api_accounts where org_id = p_org_id for update;

  if p_reference is not null and exists (select 1 from api_wallet_transactions where reference = p_reference) then
    return v_balance;
  end if;
  if v_balance < p_amount then
    return null;
  end if;

  update api_accounts set wallet_balance = wallet_balance - p_amount, updated_at = now()
  where org_id = p_org_id returning wallet_balance into v_balance;

  insert into api_wallet_transactions (org_id, amount, balance_after, kind, service, description, reference)
  values (p_org_id, -p_amount, v_balance, 'usage', p_service, p_description, p_reference);
  return v_balance;
end;
$$;

-- Atomic wallet credit (top-ups, refunds, admin credits). Idempotent on
-- reference: a second call with the same reference is a no-op returning null.
create or replace function api_wallet_credit(
  p_org_id uuid,
  p_amount numeric,
  p_kind text,
  p_description text,
  p_reference text
) returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
begin
  if p_amount = 0 then
    raise exception 'Amount must be non-zero';
  end if;

  insert into api_accounts (org_id) values (p_org_id) on conflict (org_id) do nothing;
  select wallet_balance into v_balance from api_accounts where org_id = p_org_id for update;

  if p_reference is not null and exists (select 1 from api_wallet_transactions where reference = p_reference) then
    return null;
  end if;
  if v_balance + p_amount < 0 then
    raise exception 'Wallet balance cannot go below zero';
  end if;

  update api_accounts set wallet_balance = wallet_balance + p_amount, updated_at = now()
  where org_id = p_org_id returning wallet_balance into v_balance;

  insert into api_wallet_transactions (org_id, amount, balance_after, kind, description, reference)
  values (p_org_id, p_amount, v_balance, p_kind, p_description, p_reference);
  return v_balance;
end;
$$;

-- ---------------------------------------------------------------------------
-- Service data. Every table carries `environment` so sandbox (test-key)
-- data never mixes with live data.
-- ---------------------------------------------------------------------------

-- Analytics
create table if not exists api_events (
  id bigserial primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  name text not null,
  distinct_id text,
  properties jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists api_events_org_time_idx on api_events (org_id, environment, occurred_at desc);
create index if not exists api_events_org_name_idx on api_events (org_id, environment, name, occurred_at desc);

-- Loyalty
create table if not exists loyalty_settings (
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  points_per_unit numeric not null default 1,
  spend_unit numeric not null default 100,
  point_value numeric not null default 1,
  min_redeem_points integer not null default 100,
  tiers jsonb not null default '[{"name":"Bronze","minPoints":0},{"name":"Silver","minPoints":2000},{"name":"Gold","minPoints":10000},{"name":"Platinum","minPoints":50000}]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (org_id, environment)
);

create table if not exists loyalty_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  external_id text,
  name text,
  email text,
  phone text,
  points_balance integer not null default 0 check (points_balance >= 0),
  lifetime_points integer not null default 0,
  tier text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, environment, external_id)
);
create index if not exists loyalty_members_org_idx on loyalty_members (org_id, environment, created_at desc);

create table if not exists loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  member_id uuid not null references loyalty_members(id) on delete cascade,
  type text not null check (type in ('earn', 'redeem', 'adjust', 'reverse')),
  points integer not null,
  balance_after integer not null,
  amount numeric,
  reference text,
  description text,
  created_at timestamptz not null default now()
);
create unique index if not exists loyalty_transactions_ref_idx
  on loyalty_transactions (org_id, environment, reference, type) where reference is not null;
create index if not exists loyalty_transactions_member_idx on loyalty_transactions (member_id, created_at desc);

-- Points movement with a row lock on the member, so concurrent redeems can
-- never take the balance below zero. Returns the new balance, or raises.
create or replace function loyalty_apply(
  p_member_id uuid,
  p_type text,
  p_points integer,
  p_amount numeric,
  p_reference text,
  p_description text,
  p_tiers jsonb
) returns table (balance integer, lifetime integer, tier text, transaction_id uuid, duplicate boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  m loyalty_members%rowtype;
  v_delta integer;
  v_tier text;
  v_txn uuid;
begin
  select * into m from loyalty_members where id = p_member_id for update;
  if not found then
    raise exception 'member_not_found';
  end if;

  if p_reference is not null then
    select id into v_txn from loyalty_transactions
    where org_id = m.org_id and environment = m.environment and reference = p_reference and type = p_type;
    if v_txn is not null then
      return query select m.points_balance, m.lifetime_points, m.tier, v_txn, true;
      return;
    end if;
  end if;

  v_delta := case when p_type = 'redeem' then -abs(p_points) else p_points end;
  if m.points_balance + v_delta < 0 then
    raise exception 'insufficient_points';
  end if;

  m.points_balance := m.points_balance + v_delta;
  if p_type = 'earn' then
    m.lifetime_points := m.lifetime_points + p_points;
  end if;

  select t->>'name' into v_tier
  from jsonb_array_elements(p_tiers) t
  where (t->>'minPoints')::int <= m.lifetime_points
  order by (t->>'minPoints')::int desc
  limit 1;

  update loyalty_members
     set points_balance = m.points_balance, lifetime_points = m.lifetime_points, tier = v_tier, updated_at = now()
   where id = p_member_id;

  insert into loyalty_transactions (org_id, environment, member_id, type, points, balance_after, amount, reference, description)
  values (m.org_id, m.environment, p_member_id, p_type, v_delta, m.points_balance, p_amount, p_reference, p_description)
  returning id into v_txn;

  return query select m.points_balance, m.lifetime_points, v_tier, v_txn, false;
end;
$$;

-- CRM (contacts are the existing `customers` table)
alter table customers
  add column if not exists company text,
  add column if not exists tags text[] not null default '{}',
  add column if not exists notes text;

create table if not exists crm_activities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  type text not null check (type in ('note', 'call', 'email', 'meeting', 'task')),
  subject text,
  body text,
  due_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists crm_activities_customer_idx on crm_activities (customer_id, created_at desc);
create index if not exists crm_activities_org_idx on crm_activities (org_id, created_at desc);

-- Fraud detection
create table if not exists fraud_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  reference text,
  amount numeric,
  currency text,
  email text,
  phone text,
  ip text,
  device_id text,
  card_bin text,
  score integer not null,
  decision text not null check (decision in ('approve', 'review', 'decline')),
  reasons jsonb not null default '[]'::jsonb,
  outcome text check (outcome in ('fraud', 'legit')),
  created_at timestamptz not null default now()
);
create index if not exists fraud_checks_org_time_idx on fraud_checks (org_id, environment, created_at desc);
create index if not exists fraud_checks_email_idx on fraud_checks (org_id, environment, email, created_at desc) where email is not null;
create index if not exists fraud_checks_ip_idx on fraud_checks (org_id, environment, ip, created_at desc) where ip is not null;
create index if not exists fraud_checks_device_idx on fraud_checks (org_id, environment, device_id, created_at desc) where device_id is not null;

create table if not exists fraud_list_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  list text not null check (list in ('block', 'allow')),
  type text not null check (type in ('email', 'ip', 'device', 'phone', 'card_bin', 'email_domain')),
  value text not null,
  reason text,
  created_at timestamptz not null default now(),
  unique (org_id, environment, type, value)
);

-- Documents & storage (files live in the private `api-files` bucket)
create table if not exists api_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  kind text not null check (kind in ('document', 'object')),
  bucket text,
  object_key text,
  name text not null,
  folder text not null default '/',
  mime_type text,
  size_bytes bigint not null default 0,
  storage_path text not null,
  tags text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  document_id uuid,
  checksum text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists api_files_org_idx on api_files (org_id, environment, kind, created_at desc) where deleted_at is null;
create index if not exists api_files_doc_idx on api_files (document_id, version desc);
create unique index if not exists api_files_object_key_idx
  on api_files (org_id, environment, bucket, object_key) where kind = 'object' and deleted_at is null;

insert into storage.buckets (id, name, public, file_size_limit)
values ('api-files', 'api-files', false, 52428800)
on conflict (id) do nothing;

-- Chatbot
create table if not exists chatbot_settings (
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  bot_name text not null default 'Assistant',
  business_name text,
  tone text not null default 'friendly',
  instructions text,
  include_products boolean not null default true,
  handoff_message text not null default 'Let me connect you with a member of our team.',
  updated_at timestamptz not null default now(),
  primary key (org_id, environment)
);

create table if not exists chatbot_knowledge (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  question text not null,
  answer text not null,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists chatbot_knowledge_org_idx on chatbot_knowledge (org_id, environment);

create table if not exists chatbot_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  conversation_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  needs_human boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists chatbot_messages_conv_idx on chatbot_messages (org_id, environment, conversation_id, created_at);

-- Notifications (SMS / email / OTP)
create table if not exists notification_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  channel text not null check (channel in ('sms', 'email')),
  recipient text not null,
  subject text,
  status text not null check (status in ('sent', 'failed', 'simulated')),
  provider text,
  provider_message_id text,
  segments integer not null default 1,
  cost numeric(14, 2) not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists notification_messages_org_idx on notification_messages (org_id, environment, created_at desc);

create table if not exists notification_otps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  recipient text not null,
  code_hash text not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  expires_at timestamptz not null,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notification_otps_org_idx on notification_otps (org_id, environment, created_at desc);

-- Identity verification (only masked identifiers and match results are kept)
create table if not exists kyc_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  check_type text not null,
  id_masked text,
  status text not null check (status in ('verified', 'mismatch', 'not_found', 'error')),
  match jsonb not null default '{}'::jsonb,
  cost numeric(14, 2) not null default 0,
  reference text,
  created_at timestamptz not null default now()
);
create index if not exists kyc_checks_org_idx on kyc_checks (org_id, environment, created_at desc);

-- Shipping
create table if not exists shipments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  provider text not null,
  provider_order_id text,
  courier text,
  tracking_url text,
  status text not null default 'pending',
  rate_amount numeric(14, 2),
  charged_amount numeric(14, 2),
  ship_from jsonb,
  ship_to jsonb,
  reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shipments_org_idx on shipments (org_id, environment, created_at desc);

-- Payments (merchant collections via Paystack subaccounts / split payments)
create table if not exists payment_subaccounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  subaccount_code text not null,
  business_name text not null,
  bank_code text,
  bank_name text,
  account_number_masked text,
  account_name text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (environment, subaccount_code)
);

create table if not exists api_payment_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  reference text not null unique,
  amount numeric(14, 2) not null,
  currency text not null default 'NGN',
  email text not null,
  subaccount_code text,
  platform_fee numeric(14, 2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'success', 'failed', 'abandoned')),
  channel text,
  authorization_url text,
  metadata jsonb not null default '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists api_payment_transactions_org_idx on api_payment_transactions (org_id, environment, created_at desc);

-- Marketplace orders imported from external channels
create table if not exists marketplace_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  channel text not null,
  external_order_id text not null,
  status text not null default 'open' check (status in ('open', 'cancelled')),
  customer jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb,
  total numeric(14, 2),
  currency text not null default 'NGN',
  stock_applied boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, environment, channel, external_order_id)
);

-- ---------------------------------------------------------------------------
-- Platform admin analytics (first-party, no raw IPs stored)
-- ---------------------------------------------------------------------------
create table if not exists site_visits (
  id bigserial primary key,
  visitor_id text not null,
  session_id text,
  user_id uuid,
  path text not null,
  referrer text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  country text,
  region text,
  city text,
  device text,
  browser text,
  os text,
  created_at timestamptz not null default now()
);
create index if not exists site_visits_created_idx on site_visits (created_at desc);
create index if not exists site_visits_visitor_idx on site_visits (visitor_id, created_at desc);
create index if not exists site_visits_user_idx on site_visits (user_id, created_at desc) where user_id is not null;

create table if not exists app_installs (
  install_id text primary key,
  platform text not null,
  app_version text,
  device_model text,
  os_version text,
  user_id uuid,
  country text,
  region text,
  city text,
  open_count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists app_installs_first_seen_idx on app_installs (first_seen_at desc);
create index if not exists app_installs_user_idx on app_installs (user_id) where user_id is not null;

create table if not exists app_download_events (
  id bigserial primary key,
  platform text not null,
  country text,
  region text,
  city text,
  created_at timestamptz not null default now()
);
create index if not exists app_download_events_created_idx on app_download_events (created_at desc);

-- ---------------------------------------------------------------------------
-- RLS: every new table is service-role only from the app's point of view
-- (gateway + server actions use createAdminClient after their own auth
-- checks). Org members get read access to their own billing/usage rows.
-- ---------------------------------------------------------------------------
alter table api_accounts enable row level security;
alter table api_wallet_transactions enable row level security;
alter table api_payments enable row level security;
alter table api_usage_monthly enable row level security;
alter table api_events enable row level security;
alter table loyalty_settings enable row level security;
alter table loyalty_members enable row level security;
alter table loyalty_transactions enable row level security;
alter table crm_activities enable row level security;
alter table fraud_checks enable row level security;
alter table fraud_list_entries enable row level security;
alter table api_files enable row level security;
alter table chatbot_settings enable row level security;
alter table chatbot_knowledge enable row level security;
alter table chatbot_messages enable row level security;
alter table notification_messages enable row level security;
alter table notification_otps enable row level security;
alter table kyc_checks enable row level security;
alter table shipments enable row level security;
alter table payment_subaccounts enable row level security;
alter table api_payment_transactions enable row level security;
alter table marketplace_orders enable row level security;
alter table site_visits enable row level security;
alter table app_installs enable row level security;
alter table app_download_events enable row level security;

create policy api_accounts_select_own on api_accounts for select to authenticated
  using (org_id = (select current_org_id()));
create policy api_wallet_transactions_select_own on api_wallet_transactions for select to authenticated
  using (org_id = (select current_org_id()));
create policy api_usage_monthly_select_own on api_usage_monthly for select to authenticated
  using (org_id = (select current_org_id()));

revoke execute on function api_gateway_meter(uuid, uuid, text, text, text, text, integer, integer, bigint) from public, anon, authenticated;
revoke execute on function api_wallet_debit(uuid, numeric, text, text, text) from public, anon, authenticated;
revoke execute on function api_wallet_credit(uuid, numeric, text, text, text) from public, anon, authenticated;
revoke execute on function loyalty_apply(uuid, text, integer, numeric, text, text, jsonb) from public, anon, authenticated;
