-- search_products() falls back to word_similarity()/ilike on
-- products.description and suppliers.name when name/sku/barcode/brand
-- don't match — every other column it searches already has a trigram
-- index (products_name_trgm_idx, products_sku_trgm_idx,
-- products_barcode_trgm_idx, products_brand_trgm_idx from
-- 20260709121240_audit_log_and_product_status.sql), these two never did.
-- Without them, any search that needs this fallback does a sequential
-- scan across the org's full product/supplier rows.
create index if not exists products_description_trgm_idx on products using gin (description gin_trgm_ops) where description is not null;
create index if not exists suppliers_name_trgm_idx on suppliers using gin (name gin_trgm_ops);
