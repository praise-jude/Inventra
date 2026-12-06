-- API expansion: bill payments, customer-connected provider accounts,
-- WhatsApp/push/voice message logging, and asynchronous identity checks.

-- Bill payments. reference is the customer's idempotency key: a retried
-- purchase returns the first transaction instead of buying twice.
create table if not exists bill_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  environment text not null,
  reference text not null,
  category text not null,
  service_id text not null,
  variation_code text,
  customer_id text not null,
  phone text,
  quantity integer not null default 1,
  face_amount numeric(14, 2) not null,
  fee numeric(14, 2) not null default 0,
  charged_amount numeric(14, 2) not null default 0,
  provider text not null,
  provider_request_id text not null,
  provider_transaction_id text,
  status text not null default 'processing' check (status in ('processing', 'pending', 'success', 'failed')),
  token text,
  units text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists bill_transactions_reference_idx on bill_transactions (org_id, environment, reference);
create index if not exists bill_transactions_org_idx on bill_transactions (org_id, environment, created_at desc);
create index if not exists bill_transactions_open_idx on bill_transactions (status, created_at) where status in ('processing', 'pending');
alter table bill_transactions enable row level security;

-- Accounts customers connect themselves (WhatsApp, Google Maps, Cloudinary,
-- Firebase). credentials is AES-256-GCM ciphertext, never returned by the API.
create table if not exists api_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  provider text not null,
  credentials text not null,
  hint text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider)
);
alter table api_connections enable row level security;

alter table notification_messages drop constraint if exists notification_messages_channel_check;
alter table notification_messages add constraint notification_messages_channel_check
  check (channel in ('sms', 'email', 'voice', 'whatsapp', 'push'));

-- International ID checks finish later, through a provider webhook.
alter table kyc_checks add column if not exists provider_job_id text;
alter table kyc_checks drop constraint if exists kyc_checks_status_check;
alter table kyc_checks add constraint kyc_checks_status_check
  check (status in ('pending', 'verified', 'mismatch', 'not_found', 'error'));
create unique index if not exists kyc_checks_job_idx on kyc_checks (provider_job_id) where provider_job_id is not null;
