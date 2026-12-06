-- ============================================================================
-- Inventra — Automatic bank-transfer confirmation
-- Each business gets its own Paystack dedicated account number (settling to
-- the bank it connected on the Online Shop page). Paystack tells us about
-- every transfer into it (webhook, signature-checked); the till waits for a
-- transfer of the exact sale amount and records the sale once it arrives.
-- All writes go through the service role (webhook / server actions); members
-- of the business can only read their own rows.
-- ============================================================================

create table if not exists transfer_accounts (
  org_id uuid primary key references organizations (id) on delete cascade,
  paystack_customer_code text not null,
  dedicated_account_id bigint,
  account_number text not null,
  account_name text not null,
  bank_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists transfer_accounts_customer_idx on transfer_accounts (paystack_customer_code);
create unique index if not exists transfer_accounts_number_idx on transfer_accounts (account_number);

-- A till waiting for "₦X by transfer".
create table if not exists transfer_waits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'waiting' check (status in ('waiting', 'received', 'cancelled')),
  transfer_id uuid,
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists transfer_waits_match_idx on transfer_waits (org_id, amount, created_at) where status = 'waiting';

-- Every transfer Paystack reported into a business's account.
create table if not exists incoming_transfers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  paystack_reference text not null unique,
  amount numeric(12,2) not null,
  sender_name text,
  sender_bank text,
  sender_account text,
  narration text,
  received_at timestamptz not null default now(),
  wait_id uuid references transfer_waits (id) on delete set null,
  sale_id uuid references sales (id) on delete set null
);
create index if not exists incoming_transfers_org_idx on incoming_transfers (org_id, received_at desc);
create index if not exists incoming_transfers_unclaimed_idx on incoming_transfers (org_id, amount, received_at) where wait_id is null and sale_id is null;

alter table transfer_waits
  drop constraint if exists transfer_waits_transfer_fk,
  add constraint transfer_waits_transfer_fk foreign key (transfer_id) references incoming_transfers (id) on delete set null;

alter table transfer_accounts enable row level security;
alter table transfer_waits enable row level security;
alter table incoming_transfers enable row level security;

drop policy if exists transfer_accounts_select on transfer_accounts;
create policy transfer_accounts_select on transfer_accounts for select using (org_id = (select current_org_id()));
drop policy if exists transfer_waits_select on transfer_waits;
create policy transfer_waits_select on transfer_waits for select using (org_id = (select current_org_id()));
drop policy if exists incoming_transfers_select on incoming_transfers;
create policy incoming_transfers_select on incoming_transfers for select using (org_id = (select current_org_id()));

revoke insert, update, delete on transfer_accounts, transfer_waits, incoming_transfers from anon, authenticated;
