-- ============================================================================
-- Inventra — Pay by QR code + live payments board
-- A customer can scan a QR code (at the till for the exact sale amount, or a
-- printed one at the counter) and pay by card, bank app, USSD or transfer
-- through Paystack checkout; the money settles to the shop's own bank like a
-- transfer into its account number. Those payments are stored with the
-- transfers in incoming_transfers (channel 'qr'), so the till, the live
-- Payments page and the totals see both the same way.
-- ============================================================================

alter table incoming_transfers
  add column if not exists channel text not null default 'transfer',
  add column if not exists payer_email text;
alter table incoming_transfers drop constraint if exists incoming_transfers_channel_check;
alter table incoming_transfers add constraint incoming_transfers_channel_check check (channel in ('transfer', 'qr'));

-- The unguessable code in a business's QR links (/p/<code>).
alter table storefronts add column if not exists pay_code text;
update storefronts set pay_code = encode(extensions.gen_random_bytes(9), 'hex') where pay_code is null;
alter table storefronts alter column pay_code set default encode(extensions.gen_random_bytes(9), 'hex');
alter table storefronts alter column pay_code set not null;
create unique index if not exists storefronts_pay_code_idx on storefronts (pay_code);

-- Live updates: the Payments page and the "money received" pop-up hear about
-- a new payment the moment it is saved (row-level security still applies:
-- members only receive their own business's payments).
do $$
begin
  alter publication supabase_realtime add table incoming_transfers;
exception
  when duplicate_object then null;
end $$;
