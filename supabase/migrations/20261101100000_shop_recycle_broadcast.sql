-- Recycle bin for businesses, online shops, admin broadcast email and
-- win-back reminders. Additive except admin_org_activity(), which gains a
-- real sign-in date because profiles.last_active_at went stale.

-- ---------------------------------------------------------------------------
-- Recycle bin: "deleting" a business hides and locks it for 30 days; the
-- daily cron purges it after purge_at.
-- ---------------------------------------------------------------------------
alter table organizations
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by text,
  add column if not exists purge_at timestamptz,
  add column if not exists deleted_member_ids uuid[] not null default '{}';
create index if not exists organizations_purge_idx on organizations (purge_at) where deleted_at is not null;

drop function if exists admin_org_activity();
create function admin_org_activity()
returns table (
  org_id uuid,
  members bigint,
  suspended_members bigint,
  last_active_at timestamptz,
  last_sign_in_at timestamptz,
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
    (select max(u.last_sign_in_at) from profiles p join auth.users u on u.id = p.id where p.org_id = o.id),
    (select max(s.created_at) from sales s where s.org_id = o.id),
    (select count(*) from sales s where s.org_id = o.id),
    (select count(*) from products pr where pr.org_id = o.id and pr.archived_at is null)
  from organizations o;
$$;
revoke execute on function admin_org_activity() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Online shops
-- ---------------------------------------------------------------------------
create table if not exists storefronts (
  org_id uuid primary key references organizations(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  enabled boolean not null default false,
  display_name text not null,
  description text,
  whatsapp_phone text,
  delivery_note text,
  subaccount_code text,
  bank_name text,
  account_number_masked text,
  account_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists shop_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  reference text not null unique,
  customer_name text not null,
  customer_phone text not null,
  customer_email text,
  delivery_address text,
  note text,
  items jsonb not null,
  total numeric(14, 2) not null check (total > 0),
  platform_fee numeric(14, 2) not null default 0,
  payment_method text not null check (payment_method in ('paystack', 'whatsapp')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'fulfilled', 'cancelled')),
  sale_id uuid references sales(id) on delete set null,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists shop_orders_org_idx on shop_orders (org_id, created_at desc);

-- Marks an order paid exactly once and records it as a real sale, so stock,
-- reports and the cash figures all stay correct. The row lock makes the
-- webhook, the return page and a merchant's manual "Mark paid" safe to race.
create or replace function apply_shop_order(p_order_id uuid, p_payment_method payment_method)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o shop_orders%rowtype;
  v_sale uuid;
  v_item jsonb;
  v_wh uuid;
begin
  select * into o from shop_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found';
  end if;
  if o.status <> 'pending' then
    return o.sale_id;
  end if;

  insert into sales (org_id, walk_in_name, subtotal, discount_amount, tax_amount, total, notes)
  values (o.org_id, o.customer_name, o.total, 0, 0, o.total, 'Online shop order ' || o.reference)
  returning id into v_sale;

  insert into sale_payments (org_id, sale_id, method, amount)
  values (o.org_id, v_sale, p_payment_method, o.total);

  for v_item in select * from jsonb_array_elements(o.items) loop
    select warehouse_id into v_wh from products where id = (v_item->>'productId')::uuid and org_id = o.org_id;
    if found then
      insert into stock_movements (org_id, product_id, warehouse_id, type, qty_delta, unit_price, reason, sale_id, notes)
      values (
        o.org_id,
        (v_item->>'productId')::uuid,
        v_wh,
        'sale',
        -((v_item->>'quantity')::int),
        (v_item->>'unitPrice')::numeric,
        'Online shop order ' || o.reference,
        v_sale,
        'shop:' || o.id
      );
    end if;
  end loop;

  update shop_orders set status = 'paid', sale_id = v_sale, paid_at = now() where id = o.id;
  return v_sale;
end;
$$;
revoke execute on function apply_shop_order(uuid, payment_method) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin email: broadcasts, unsubscribes and win-back reminders
-- ---------------------------------------------------------------------------
create table if not exists email_opt_outs (
  email text primary key,
  created_at timestamptz not null default now()
);

create table if not exists admin_broadcasts (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null,
  audience text not null,
  subject text not null,
  body text not null,
  recipients integer not null default 0,
  failed integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists winback_emails (
  org_id uuid not null references organizations(id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (org_id, sent_at)
);

alter table storefronts enable row level security;
alter table shop_orders enable row level security;
alter table email_opt_outs enable row level security;
alter table admin_broadcasts enable row level security;
alter table winback_emails enable row level security;

-- Automatic emails to real customers stay OFF until an admin turns them on.
insert into platform_feature_flags (key, enabled, updated_by)
values ('winback_emails', false, 'migration')
on conflict (key) do nothing;
