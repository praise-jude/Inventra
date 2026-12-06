-- ============================================================================
-- Inventra — Automatic debt reminders with a payment link
-- Every debtor gets an unguessable pay_token for a public "pay what you owe"
-- page (/pay/<token>). Online payments go through the shop's own Paystack
-- subaccount and are recorded as ordinary debtor_payments by the webhook
-- (apply_debtor_payment then lowers amount_owed as for a manual payment).
-- ============================================================================

alter table debtors
  add column if not exists pay_token text,
  add column if not exists last_reminded_at timestamptz,
  add column if not exists reminder_count int not null default 0,
  add column if not exists reminders_paused boolean not null default false;

update debtors set pay_token = encode(extensions.gen_random_bytes(18), 'hex') where pay_token is null;
alter table debtors alter column pay_token set default encode(extensions.gen_random_bytes(18), 'hex');
alter table debtors alter column pay_token set not null;
create unique index if not exists debtors_pay_token_idx on debtors (pay_token);

create table if not exists debt_reminder_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  auto_enabled boolean not null default false,
  every_days int not null default 7 check (every_days between 1 and 60),
  max_reminders int not null default 4 check (max_reminders between 1 and 20),
  updated_at timestamptz not null default now()
);

-- One row per online payment attempt, so a redelivered webhook never
-- records the same payment twice.
create table if not exists debt_online_payments (
  reference text primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  debtor_id uuid not null references debtors (id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'paid')),
  payer_email text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists debt_online_payments_debtor_idx on debt_online_payments (debtor_id, created_at desc);

create table if not exists debt_reminder_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  debtor_id uuid not null references debtors (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms', 'whatsapp_link')),
  automatic boolean not null default false,
  amount numeric(12,2) not null,
  sent_at timestamptz not null default now()
);
create index if not exists debt_reminder_log_debtor_idx on debt_reminder_log (debtor_id, sent_at desc);

alter table debt_reminder_settings enable row level security;
alter table debt_online_payments enable row level security;
alter table debt_reminder_log enable row level security;
drop policy if exists debt_reminder_settings_select on debt_reminder_settings;
create policy debt_reminder_settings_select on debt_reminder_settings for select using (org_id = (select current_org_id()));
drop policy if exists debt_online_payments_select on debt_online_payments;
create policy debt_online_payments_select on debt_online_payments for select using (org_id = (select current_org_id()));
drop policy if exists debt_reminder_log_select on debt_reminder_log;
create policy debt_reminder_log_select on debt_reminder_log for select using (org_id = (select current_org_id()));
revoke insert, update, delete on debt_reminder_settings, debt_online_payments, debt_reminder_log from anon, authenticated;
