-- Both drops are provably no-ops on actual access: each dropped policy's
-- condition is an exact duplicate (api_keys) or a strict subset
-- (organizations) of another PERMISSIVE policy already covering the same
-- command, which RLS ORs together — so removing the narrower/duplicate
-- one changes zero real access, only removes a redundant policy Postgres
-- was evaluating on every query.

-- api_keys_write_admin (cmd=ALL, same qual) already covers SELECT
-- identically to this policy.
drop policy if exists api_keys_select_admin on api_keys;

-- organizations_select_referral's condition ((id = current_org_id()) OR
-- (referred_by_org_id = current_org_id())) already includes this policy's
-- condition (id = current_org_id()) as one of its OR branches.
drop policy if exists organizations_select on organizations;
