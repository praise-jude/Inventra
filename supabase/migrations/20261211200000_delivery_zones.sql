-- Delivery areas for the online shop: the owner lists places with a delivery price each, e.g. [{"name":"Wuse, Abuja","fee":1500}].
-- The price is checked on the server when an order is placed and added to the order as a "Delivery" line.
alter table storefronts add column if not exists delivery_zones jsonb not null default '[]'::jsonb;
