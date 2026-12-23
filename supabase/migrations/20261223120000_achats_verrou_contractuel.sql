-- Recette parcours 1 (GEG 23/12/2026) : verrou de la commande fournisseur DANS LA BASE, en plus de l'écran et de l'API.
-- 1. REC-037 : commande validée = contenu contractuel figé (fournisseur, devise, date, incoterm, remise, conditions, lignes).
--    Retour au brouillon refusé s'il existe une réception ou une facture fournisseur active. Frais figés une fois les coûts
--    définitifs. Les quantités reçues, écrites par la réception, ne sont pas concernées.
-- 2. REC-018 : aucune réception normale dans un emplacement d'isolement (AR-5).
-- 3. Numéro de bon de réception unique dans chaque société (n'existait qu'à Singapour).
-- 4. REC-065 / REC-074 : prix d'achat, coûts reçus et frais d'approche illisibles par un accès direct à la base avec une session
--    utilisateur (même mécanisme que products.buy_price, migration 20261106120000). Le serveur du CRM les lit et les masque selon les droits.
-- 5. Historique des achats de Singapour : la table n'existait que pour la Guinée ; créée à l'identique, réservée au serveur du CRM.
-- Aucune donnée existante n'est modifiée. Retour arrière : supabase/rollback/20261223120000_achats_verrou_contractuel_rollback.sql

create or replace function public.achats_verrou_commande() returns trigger
language plpgsql set search_path = public as $$
declare v_n int;
begin
  if old.status in ('draft', 'sent') then return new; end if;
  if new.supplier_id is distinct from old.supplier_id or new.supplier_name is distinct from old.supplier_name or new.currency is distinct from old.currency
     or new.order_date is distinct from old.order_date or new.incoterm is distinct from old.incoterm or new.number is distinct from old.number
     or coalesce(new.global_discount_pct, 0) <> coalesce(old.global_discount_pct, 0)
     or new.notes is distinct from old.notes or new.terms_conditions is distinct from old.terms_conditions then
    perform public.geg_refus('Commande validée : fournisseur, devise, date, remise et conditions ne sont plus modifiables. Revenez d''abord au brouillon.');
  end if;
  if new.status is distinct from old.status and new.status in ('draft', 'sent', 'cancelled') and old.status <> 'cancelled' then
    execute format('select count(*) from %I.purchase_receptions where order_id = $1', tg_table_schema) into v_n using old.id;
    if v_n > 0 then perform public.geg_refus('Un bon de réception existe pour cette commande : utilisez un retour fournisseur.'); end if;
    execute format('select count(*) from %I.supplier_invoices where purchase_order_id = $1 and status <> ''cancelled''', tg_table_schema) into v_n using old.id;
    if v_n > 0 then perform public.geg_refus('Une facture fournisseur est rattachée à cette commande : annulez-la d''abord.'); end if;
  end if;
  if old.status = 'cancelled' and new.status is distinct from old.status then
    perform public.geg_refus('Commande annulée : dupliquez-la pour repartir d''un nouveau brouillon.');
  end if;
  return new;
end $$;

create or replace function public.achats_verrou_lignes() returns trigger
language plpgsql set search_path = public as $$
declare v_status text;
begin
  execute format('select status from %I.purchase_orders where id = $1', tg_table_schema) into v_status
    using case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  -- commande supprimée avec ses lignes, ou brouillon : rien à protéger
  if v_status is not null and v_status not in ('draft', 'sent') then
    if tg_op <> 'UPDATE' or new.product_id is distinct from old.product_id or new.order_id is distinct from old.order_id
       or new.description is distinct from old.description or new.quantity <> old.quantity or new.fob_unit_price <> old.fob_unit_price then
      perform public.geg_refus('Commande validée : ses produits, quantités et prix ne sont plus modifiables. Revenez d''abord au brouillon.');
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function public.achats_verrou_frais() returns trigger
language plpgsql set search_path = public as $$
declare v_final boolean; v_status text;
begin
  execute format('select costs_final, status from %I.purchase_orders where id = $1', tg_table_schema) into v_final, v_status
    using case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if coalesce(v_final, false) then perform public.geg_refus('Les coûts de cette commande sont définitifs : ses frais ne sont plus modifiables.'); end if;
  if v_status = 'cancelled' then perform public.geg_refus('Commande annulée : ses frais ne sont plus modifiables.'); end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function public.achats_reception_depot() returns trigger
language plpgsql set search_path = public as $$
declare v_kind text;
begin
  if new.warehouse_id is null then return new; end if;
  execute format('select kind from %I.warehouses where id = $1', tg_table_schema) into v_kind using new.warehouse_id;
  if v_kind = 'isolated' then perform public.geg_refus('Emplacement d''isolement : une réception se fait dans un dépôt.'); end if;
  return new;
end $$;

do $do$
declare s text; v_dup int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists achats_verrou_commande on %I.purchase_orders', s);
    execute format('create trigger achats_verrou_commande before update on %I.purchase_orders for each row execute function public.achats_verrou_commande()', s);
    execute format('drop trigger if exists achats_verrou_lignes on %I.purchase_order_lines', s);
    execute format('create trigger achats_verrou_lignes before insert or update or delete on %I.purchase_order_lines for each row execute function public.achats_verrou_lignes()', s);
    execute format('drop trigger if exists achats_verrou_frais on %I.purchase_costs', s);
    execute format('create trigger achats_verrou_frais before insert or update or delete on %I.purchase_costs for each row execute function public.achats_verrou_frais()', s);
    execute format('drop trigger if exists achats_reception_depot on %I.purchase_reception_lines', s);
    execute format('create trigger achats_reception_depot before insert on %I.purchase_reception_lines for each row execute function public.achats_reception_depot()', s);
    execute format('select count(*) from (select number from %I.purchase_receptions group by number having count(*) > 1) d', s) into v_dup;
    if v_dup > 0 then raise exception 'Société % : % numéro(s) de réception en double, à examiner avant de poser l''unicité', s, v_dup; end if;
    execute format('create unique index if not exists purchase_receptions_numero_unique on %I.purchase_receptions (number)', s);
  end loop;
end $do$;
revoke all on function public.achats_verrou_commande(), public.achats_verrou_lignes(), public.achats_verrou_frais(), public.achats_reception_depot() from public;

do $do$
declare s text; t record; cols text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('revoke select on %I.purchase_costs from authenticated', s);
    for t in select * from (values
      ('purchase_orders', array['freight_cost', 'insurance_cost', 'pret_montant', 'commission_client']),
      ('purchase_order_lines', array['fob_unit_price']),
      ('purchase_reception_lines', array['unit_price', 'cost_unit', 'cost_unit_original', 'exchange_rate'])
    ) as x(tbl, hidden) loop
      select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
      from information_schema.columns where table_schema = s and table_name = t.tbl and column_name <> all (t.hidden);
      execute format('revoke select on %I.%I from authenticated', s, t.tbl);
      execute format('grant select (%s) on %I.%I to authenticated', cols, s, t.tbl);
    end loop;
  end loop;
end $do$;
create table if not exists geg_singapore.purchase_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references geg_singapore.purchase_orders(id) on delete cascade,
  event_type text not null,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  user_id uuid references auth.users(id)
);
create index if not exists idx_po_events_order on geg_singapore.purchase_order_events (order_id);
alter table geg_singapore.purchase_order_events enable row level security;
revoke all on geg_singapore.purchase_order_events from anon, authenticated;
grant all on geg_singapore.purchase_order_events to service_role;
drop trigger if exists audit_row on geg_singapore.purchase_order_events;
create trigger audit_row after insert or update or delete on geg_singapore.purchase_order_events for each row execute function public.audit_row();
notify pgrst, 'reload schema';
