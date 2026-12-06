-- ============================================================================
-- Inventra — Owner's daily report and instant theft alerts
-- Alerts are raised by the database itself, so sales voided or discounted
-- from the mobile app are caught the same as on the web. Each alert row is
-- queued in owner_alerts and the site is pinged (pg_net) to send it at once;
-- the nightly report cron also sends anything still unsent.
-- ============================================================================

create extension if not exists pg_net with schema extensions;

create table if not exists owner_alert_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  daily_report boolean not null default true,
  instant_alerts boolean not null default true,
  alert_phone text,
  discount_alert_pct numeric(5,2) not null default 20 check (discount_alert_pct between 1 and 100),
  updated_at timestamptz not null default now()
);

-- No foreign key on org_id on purpose: rows are written by triggers that can
-- run while a business is being deleted, and a failed FK check there would
-- block the deletion.
create table if not exists owner_alerts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  kind text not null check (kind in ('sale_voided', 'big_discount', 'cash_mismatch')),
  actor_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists owner_alerts_unsent_idx on owner_alerts (created_at) where sent_at is null;
create index if not exists owner_alerts_org_idx on owner_alerts (org_id, created_at desc);

alter table owner_alert_settings enable row level security;
alter table owner_alerts enable row level security;
drop policy if exists owner_alert_settings_select on owner_alert_settings;
create policy owner_alert_settings_select on owner_alert_settings for select using (org_id = (select current_org_id()));
drop policy if exists owner_alerts_select on owner_alerts;
create policy owner_alerts_select on owner_alerts for select using (org_id = (select current_org_id()) and (select is_org_admin()));
revoke insert, update, delete on owner_alert_settings, owner_alerts from anon, authenticated;

-- Queue an alert and ping the sender. Never raises: an alert must never stop
-- a sale, a void or a cash-up from saving.
create or replace function queue_owner_alert(p_org uuid, p_kind text, p_details jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not exists (select 1 from organizations where id = p_org) then
    return;
  end if;
  if exists (select 1 from owner_alert_settings where org_id = p_org and not instant_alerts) then
    return;
  end if;
  insert into owner_alerts (org_id, kind, actor_id, details) values (p_org, p_kind, auth.uid(), p_details);
  begin
    perform net.http_post(
      url := 'https://www.royalinventra.com.ng/api/alerts/dispatch',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then
    null; -- the nightly run sends it instead
  end;
exception when others then
  raise warning 'queue_owner_alert failed: %', sqlerrm;
end;
$$;
revoke execute on function queue_owner_alert(uuid, text, jsonb) from public, anon, authenticated;

create or replace function trg_alert_sale_voided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform queue_owner_alert(old.org_id, 'sale_voided', jsonb_build_object(
    'sale_id', old.id, 'total', old.total, 'sold_at', old.created_at, 'sold_by', old.created_by, 'notes', old.notes));
  return old;
end;
$$;
drop trigger if exists alert_sale_voided on sales;
create trigger alert_sale_voided after delete on sales for each row execute function trg_alert_sale_voided();

create or replace function trg_alert_big_discount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pct numeric;
  v_limit numeric;
begin
  if new.subtotal <= 0 or new.discount_amount <= 0 then
    return new;
  end if;
  v_pct := round(new.discount_amount / new.subtotal * 100, 1);
  select coalesce((select discount_alert_pct from owner_alert_settings where org_id = new.org_id), 20) into v_limit;
  if v_pct >= v_limit then
    perform queue_owner_alert(new.org_id, 'big_discount', jsonb_build_object(
      'sale_id', new.id, 'subtotal', new.subtotal, 'discount', new.discount_amount, 'pct', v_pct, 'total', new.total, 'sold_by', new.created_by));
  end if;
  return new;
end;
$$;
drop trigger if exists alert_big_discount on sales;
create trigger alert_big_discount after insert on sales for each row execute function trg_alert_big_discount();

create or replace function trg_alert_cash_mismatch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'closed' and coalesce(old.status, '') <> 'closed' and coalesce(new.difference, 0) <> 0 then
    perform queue_owner_alert(new.org_id, 'cash_mismatch', jsonb_build_object(
      'register_id', new.id, 'warehouse_id', new.warehouse_id, 'business_date', new.business_date,
      'expected', new.expected_closing_balance, 'counted', new.actual_cash_count, 'difference', new.difference, 'closed_by', new.closed_by));
  end if;
  return new;
end;
$$;
drop trigger if exists alert_cash_mismatch on daily_cash_registers;
create trigger alert_cash_mismatch after update on daily_cash_registers for each row execute function trg_alert_cash_mismatch();

revoke execute on function trg_alert_sale_voided() from public, anon, authenticated;
revoke execute on function trg_alert_big_discount() from public, anon, authenticated;
revoke execute on function trg_alert_cash_mismatch() from public, anon, authenticated;
