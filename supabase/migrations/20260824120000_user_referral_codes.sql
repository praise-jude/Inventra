-- ============================================================================
-- Per-user referral codes — every profile (not just the org) gets its own
-- unique, auto-generated code, so a signup driven by a specific team
-- member's link can be attributed to that person, not just the org as a
-- whole. Additive to the existing org-level system
-- (20260723150000_add_referral_codes.sql): referred_by_org_id keeps working
-- exactly as before, referred_by_profile_id is new and nullable so old
-- org-level codes already shared via ReferralCard keep resolving (just
-- without per-person attribution, since that code was never tied to one
-- member). Track-only, same as the org-level version: no reward mechanics.
-- ============================================================================

alter table profiles add column referral_code text;
alter table organizations add column referred_by_profile_id uuid references profiles (id) on delete set null;

-- Same alphabet/shape as generate_referral_code() (excludes 0/O/1/I/L), kept
-- as a separate function because it checks uniqueness against a different
-- table.
create or replace function generate_profile_referral_code() returns text
language plpgsql set search_path = public as $$
declare
  v_code text;
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_exists boolean;
begin
  loop
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(v_alphabet, (floor(random() * length(v_alphabet)) + 1)::int, 1);
    end loop;
    select exists(select 1 from profiles where referral_code = v_code) into v_exists;
    exit when not v_exists;
  end loop;
  return v_code;
end;
$$;

update profiles set referral_code = generate_profile_referral_code() where referral_code is null;

alter table profiles alter column referral_code set not null;
create unique index profiles_referral_code_key on profiles (referral_code);
create index organizations_referred_by_profile_id_idx on organizations (referred_by_profile_id) where referred_by_profile_id is not null;

-- Extends handle_new_user() to generate a referral_code for every new
-- profile (all three signup paths: invited, branch-code, and org-founding)
-- and to resolve referred_by_profile_id/referred_by_org_id from an optional
-- referral_code in signup metadata by looking it up against profiles first
-- (new per-user codes) and falling back to organizations (old org-level
-- codes, so links already shared via ReferralCard keep working — those
-- just can't be attributed to one member, so referred_by_profile_id stays
-- null for that path). Full body carried over unchanged from
-- 20260803200000_branch_code_signup.sql plus these additions, per that
-- migration's own lesson about copying the CURRENT function body exactly.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_org_id uuid;
  v_full_name text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '');
  v_first_name text := coalesce(
    new.raw_user_meta_data ->> 'first_name',
    new.raw_user_meta_data ->> 'given_name',
    nullif(split_part(v_full_name, ' ', 1), ''),
    'New'
  );
  v_last_name text := coalesce(
    new.raw_user_meta_data ->> 'last_name',
    new.raw_user_meta_data ->> 'family_name',
    nullif(trim(substring(v_full_name from length(split_part(v_full_name, ' ', 1)) + 1)), ''),
    'User'
  );
  v_referred_by_org_id uuid;
  v_referred_by_profile_id uuid;
  v_branch_id uuid;
  v_branch_org_id uuid;
begin
  if new.raw_user_meta_data ? 'org_id' then
    if new.invited_at is null then
      return new;
    end if;
    if exists (select 1 from profiles where id = new.id) then
      return new;
    end if;
    v_org_id := (new.raw_user_meta_data ->> 'org_id')::uuid;
    insert into profiles (id, org_id, first_name, last_name, email, role, status, branch_id, invited_by, invited_by_role, referral_code)
    values (
      new.id, v_org_id, v_first_name, v_last_name, new.email,
      coalesce((new.raw_user_meta_data ->> 'role')::user_role, 'cashier'),
      'invited',
      nullif(new.raw_user_meta_data ->> 'branch_id', '')::uuid,
      nullif(new.raw_user_meta_data ->> 'invited_by', '')::uuid,
      nullif(new.raw_user_meta_data ->> 'invited_by_role', '')::user_role,
      generate_profile_referral_code()
    );

  elsif new.raw_user_meta_data ? 'branch_code' and trim(new.raw_user_meta_data ->> 'branch_code') <> '' then
    select id, org_id into v_branch_id, v_branch_org_id
    from warehouses
    where branch_code = upper(trim(new.raw_user_meta_data ->> 'branch_code'))
      and (branch_code_expires_at is null or branch_code_expires_at > now());
    if v_branch_id is null then
      raise exception 'Invalid or expired branch code.';
    end if;

    insert into profiles (
      id, org_id, branch_id, first_name, last_name, email, role, status, referral_code,
      terms_accepted, terms_version, terms_accepted_at, terms_accepted_ip
    )
    values (
      new.id, v_branch_org_id, v_branch_id, v_first_name, v_last_name, new.email, 'manager', 'active', generate_profile_referral_code(),
      coalesce((new.raw_user_meta_data ->> 'terms_accepted')::boolean, false),
      new.raw_user_meta_data ->> 'terms_version',
      case when (new.raw_user_meta_data ->> 'terms_accepted')::boolean is true then now() else null end,
      new.raw_user_meta_data ->> 'terms_accepted_ip'
    );

  else
    if new.raw_user_meta_data ? 'referral_code' and trim(new.raw_user_meta_data ->> 'referral_code') <> '' then
      select id, org_id into v_referred_by_profile_id, v_referred_by_org_id
      from profiles
      where referral_code = upper(trim(new.raw_user_meta_data ->> 'referral_code'));

      if v_referred_by_org_id is null then
        select id into v_referred_by_org_id
        from organizations
        where referral_code = upper(trim(new.raw_user_meta_data ->> 'referral_code'));
      end if;
    end if;

    insert into organizations (name, business_email, country, state, currency, timezone, referral_code, referred_by_org_id, referred_by_profile_id)
    values (
      coalesce(new.raw_user_meta_data ->> 'business_name', v_first_name || '''s Workspace'),
      new.raw_user_meta_data ->> 'business_email',
      new.raw_user_meta_data ->> 'country',
      new.raw_user_meta_data ->> 'state',
      coalesce(new.raw_user_meta_data ->> 'currency', 'USD'),
      coalesce(new.raw_user_meta_data ->> 'timezone', 'America/New_York'),
      generate_referral_code(),
      v_referred_by_org_id,
      v_referred_by_profile_id
    )
    returning id into v_org_id;

    insert into profiles (
      id, org_id, first_name, last_name, email, role, status, referral_code,
      terms_accepted, terms_version, terms_accepted_at, terms_accepted_ip
    )
    values (
      new.id, v_org_id, v_first_name, v_last_name, new.email, 'owner', 'active', generate_profile_referral_code(),
      coalesce((new.raw_user_meta_data ->> 'terms_accepted')::boolean, false),
      new.raw_user_meta_data ->> 'terms_version',
      case when (new.raw_user_meta_data ->> 'terms_accepted')::boolean is true then now() else null end,
      new.raw_user_meta_data ->> 'terms_accepted_ip'
    );

    insert into notification_settings (org_id) values (v_org_id);
    insert into print_settings (org_id) values (v_org_id);
    insert into approval_settings (org_id) values (v_org_id);

    insert into integrations (org_id, provider)
    values (v_org_id, 'stripe'), (v_org_id, 'paystack'), (v_org_id, 'quickbooks'),
           (v_org_id, 'slack'), (v_org_id, 'google_drive'), (v_org_id, 'webhooks'),
           (v_org_id, 'pos_online'), (v_org_id, 'pos_offline'), (v_org_id, 'receipt_printing');

    insert into subscriptions (org_id, status, plan_key, currency)
    values (v_org_id, 'active', 'free', 'NGN');
  end if;
  return new;
end;
$function$;
