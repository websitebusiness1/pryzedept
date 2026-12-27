-- Shipping fee by region. A region with no entry uses the default shipping_fee.
begin;

alter table public.store_settings
  add column region_shipping_fees jsonb not null default '{}'::jsonb;

alter table public.store_settings add constraint store_settings_region_fees_valid check (
  jsonb_typeof(region_shipping_fees) = 'object'
  and region_shipping_fees - array['metro_manila','luzon','visayas','mindanao'] = '{}'::jsonb
  and not jsonb_path_exists(region_shipping_fees, '$.* ? (@.type() != "number" || @ < 0 || @ > 100000)')
);

alter table public.orders add column delivery_region text
  check (delivery_region in ('metro_manila','luzon','visayas','mindanao'));

-- The old signature has to go, or the two versions would be ambiguous
drop function public.place_order(text,text,text,text,text,text,text,jsonb);

create or replace function public.place_order(
  p_store_slug text,
  p_customer_name text,
  p_customer_email text,
  p_customer_phone text,
  p_delivery_address text,
  p_notes text,
  p_payment_method text,
  p_items jsonb,
  p_region text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_settings public.store_settings%rowtype;
  v_variant public.product_variants%rowtype;
  v_product public.products%rowtype;
  v_item jsonb;
  v_variant_id uuid;
  v_qty integer;
  v_label text;
  v_subtotal numeric(12,2) := 0;
  v_shipping numeric(12,2) := 0;
  v_order_id uuid := gen_random_uuid();
  v_ref text;
  v_number integer;
begin
  p_customer_name := btrim(coalesce(p_customer_name, ''));
  p_customer_email := lower(btrim(coalesce(p_customer_email, '')));
  p_customer_phone := btrim(coalesce(p_customer_phone, ''));
  p_delivery_address := btrim(coalesce(p_delivery_address, ''));
  p_notes := nullif(left(btrim(coalesce(p_notes, '')), 1000), '');

  if char_length(p_customer_name) < 2 or char_length(p_customer_name) > 120 then
    raise exception 'Please enter your full name.';
  end if;
  if p_customer_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(p_customer_email) > 200 then
    raise exception 'Please enter a valid email address.';
  end if;
  if char_length(p_customer_phone) < 7 or char_length(p_customer_phone) > 25 then
    raise exception 'Please enter a valid phone number.';
  end if;
  if char_length(p_delivery_address) < 8 or char_length(p_delivery_address) > 500 then
    raise exception 'Please enter a complete delivery address.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'Your cart is empty or invalid.';
  end if;

  -- Lock the store row: serializes order numbering for this store
  select * into v_store from public.stores where slug = p_store_slug and status = 'active' for update;
  if not found then
    raise exception 'This store is not accepting orders.';
  end if;

  select * into v_settings from public.store_settings where store_id = v_store.id;
  if not found then
    raise exception 'Checkout is not configured for this store.';
  end if;
  if not (v_settings.payment_methods ? p_payment_method) then
    raise exception 'That payment method is not available for this store.';
  end if;

  -- Once any regional fee is set, the customer must say which region they're in
  p_region := nullif(btrim(coalesce(p_region, '')), '');
  if p_region is not null and p_region not in ('metro_manila','luzon','visayas','mindanao') then
    raise exception 'Please choose a valid delivery region.';
  end if;
  if p_region is null and v_settings.region_shipping_fees <> '{}'::jsonb then
    raise exception 'Please choose your delivery region.';
  end if;

  select coalesce(max(o.order_number), 0) + 1 into v_number from public.orders o where o.store_id = v_store.id;
  v_ref := 'ORD-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));

  insert into public.orders (
    id, store_id, order_number, order_reference, customer_name, customer_email, customer_phone,
    delivery_address, delivery_region, notes, subtotal, shipping_fee, discount, total, payment_method
  ) values (
    v_order_id, v_store.id, v_number, v_ref, p_customer_name, p_customer_email, p_customer_phone,
    p_delivery_address, p_region, p_notes, 0, 0, 0, 0, p_payment_method
  );

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object'
       or (v_item->>'variant_id') is null
       or (v_item->>'variant_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (v_item->>'quantity') is null
       or (v_item->>'quantity') !~ '^[0-9]{1,3}$' then
      raise exception 'Your cart contains an invalid item.';
    end if;

    v_variant_id := (v_item->>'variant_id')::uuid;
    v_qty := (v_item->>'quantity')::integer;
    if v_qty < 1 or v_qty > 100 then
      raise exception 'Your cart contains an invalid quantity.';
    end if;

    select * into v_variant from public.product_variants pv
     where pv.id = v_variant_id and pv.store_id = v_store.id and pv.is_active
     for update;
    if not found then
      raise exception 'An item in your cart is no longer available.';
    end if;

    select * into v_product from public.products p
     where p.id = v_variant.product_id and p.store_id = v_store.id and p.status = 'published';
    if not found then
      raise exception 'An item in your cart is no longer available.';
    end if;

    if v_variant.stock_quantity < v_qty then
      raise exception 'Not enough stock for % (% left).', v_product.name, v_variant.stock_quantity;
    end if;

    update public.product_variants pv
       set stock_quantity = pv.stock_quantity - v_qty
     where pv.id = v_variant.id;

    v_label := nullif(concat_ws(' / ', v_variant.size, v_variant.color), '');

    insert into public.order_items (
      order_id, store_id, product_id, variant_id, product_name, variant_label, unit_price, quantity, line_total
    ) values (
      v_order_id, v_store.id, v_product.id, v_variant.id, v_product.name, v_label,
      v_product.price, v_qty, v_product.price * v_qty
    );

    v_subtotal := v_subtotal + (v_product.price * v_qty);
  end loop;

  if v_settings.free_shipping_threshold is not null and v_subtotal >= v_settings.free_shipping_threshold then
    v_shipping := 0;
  else
    v_shipping := coalesce((v_settings.region_shipping_fees ->> p_region)::numeric, v_settings.shipping_fee);
  end if;

  update public.orders o
     set subtotal = v_subtotal, shipping_fee = v_shipping, total = v_subtotal + v_shipping
   where o.id = v_order_id;

  return v_ref;
end $$;

revoke all on function public.place_order(text,text,text,text,text,text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.place_order(text,text,text,text,text,text,text,jsonb,text) to anon, authenticated;

commit;
