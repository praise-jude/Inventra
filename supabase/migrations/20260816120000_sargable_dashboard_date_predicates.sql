-- get_kpis() and get_daily_product_profit() wrapped created_at in ::date
-- or date_trunc() inside WHERE, which prevents index range-seeks (Postgres
-- must evaluate the cast for every row the org_id+type index narrows down
-- to, rather than seeking directly to the date range). Invisible at
-- today's row counts, but stock_movements only grows — rewritten to
-- equivalent range comparisons on the raw column, same rows match either
-- way, now sargable (verified via EXPLAIN ANALYZE: created_at moved from
-- a post-scan Filter into the Index Cond itself).

create or replace function get_kpis() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'total_products', (select count(*) from products where org_id = current_org_id() and archived_at is null),
    'low_stock_count', (select count(*) from products where org_id = current_org_id() and archived_at is null and status = 'low_stock'),
    'out_of_stock_count', (select count(*) from products where org_id = current_org_id() and archived_at is null and status = 'out_of_stock'),
    'active_suppliers', (select count(*) from suppliers where org_id = current_org_id()),
    'today_revenue', (
      select coalesce(sum(-qty_delta * unit_price), 0) from stock_movements
      where org_id = current_org_id() and type = 'sale'
        and created_at >= current_date and created_at < current_date + 1
    ),
    'yesterday_revenue', (
      select coalesce(sum(-qty_delta * unit_price), 0) from stock_movements
      where org_id = current_org_id() and type = 'sale'
        and created_at >= current_date - 1 and created_at < current_date
    ),
    'monthly_profit', (
      select coalesce(sum(-m.qty_delta * (coalesce(m.unit_price, p.sell_price) - p.cost_price)), 0)
      from stock_movements m join products p on p.id = m.product_id
      where m.org_id = current_org_id() and m.type = 'sale'
        and m.created_at >= date_trunc('month', now()) and m.created_at < date_trunc('month', now()) + interval '1 month'
    ),
    'prior_monthly_profit', (
      select coalesce(sum(-m.qty_delta * (coalesce(m.unit_price, p.sell_price) - p.cost_price)), 0)
      from stock_movements m join products p on p.id = m.product_id
      where m.org_id = current_org_id() and m.type = 'sale'
        and m.created_at >= date_trunc('month', now()) - interval '1 month' and m.created_at < date_trunc('month', now())
    ),
    'total_inventory_cost', (
      select coalesce(sum(cost_price * qty_on_hand), 0) from products
      where org_id = current_org_id() and archived_at is null
    ),
    'total_inventory_value', (
      select coalesce(sum(sell_price * qty_on_hand), 0) from products
      where org_id = current_org_id() and archived_at is null
    ),
    'total_expected_profit', (
      select coalesce(sum((sell_price - cost_price) * qty_on_hand), 0) from products
      where org_id = current_org_id() and archived_at is null
    ),
    'total_stock_qty', (
      select coalesce(sum(qty_on_hand), 0) from products
      where org_id = current_org_id() and archived_at is null
    )
  )
$$;

create or replace function get_daily_product_profit() returns table(product_id uuid, name text, emoji text, units bigint, revenue numeric, cost numeric, profit numeric)
language sql stable as $$
  select
    p.id,
    p.name,
    p.emoji,
    sum(-m.qty_delta)::bigint as units,
    sum(-m.qty_delta * coalesce(m.unit_price, p.sell_price)) as revenue,
    sum(-m.qty_delta * p.cost_price) as cost,
    sum(-m.qty_delta * (coalesce(m.unit_price, p.sell_price) - p.cost_price)) as profit
  from stock_movements m
  join products p on p.id = m.product_id
  where m.org_id = current_org_id()
    and m.type = 'sale'
    and m.created_at >= current_date and m.created_at < current_date + 1
  group by p.id, p.name, p.emoji
  order by profit desc
$$;
