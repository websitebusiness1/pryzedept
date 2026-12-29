-- Platform owner only: wipe one store back to "new". Permanent. Runs as a single transaction.
-- Kept: the store itself (name, Store ID, status, package), website link and the people who manage it.
create or replace function public.owner_reset_store(p_store_id uuid, p_confirm text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if not coalesce(private.is_platform_owner(), false) then
    raise exception 'Only the platform owner can reset a store.';
  end if;
  select s.name into v_name from public.stores s where s.id = p_store_id for update;
  if v_name is null then raise exception 'Store not found.'; end if;
  if p_confirm is distinct from v_name then raise exception 'The store name does not match.'; end if;

  delete from public.order_items where store_id = p_store_id;
  delete from public.orders where store_id = p_store_id;
  delete from public.product_images where store_id = p_store_id;
  delete from public.product_variants where store_id = p_store_id;
  delete from public.products where store_id = p_store_id;
  delete from public.homepage_sections where store_id = p_store_id;
  delete from public.lookbook_photos where store_id = p_store_id;
  delete from public.lookbooks where store_id = p_store_id;
  delete from public.videos where store_id = p_store_id;
  delete from public.media_assets where store_id = p_store_id;
  delete from public.preview_tokens where store_id = p_store_id;
  update public.site_settings set fonts = '{}'::jsonb where store_id = p_store_id;

  delete from public.store_settings where store_id = p_store_id;
  insert into public.store_settings (store_id) values (p_store_id);

  update public.stores set logo_path = null, banner_path = null, brand_colors = '{}'::jsonb,
    contact_email = null, contact_phone = null, contact_address = null, social_links = '{}'::jsonb
  where id = p_store_id;
end $$;

revoke all on function public.owner_reset_store(uuid, text) from public, anon, authenticated;
grant execute on function public.owner_reset_store(uuid, text) to authenticated;
