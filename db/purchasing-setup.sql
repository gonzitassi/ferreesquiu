-- Run once in a staging project before deploying the reviewed Edge Function.
begin;
alter table public.stock_snapshot_items add column if not exists brand text not null default '';
alter table public.stock_snapshot_items add column if not exists product_code text not null default '';
alter table public.stock_snapshots drop constraint if exists stock_snapshots_item_count_check;
alter table public.stock_snapshots add constraint stock_snapshots_item_count_check check(item_count between 1 and 2500);
alter table public.replenishment_orders drop constraint if exists replenishment_orders_status_check;
alter table public.replenishment_orders add constraint replenishment_orders_status_check check(status in ('draft','sent','received','cancelled'));
create table if not exists public.purchasing_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 180),
  contact text not null default '',
  whatsapp text not null default '',
  email text not null default '',
  website text not null default '',
  terms text not null default '',
  lead_days integer check(lead_days between 0 and 365),
  min_order_cents bigint not null default 0 check(min_order_cents >= 0),
  active boolean not null default true,
  updated_at bigint not null,
  updated_by text not null
);
create unique index if not exists purchasing_supplier_name_unique on public.purchasing_suppliers(lower(trim(name)));
create table if not exists public.purchasing_offers (
  supplier_id uuid not null references public.purchasing_suppliers(id),
  sku text not null check(length(sku) between 1 and 80),
  supplier_code text not null default '',
  purchase_cents bigint not null check(purchase_cents > 0),
  available boolean not null default false,
  valid_until date not null,
  updated_at bigint not null,
  updated_by text not null,
  primary key(supplier_id, sku)
);
create index if not exists purchasing_offers_sku_idx on public.purchasing_offers(sku);
alter table public.purchasing_suppliers enable row level security;
alter table public.purchasing_offers enable row level security;
revoke all on public.purchasing_suppliers,public.purchasing_offers from public,anon,authenticated;
grant select, insert, update on public.purchasing_suppliers,public.purchasing_offers to service_role;

-- Use existing order tables. All groups are created in the same transaction.
-- The service endpoint is responsible for authorization and offer/quantity validation.
create or replace function public.esquiu_create_purchase_drafts(p_snapshot uuid,p_groups jsonb,p_actor text,p_time bigint)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare g jsonb; l jsonb; v_id uuid; v_code text; result jsonb := '[]'::jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(882240419);
  if p_snapshot is distinct from (select id from public.stock_snapshots order by imported_at desc,id desc limit 1) then
    raise exception 'El stock cambió. Actualizá antes de preparar el pedido.';
  end if;
  if p_snapshot is null or jsonb_array_length(p_groups)=0 then raise exception 'Importá stock real y elegí artículos.'; end if;
  for g in select value from jsonb_array_elements(p_groups) loop
    v_id := gen_random_uuid();
    v_code := 'REP-' || upper(left(v_id::text,8));
    if not exists(select 1 from public.purchasing_suppliers where id=(g->>'supplierId')::uuid and active and min_order_cents<=(g->>'totalCents')::bigint) then
      raise exception 'El proveedor o su mínimo de compra cambió.';
    end if;
    for l in select value from jsonb_array_elements(g->'lines') loop
      if exists (
        select 1 from public.replenishment_order_items i join public.replenishment_orders o on o.id=i.order_id
        where i.sku=l->>'sku' and o.status in ('draft','sent')
      ) then raise exception 'Ya hay un pedido abierto para el código %.', l->>'sku'; end if;
      if not exists (
        select 1 from public.purchasing_offers f join public.purchasing_suppliers s on s.id=f.supplier_id
          join public.stock_snapshot_items i on i.snapshot_id=p_snapshot and i.sku=f.sku
        where s.active and s.id=(g->>'supplierId')::uuid and f.sku=l->>'sku' and f.available
          and f.valid_until >= (current_timestamp at time zone 'America/Argentina/Buenos_Aires')::date
          and f.purchase_cents=(l->>'unit_price_cents')::bigint
      ) then raise exception 'La oferta de % cambió o ya no está vigente.',l->>'sku'; end if;
    end loop;
    insert into public.replenishment_orders(id,code,supplier,status,item_count,total_cents,created_by,created_at)
      values(v_id,v_code,g->>'supplier','draft',jsonb_array_length(g->'lines'),(g->>'totalCents')::bigint,p_actor,p_time);
    insert into public.replenishment_order_items(order_id,sku,product_name,quantity,unit_price_cents)
      select v_id,x->>'sku',x->>'product_name',(x->>'quantity')::numeric,(x->>'unit_price_cents')::bigint
      from jsonb_array_elements(g->'lines') x;
    result:=result||jsonb_build_array(jsonb_build_object('id',v_id,'code',v_code,'supplier',g->>'supplier','totalCents',(g->>'totalCents')::bigint));
  end loop;
  return result;
end;
$$;
revoke all on function public.esquiu_create_purchase_drafts(uuid,jsonb,text,bigint) from public,anon,authenticated;
grant execute on function public.esquiu_create_purchase_drafts(uuid,jsonb,text,bigint) to service_role;
-- Protect old and new draft-creation paths against concurrent duplicate lines.
create or replace function public.esquiu_prevent_open_purchase_duplicate()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(882240419);
  if exists(select 1 from public.replenishment_order_items i join public.replenishment_orders o on o.id=i.order_id
    where i.sku=new.sku and o.status in ('draft','sent') and i.order_id<>new.order_id)
  then raise exception 'Ya hay un pedido abierto para el código %.',new.sku; end if;
  return new;
end;
$$;
revoke all on function public.esquiu_prevent_open_purchase_duplicate() from public,anon,authenticated;
grant execute on function public.esquiu_prevent_open_purchase_duplicate() to service_role;
drop trigger if exists esquiu_purchase_no_duplicate on public.replenishment_order_items;
create trigger esquiu_purchase_no_duplicate before insert on public.replenishment_order_items for each row execute function public.esquiu_prevent_open_purchase_duplicate();
commit;
