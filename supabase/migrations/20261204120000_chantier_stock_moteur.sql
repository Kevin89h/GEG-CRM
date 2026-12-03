-- =================================================================================================================
-- Chantier stock (décisions GEG du 03/12/2026) — 1/3 : sécurisation du moteur, engagements, réservations, transferts
-- =================================================================================================================
-- D-C  : alignement de GEG Singapour (colonnes de stock manquantes) ; tout est créé dans chaque société.
-- S-02 : les livraisons faites depuis le devis comptent pour la facture qui en est issue (lien ligne de devis).
-- D-A  : avoirs typés (commercial / annulation de non livré / retour) liés à la facture et à la ligne d'origine.
-- AR-1 : réservation à l'acceptation du devis ; disponibilité commerciale ; contrôle atomique (acceptation, émission).
-- AR-2 : transfert en deux étapes (départ → en transit → réception), réceptions partielles, écart validé par un Admin.
-- S-04, S-05, S-07, S-09, S-11, S-14 : garde-fous en base. Aucune donnée historique n'est modifiée.
-- Retour arrière : supabase/rollback/20261204120000_chantier_stock_moteur_rollback.sql
-- =================================================================================================================

-- -----------------------------------------------------------------------------------------------------------------
-- 0. Outils communs
-- -----------------------------------------------------------------------------------------------------------------
-- Droit effectif d'un utilisateur dans une société (vérifié EN BASE pour les validations réservées aux Admins)
create or replace function public.geg_a_le_droit(p_user uuid, p_schema text, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null and p_key = any (coalesce(public.effective_permissions(p_user, p_schema), '{}'::text[]))
$$;
revoke all on function public.geg_a_le_droit(uuid, text, text) from public, anon, authenticated;
grant execute on function public.geg_a_le_droit(uuid, text, text) to service_role;

create or replace function public.geg_exiger_droit(p_user uuid, p_schema text, p_key text, p_message text) returns void
language plpgsql as $$
begin
  if not public.geg_a_le_droit(p_user, p_schema, p_key) then perform public.geg_refus(p_message, jsonb_build_object('code', 'droit', 'permission', p_key)); end if;
end $$;
revoke all on function public.geg_exiger_droit(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.geg_exiger_droit(uuid, text, text, text) to service_role;

-- -----------------------------------------------------------------------------------------------------------------
-- 1. Structure
-- -----------------------------------------------------------------------------------------------------------------
do $$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- D-C : colonnes présentes en Guinée et absentes à Singapour (catalogue, achats) ; ajout sans toucher aux données
    execute format('alter table %I.products add column if not exists product_code text', s);
    execute format('alter table %I.products add column if not exists updated_at timestamptz default now()', s);
    execute format('alter table %I.purchase_orders add column if not exists incoterm text', s);
    execute format('alter table %I.purchase_orders add column if not exists freight_cost numeric default 0', s);
    execute format('alter table %I.purchase_orders add column if not exists insurance_cost numeric default 0', s);
    execute format('alter table %I.purchase_orders add column if not exists updated_at timestamptz default now()', s);
    execute format('alter table %I.purchase_receptions add column if not exists notes text', s);
    execute format('alter table %I.purchase_reception_lines add column if not exists created_at timestamptz default now()', s);
    execute format('alter table %I.sales_order_lines add column if not exists unit_id uuid', s);
    execute format('alter table %I.sales_orders add column if not exists user_id uuid', s);
    execute format('alter table %I.sales_orders add column if not exists updated_at timestamptz default now()', s);

    -- S-02 / AR-1 : ligne de facture ↔ ligne du devis d'origine
    execute format('alter table %I.invoice_lines add column if not exists order_line_id uuid references %I.sales_order_lines(id) on delete set null', s, s);
    execute format('create index if not exists invoice_lines_order_line on %I.invoice_lines(order_line_id) where order_line_id is not null', s);

    -- D-A : avoirs typés, liés à la facture et à la ligne d'origine
    execute format('alter table %I.invoices add column if not exists credit_of uuid references %I.invoices(id)', s, s);
    execute format('alter table %I.invoices add column if not exists credit_kind text', s);
    execute format('alter table %I.invoices drop constraint if exists invoices_credit_kind_check', s);
    execute format($c$alter table %I.invoices add constraint invoices_credit_kind_check check (credit_kind is null or credit_kind in ('commercial', 'annulation', 'retour'))$c$, s);
    execute format('alter table %I.invoice_lines add column if not exists credit_of_line uuid references %I.invoice_lines(id)', s, s);
    execute format('create index if not exists invoice_lines_credit_of_line on %I.invoice_lines(credit_of_line) where credit_of_line is not null', s);

    -- AR-5 : emplacements « isolés » (marchandise endommagée, hors vente) rattachés à un dépôt physique
    execute format('alter table %I.warehouses drop constraint if exists warehouses_kind_check', s);
    execute format($c$alter table %I.warehouses add constraint warehouses_kind_check check (kind in ('physical', 'direct', 'isolated'))$c$, s);
    execute format('alter table %I.warehouses add column if not exists parent_id uuid references %I.warehouses(id)', s, s);

    -- S-14 : compteurs de numérotation par société, type de document et année (verrouillés : jamais de doublon)
    execute format($t$
      create table if not exists %I.document_counters (
        doc_type text not null, period text not null, last_value int not null default 0, updated_at timestamptz default now(),
        primary key (doc_type, period))$t$, s);
    execute format('alter table %I.document_counters enable row level security', s);
    execute format('revoke all on %I.document_counters from anon, authenticated', s);
    execute format('grant select, insert, update on %I.document_counters to service_role', s);

    -- AR-2 : transferts en deux étapes
    execute format($t$
      create table if not exists %1$I.stock_transfers (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        from_warehouse_id uuid not null references %1$I.warehouses(id),
        to_warehouse_id uuid not null references %1$I.warehouses(id),
        status text not null default 'draft' check (status in ('draft', 'in_transit', 'partially_received', 'gap_pending', 'received', 'closed', 'cancelled')),
        notes text,
        created_by uuid, created_at timestamptz not null default now(),
        sent_by uuid, sent_at timestamptz,
        received_by uuid, received_at timestamptz,
        gap_validated_by uuid, gap_validated_at timestamptz, gap_note text,
        check (from_warehouse_id <> to_warehouse_id))$t$, s);
    execute format($t$
      create table if not exists %1$I.stock_transfer_lines (
        id uuid primary key default gen_random_uuid(),
        transfer_id uuid not null references %1$I.stock_transfers(id) on delete cascade,
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        qty_sent numeric not null default 0,
        qty_received numeric not null default 0,
        gap_reason text,
        position int default 0,
        check (qty_received <= qty_sent))$t$, s);
    execute format($t$
      create table if not exists %1$I.stock_transfer_receipts (
        id uuid primary key default gen_random_uuid(),
        transfer_line_id uuid not null references %1$I.stock_transfer_lines(id),
        quantity numeric not null check (quantity > 0),
        received_by uuid, received_at timestamptz not null default now())$t$, s);
    execute format('create index if not exists stock_transfer_lines_transfer on %I.stock_transfer_lines(transfer_id)', s);
    execute format('create index if not exists stock_transfer_receipts_line on %I.stock_transfer_receipts(transfer_line_id)', s);
    execute format('alter table %I.stock_transfers enable row level security', s);
    execute format('alter table %I.stock_transfer_lines enable row level security', s);
    execute format('alter table %I.stock_transfer_receipts enable row level security', s);
    -- lecture et écriture par le serveur uniquement (les écrans passent par l'API, qui contrôle les droits)
    execute format('revoke all on %I.stock_transfers, %I.stock_transfer_lines, %I.stock_transfer_receipts from anon, authenticated', s, s, s);
    execute format('grant select, insert, update, delete on %I.stock_transfers, %I.stock_transfer_lines, %I.stock_transfer_receipts to service_role', s, s, s);
  end loop;
end $$;

-- -----------------------------------------------------------------------------------------------------------------
-- 2. S-09 : plus aucune écriture directe dans les tables de stock depuis le navigateur (le moteur seul écrit)
-- -----------------------------------------------------------------------------------------------------------------
-- Les règles supprimées sont sauvegardées (texte exact) pour le retour arrière.
create table if not exists public.geg_politiques_sauvegardees (
  id bigserial primary key, migration text not null, schemaname text not null, tablename text not null, policyname text not null,
  definition text not null, saved_at timestamptz not null default now());
alter table public.geg_politiques_sauvegardees enable row level security;
revoke all on public.geg_politiques_sauvegardees from anon, authenticated;

do $$
declare s text; p record;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    insert into public.geg_politiques_sauvegardees (migration, schemaname, tablename, policyname, definition)
    select '20261204120000', s, g.table_name, '(droit) ' || g.grantee || ' ' || g.privilege_type,
           format('grant %s on %I.%I to %I', g.privilege_type, s, g.table_name, g.grantee)
    from information_schema.role_table_grants g
    where g.table_schema = s and g.table_name in ('stock_levels', 'stock_moves') and g.grantee in ('anon', 'authenticated')
      and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
    execute format('revoke insert, update, delete, truncate on %I.stock_levels, %I.stock_moves from anon, authenticated', s, s);
    for p in select * from pg_policies
             where schemaname = s and tablename in ('stock_levels', 'stock_moves') and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') loop
      insert into public.geg_politiques_sauvegardees (migration, schemaname, tablename, policyname, definition)
      values ('20261204120000', s, p.tablename, p.policyname,
              format('create policy %I on %I.%I as %s for %s to %s%s%s', p.policyname, s, p.tablename, p.permissive, p.cmd,
                     (select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ') from unnest(p.roles) r),
                     case when p.qual is not null then ' using (' || p.qual || ')' else '' end,
                     case when p.with_check is not null then ' with check (' || p.with_check || ')' else '' end));
      execute format('drop policy if exists %I on %I.%I', p.policyname, s, p.tablename);
    end loop;
  end loop;
end $$;

-- -----------------------------------------------------------------------------------------------------------------
-- 3. Vues : livré / annulé / restant à livrer par ligne de facture (S-02, D-A) et engagements par produit (AR-1)
-- -----------------------------------------------------------------------------------------------------------------
do $$
declare s text; v_hl text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    v_hl := case when to_regclass(s || '.historical_line_links') is not null
      then format('left join %I.historical_line_links hl on il.product_id is null and hl.line_table = ''invoice_lines'' and hl.line_id = il.id and hl.status = ''validated''', s)
      else 'left join (select null::uuid as product_id) hl on false' end;
    execute format('drop view if exists %I.stock_disponibilite', s);
    execute format('drop view if exists %I.stock_engagements', s);
    execute format('drop view if exists %I.invoice_delivery_status', s);
    execute format('drop view if exists %I.invoice_line_delivery', s);
    execute format($v$
      create view %1$I.invoice_line_delivery with (security_invoker = true) as
      with lines as (
        select il.id as invoice_line_id, il.invoice_id, il.position, il.description, il.quantity, il.order_line_id,
               coalesce(il.product_id, hl.product_id) as product_id
        from %1$I.invoice_lines il
        %2$s
        where il.line_type <> 'comment' and il.quantity > 0
      ), goods as (
        select l.* from lines l left join %1$I.products p on p.id = l.product_id
        where l.product_id is null or coalesce(p.product_type, 'storable') in ('storable', 'consumable')
      ), dn as (     -- BL livrés de la facture
        select d.invoice_id, dl.invoice_line_id, dl.product_id, dl.description, dl.quantity
        from %1$I.delivery_note_lines dl join %1$I.delivery_notes d on d.id = dl.delivery_note_id
        where d.status = 'delivered' and d.invoice_id is not null and dl.line_type <> 'comment' and dl.quantity > 0
      ), dnq as (    -- S-02 : BL livrés depuis le devis d'origine de la facture (sans facture)
        select i.id as invoice_id, dl.order_line_id, dl.product_id, dl.quantity,
               (select g.invoice_line_id from goods g where g.invoice_id = i.id and g.order_line_id = dl.order_line_id
                order by g.position, g.invoice_line_id limit 1) as matched_line
        from %1$I.invoices i
        join %1$I.delivery_notes d on d.order_id = i.order_id and d.invoice_id is null and d.status = 'delivered'
        join %1$I.delivery_note_lines dl on dl.delivery_note_id = d.id and dl.line_type <> 'comment' and dl.quantity > 0
        where i.order_id is not null and i.status <> 'cancelled' and coalesce(i.number, '') not like 'AVR-%%'
      ), linked as (
        select invoice_line_id, sum(quantity) as q from (
          select invoice_line_id, quantity from dn where invoice_line_id is not null
          union all select matched_line, quantity from dnq where matched_line is not null) x group by 1
      ), hist as (
        select invoice_id, product_id, sum(quantity) as q from (
          select invoice_id, product_id, quantity from dn where invoice_line_id is null and product_id is not null
          union all select invoice_id, product_id, quantity from dnq where matched_line is null and product_id is not null) x group by 1, 2
      ), histdesc as (
        select invoice_id, btrim(lower(description)) as d, sum(quantity) as q from dn where invoice_line_id is null and product_id is null group by 1, 2
      ), cancelled as (  -- D-A type 2 : avoirs d'annulation émis
        select cl.credit_of_line as invoice_line_id, sum(abs(cl.quantity)) as q
        from %1$I.invoice_lines cl join %1$I.invoices c on c.id = cl.invoice_id
        where c.credit_kind = 'annulation' and c.status in ('sent', 'partial', 'paid') and cl.credit_of_line is not null group by 1
      ), base as (
        select g.*, coalesce(li.q, 0) as linked_q, greatest(g.quantity - coalesce(li.q, 0), 0) as open_q
        from goods g left join linked li on li.invoice_line_id = g.invoice_line_id
      ), alloc as (
        select b.*, coalesce(sum(b.open_q) over (
                 partition by b.invoice_id, coalesce(b.product_id::text, btrim(lower(b.description)))
                 order by b.position, b.invoice_line_id rows between unbounded preceding and 1 preceding), 0) as before_q
        from base b
      ), res as (
        select a.invoice_id, a.invoice_line_id, a.product_id, a.description, a.position, a.quantity,
               a.linked_q + least(a.open_q, greatest(coalesce(case when a.product_id is not null then h.q else hd.q end, 0) - a.before_q, 0)) as delivered,
               a.order_line_id
        from alloc a
        left join hist h on a.product_id is not null and h.invoice_id = a.invoice_id and h.product_id = a.product_id
        left join histdesc hd on a.product_id is null and hd.invoice_id = a.invoice_id and hd.d = btrim(lower(a.description))
      )
      select res.invoice_id, res.invoice_line_id, res.product_id, res.description, res.position, res.quantity, res.delivered,
             greatest(res.quantity - res.delivered - coalesce(c.q, 0), 0) as remaining,
             coalesce(c.q, 0) as cancelled, res.order_line_id
      from res left join cancelled c on c.invoice_line_id = res.invoice_line_id
    $v$, s, v_hl);

    execute format($v$
      create view %1$I.invoice_delivery_status with (security_invoker = true) as
      select i.id as invoice_id, i.status as invoice_status,
             coalesce(sum(x.quantity), 0) as goods_qty,
             coalesce(sum(x.delivered), 0) as delivered_qty,
             coalesce(sum(x.remaining), 0) as remaining_qty,
             case when i.status = 'cancelled' then 'annulee'
                  when i.status = 'draft' then 'brouillon'
                  when coalesce(i.number, '') like 'AVR-%%' then 'avoir'
                  when count(x.invoice_line_id) = 0 then 'sans_marchandise'
                  when coalesce(sum(x.remaining), 0) <= 0 and coalesce(sum(x.delivered), 0) <= 0 then 'annulee_par_avoir'
                  when coalesce(sum(x.delivered), 0) <= 0 then 'non_livree'
                  when coalesce(sum(x.remaining), 0) <= 0 then 'livree'
                  else 'partielle' end as delivery_state,
             (select count(*) from %1$I.delivery_notes d where d.invoice_id = i.id and d.status = 'draft') as draft_notes,
             coalesce(sum(x.cancelled), 0) as cancelled_qty
      from %1$I.invoices i
      left join %1$I.invoice_line_delivery x on x.invoice_id = i.id
      group by i.id, i.status, i.number
    $v$, s);

    -- AR-1 : engagements (réservations) par ligne. Un devis réserve dès qu'il est accepté (confirmé) ; la facture émise
    -- issue du devis reprend la réservation (le devis cesse alors de réserver) ; la livraison et l'annulation la réduisent.
    execute format($v$
      create view %1$I.stock_engagements with (security_invoker = true) as
      with q_deliv as (
        select dl.order_line_id, sum(dl.quantity) as q
        from %1$I.delivery_note_lines dl join %1$I.delivery_notes d on d.id = dl.delivery_note_id
        where d.status = 'delivered' and dl.order_line_id is not null and dl.line_type <> 'comment' group by 1
      )
      select 'devis'::text as source, so.id as document_id, so.number as document, sol.id as line_id, sol.product_id,
             greatest(sol.quantity - greatest(coalesce(sol.qty_delivered, 0), coalesce(qd.q, 0)), 0) as quantite, so.account_id
      from %1$I.sales_order_lines sol
      join %1$I.sales_orders so on so.id = sol.order_id
      join %1$I.products p on p.id = sol.product_id and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
      left join q_deliv qd on qd.order_line_id = sol.id
      where so.status in ('confirmed', 'invoiced') and sol.line_type <> 'comment'
        and not exists (select 1 from %1$I.invoices i where i.order_id = so.id and i.status in ('sent', 'partial', 'paid')
                        and coalesce(i.number, '') not like 'AVR-%%')
      union all
      select 'facture', i.id, i.number, x.invoice_line_id, x.product_id, x.remaining, i.account_id
      from %1$I.invoice_line_delivery x join %1$I.invoices i on i.id = x.invoice_id
      where i.status in ('sent', 'partial', 'paid') and coalesce(i.number, '') not like 'AVR-%%' and x.product_id is not null and x.remaining > 0
        and not exists (select 1 from %1$I.delivery_history_anomalies a where a.invoice_line_id = x.invoice_line_id)
    $v$, s);

    -- AR-1 : disponibilité par produit (quantités ; aucune valeur financière)
    execute format($v$
      create view %1$I.stock_disponibilite with (security_invoker = true) as
      with phys as (
        select sl.product_id, sum(sl.quantity) filter (where w.kind = 'physical' and coalesce(w.is_active, false)) as physique,
               sum(sl.quantity) filter (where w.kind = 'isolated') as isole
        from %1$I.stock_levels sl join %1$I.warehouses w on w.id = sl.warehouse_id group by 1
      ), transit as (
        select l.product_id, sum(l.qty_sent - l.qty_received) as q
        from %1$I.stock_transfer_lines l join %1$I.stock_transfers t on t.id = l.transfer_id
        where t.status in ('in_transit', 'partially_received', 'gap_pending') group by 1
      ), po as (
        select l.product_id, sum(greatest(l.quantity - greatest(coalesce(l.qty_received, 0), coalesce(r.q, 0)), 0)) as q
        from %1$I.purchase_order_lines l join %1$I.purchase_orders o on o.id = l.order_id
        left join (select order_line_id, sum(quantity) as q from %1$I.purchase_reception_lines group by 1) r on r.order_line_id = l.id
        where o.status in ('confirmed', 'ordered', 'in_transit', 'partial') and l.product_id is not null group by 1
      ), res as (
        select product_id, sum(quantite) as q from %1$I.stock_engagements group by 1
      )
      select p.id as product_id,
             coalesce(ph.physique, 0) as physique, coalesce(ph.isole, 0) as isole, coalesce(t.q, 0) as en_transit,
             coalesce(po.q, 0) as achats_a_recevoir, coalesce(r.q, 0) as reserve,
             coalesce(ph.physique, 0) - coalesce(r.q, 0) as disponible_immediat,
             coalesce(ph.physique, 0) + coalesce(t.q, 0) + coalesce(po.q, 0) - coalesce(r.q, 0) as disponibilite_commerciale
      from %1$I.products p
      left join phys ph on ph.product_id = p.id left join transit t on t.product_id = p.id
      left join po on po.product_id = p.id left join res r on r.product_id = p.id
      where coalesce(p.product_type, 'storable') in ('storable', 'consumable')
    $v$, s);

    execute format('revoke all on %I.invoice_line_delivery, %I.invoice_delivery_status, %I.stock_engagements, %I.stock_disponibilite from anon, authenticated', s, s, s, s);
    execute format('grant select on %I.invoice_line_delivery, %I.invoice_delivery_status, %I.stock_engagements, %I.stock_disponibilite to service_role', s, s, s, s);
  end loop;
end $$;

-- -----------------------------------------------------------------------------------------------------------------
-- 4. Fonctions du moteur (une copie par société)
-- -----------------------------------------------------------------------------------------------------------------
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    -- S-14 : numéro suivant, verrouillé, par type et par année. Initialisé une fois sur le plus grand numéro existant.
    execute format($f$
      create or replace function %1$I.numero_suivant(p_type text, p_date date default current_date) returns text
      language plpgsql set search_path = %1$I, public as $b$
      declare v_year text := to_char(coalesce(p_date, current_date), 'YYYY'); v_n int; v_max int := 0; v_tbl text; v_pat text;
      begin
        if p_type not in ('BL', 'BR', 'BT', 'INV', 'BSI', 'BRC', 'BRF', 'PVR') then perform public.geg_refus('Type de document inconnu : ' || p_type); end if;
        perform pg_advisory_xact_lock(hashtextextended(%2$L || ':numero:' || p_type || ':' || v_year, 0));
        select last_value into v_n from document_counters where doc_type = p_type and period = v_year for update;
        if not found then
          v_tbl := case p_type when 'BL' then 'delivery_notes' when 'BR' then 'purchase_receptions' when 'BT' then 'stock_transfers' else null end;
          if v_tbl is not null and to_regclass(%2$L || '.' || v_tbl) is not null then
            -- formats historiques : BL/2026/00012, BL-2026-11-00012, BR/2026/00003
            execute format('select coalesce(max((regexp_match(number, %%L))[1]::int), 0) from %%I where number ~ %%L',
                           '^' || p_type || '[/-]' || v_year || '[/-](?:\d{2}[/-])?(\d+)$', v_tbl, '^' || p_type || '[/-]' || v_year)
              into v_max;
          end if;
          insert into document_counters (doc_type, period, last_value) values (p_type, v_year, v_max);
          v_n := v_max;
        end if;
        v_n := v_n + 1;
        update document_counters set last_value = v_n, updated_at = now() where doc_type = p_type and period = v_year;
        return p_type || '/' || v_year || '/' || lpad(v_n::text, 5, '0');
      end $b$ $f$, s, s);

    -- AR-1 : verrou de disponibilité par produit (acceptations, émissions et réceptions simultanées : l'une attend l'autre)
    execute format($f$
      create or replace function %1$I.disponibilite_verrouiller(p_products uuid[]) returns void
      language plpgsql set search_path = %1$I, public as $b$
      declare p uuid;
      begin
        for p in select distinct x from unnest(p_products) x where x is not null order by x loop
          perform pg_advisory_xact_lock(hashtextextended(%2$L || ':dispo:' || p::text, 0));
        end loop;
      end $b$ $f$, s, s);

    -- AR-1 / M4 : contrôle de disponibilité commerciale d'un devis (acceptation) ou d'une facture (émission).
    -- Besoin = quantités de marchandises du document. Disponible = physique + en transit + achats à recevoir
    -- − engagements des AUTRES documents (le devis d'origine d'une facture lui cède sa réservation).
    execute format($f$
      create or replace function %1$I.controle_disponibilite(p_kind text, p_id uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare v_quote uuid; v_res jsonb;
      begin
        if p_kind = 'facture' then select order_id into v_quote from invoices where id = p_id; end if;
        with need as (
          select x.product_id, sum(x.quantity) as q from invoice_line_delivery x
          where p_kind = 'facture' and x.invoice_id = p_id and x.product_id is not null group by 1
          union all
          select sol.product_id, sum(sol.quantity) from sales_order_lines sol join products p on p.id = sol.product_id
          where p_kind = 'devis' and sol.order_id = p_id and sol.line_type <> 'comment' and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
          group by 1
        ), other as (
          select e.product_id, sum(e.quantite) as q from stock_engagements e
          where e.product_id in (select product_id from need)
            and not (e.source = 'facture' and e.document_id = p_id)
            and not (e.source = 'devis' and (e.document_id = p_id or (v_quote is not null and e.document_id = v_quote)))
          group by 1
        )
        select coalesce(jsonb_agg(jsonb_build_object('product_id', n.product_id, 'product', geg_libelle_produit(n.product_id), 'demande', n.q,
                 'physique', d.physique, 'en_transit', d.en_transit, 'achats_a_recevoir', d.achats_a_recevoir,
                 'engage_ailleurs', coalesce(o.q, 0),
                 'manque', n.q - (d.physique + d.en_transit + d.achats_a_recevoir - coalesce(o.q, 0))) order by n.product_id), '[]'::jsonb)
          into v_res
        from need n join stock_disponibilite d on d.product_id = n.product_id left join other o on o.product_id = n.product_id
        where d.physique + d.en_transit + d.achats_a_recevoir - coalesce(o.q, 0) < n.q;
        return v_res;
      end $b$ $f$, s);

    -- AR-2 : départ d'un transfert — le stock quitte le dépôt d'origine et passe « en transit »
    execute format($f$
      create or replace function %1$I.transfert_expedier(p_transfer uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v_t record; v_l record; v_q numeric; v_ok boolean; v_from text; v_to text; v_short jsonb := '[]'::jsonb; v_num text;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.transfert', 'Vos permissions ne permettent pas d''effectuer un transfert');
        select * into v_t from stock_transfers where id = p_transfer for update;
        if not found then perform public.geg_refus('Transfert introuvable'); end if;
        if v_t.status <> 'draft' then perform public.geg_refus('Ce transfert est déjà parti ou annulé. Rien n''a été fait.', jsonb_build_object('code', 'deja_expedie')); end if;
        select name, coalesce(is_active, false) and kind = 'physical' into v_from, v_ok from warehouses where id = v_t.from_warehouse_id;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt de départ inactif ou non physique'); end if;
        select name, coalesce(is_active, false) and kind = 'physical' into v_to, v_ok from warehouses where id = v_t.to_warehouse_id;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt d''arrivée inactif ou non physique'); end if;
        if not exists (select 1 from stock_transfer_lines where transfer_id = p_transfer) then perform public.geg_refus('Le transfert n''a aucune ligne'); end if;
        -- verrous dans un ordre stable
        for v_l in select l.*, p.product_type from stock_transfer_lines l join products p on p.id = l.product_id
                   where l.transfer_id = p_transfer order by l.product_id loop
          if v_l.product_type in ('service', 'discount') then perform public.geg_refus('« ' || geg_libelle_produit(v_l.product_id) || ' » n''est pas une marchandise'); end if;
          v_q := stock_verrouiller(v_l.product_id, v_t.from_warehouse_id);
          if v_q < (select sum(quantity) from stock_transfer_lines where transfer_id = p_transfer and product_id = v_l.product_id) then
            v_short := v_short || jsonb_build_object('product', geg_libelle_produit(v_l.product_id), 'warehouse', v_from, 'available', v_q,
              'requested', (select sum(quantity) from stock_transfer_lines where transfer_id = p_transfer and product_id = v_l.product_id));
          end if;
        end loop;
        if jsonb_array_length(v_short) > 0 then
          perform public.geg_refus('Stock insuffisant au dépôt ' || v_from || ' : rien n''est parti.', jsonb_build_object('shortages', v_short));
        end if;
        v_num := coalesce(v_t.number, numero_suivant('BT'));
        for v_l in select * from stock_transfer_lines where transfer_id = p_transfer order by product_id, position loop
          v_q := stock_verrouiller(v_l.product_id, v_t.from_warehouse_id);
          perform stock_fixer(v_l.product_id, v_t.from_warehouse_id, v_q - v_l.quantity);
          insert into stock_moves (type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('transfer', v_l.product_id, v_t.from_warehouse_id, null, v_l.quantity, v_num, 'Départ vers ' || v_to || ' (en transit)', p_user,
                  'transfer_out', p_transfer, v_l.id, 'transfert', '-');
          update stock_transfer_lines set qty_sent = quantity where id = v_l.id;
        end loop;
        update stock_transfers set status = 'in_transit', number = v_num, sent_by = p_user, sent_at = now() where id = p_transfer;
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);

    -- AR-2 : réception (totale ou partielle) au dépôt d'arrivée ; un écart reste « à valider » par un Admin
    execute format($f$
      create or replace function %1$I.transfert_receptionner(p_transfer uuid, p_lines jsonb, p_user uuid, p_close boolean default false) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v_t record; v_e jsonb; v_l record; v_q numeric; v_cur numeric; v_r uuid; n int := 0; v_open numeric; v_gap numeric;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.transfert', 'Vos permissions ne permettent pas de réceptionner un transfert');
        select * into v_t from stock_transfers where id = p_transfer for update;
        if not found then perform public.geg_refus('Transfert introuvable'); end if;
        if v_t.status not in ('in_transit', 'partially_received') then
          perform public.geg_refus('Ce transfert n''est pas en transit (déjà réceptionné, annulé ou pas encore parti). Rien n''a été fait.', jsonb_build_object('code', 'pas_en_transit'));
        end if;
        for v_e in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
          v_q := (v_e ->> 'quantity')::numeric;
          if v_q is null or v_q < 0 then perform public.geg_refus('Quantité reçue invalide'); end if;
          continue when v_q = 0;
          select * into v_l from stock_transfer_lines where id = (v_e ->> 'line_id')::uuid and transfer_id = p_transfer for update;
          if not found then perform public.geg_refus('Ligne de transfert introuvable'); end if;
          if v_l.qty_received + v_q > v_l.qty_sent then
            perform public.geg_refus(format('%%s : %%s reçu(s) au total pour %%s expédié(s). Une quantité supérieure à l''expédié ne peut pas être reçue.',
              geg_libelle_produit(v_l.product_id), geg_qte(v_l.qty_received + v_q), geg_qte(v_l.qty_sent)));
          end if;
          insert into stock_transfer_receipts (transfer_line_id, quantity, received_by) values (v_l.id, v_q, p_user) returning id into v_r;
          v_cur := stock_verrouiller(v_l.product_id, v_t.to_warehouse_id);
          perform stock_fixer(v_l.product_id, v_t.to_warehouse_id, v_cur + v_q);
          insert into stock_moves (type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('transfer', v_l.product_id, null, v_t.to_warehouse_id, v_q, v_t.number, 'Réception du transfert', p_user, 'transfer_in', p_transfer, v_r, 'transfert', '+');
          update stock_transfer_lines set qty_received = qty_received + v_q, gap_reason = coalesce(nullif(btrim(v_e ->> 'gap_reason'), ''), gap_reason) where id = v_l.id;
          n := n + 1;
        end loop;
        if n = 0 and not p_close then perform public.geg_refus('Aucune quantité reçue saisie'); end if;
        select sum(qty_sent - qty_received) into v_open from stock_transfer_lines where transfer_id = p_transfer;
        if v_open <= 0 then
          update stock_transfers set status = 'received', received_by = p_user, received_at = now() where id = p_transfer;
        elsif p_close then
          -- réception terminée avec un écart : la marchandise manquante reste « en transit » jusqu'à la validation d'un Admin
          if exists (select 1 from stock_transfer_lines where transfer_id = p_transfer and qty_received < qty_sent and btrim(coalesce(gap_reason, '')) = '') then
            perform public.geg_refus('Indiquez le motif de chaque écart (quantité reçue inférieure à l''expédié)');
          end if;
          update stock_transfers set status = 'gap_pending', received_by = p_user, received_at = now() where id = p_transfer;
        else
          update stock_transfers set status = 'partially_received' where id = p_transfer;
        end if;
        return jsonb_build_object('ok', true, 'status', (select status from stock_transfers where id = p_transfer), 'en_transit', greatest(v_open, 0));
      end $b$ $f$, s, s);

    -- AR-2 : validation de l'écart par un Admin ou Super admin (la quantité manquante cesse d'être en transit)
    execute format($f$
      create or replace function %1$I.transfert_valider_ecart(p_transfer uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v_t record;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valider_ecart', 'Seul un Admin ou un Super admin peut valider un écart de transfert');
        select * into v_t from stock_transfers where id = p_transfer for update;
        if not found then perform public.geg_refus('Transfert introuvable'); end if;
        if v_t.status <> 'gap_pending' then perform public.geg_refus('Ce transfert n''a pas d''écart en attente de validation'); end if;
        if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Justifiez la validation de l''écart'); end if;
        update stock_transfers set status = 'closed', gap_validated_by = p_user, gap_validated_at = now(), gap_note = btrim(p_note) where id = p_transfer;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);

    -- Annulation d'un transfert : seulement tant qu'il n'est pas parti (sinon : réception, puis écart validé)
    execute format($f$
      create or replace function %1$I.transfert_annuler(p_transfer uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.transfert', 'Vos permissions ne permettent pas d''annuler un transfert');
        update stock_transfers set status = 'cancelled' where id = p_transfer and status = 'draft';
        if not found then perform public.geg_refus('Seul un transfert en brouillon (pas encore parti) peut être annulé'); end if;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);

    foreach f in array array['numero_suivant(text,date)', 'disponibilite_verrouiller(uuid[])', 'controle_disponibilite(text,uuid)',
                              'transfert_expedier(uuid,uuid)', 'transfert_receptionner(uuid,jsonb,uuid,boolean)',
                              'transfert_valider_ecart(uuid,uuid,text)', 'transfert_annuler(uuid,uuid)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;
end $do$;

-- -----------------------------------------------------------------------------------------------------------------
-- 5. Garde-fous en base (déclencheurs communs aux deux sociétés)
-- -----------------------------------------------------------------------------------------------------------------
-- AR-1 / M4 / S-05 / R1 : passage d'un devis à « confirmé » et d'une facture à émise (quel que soit le chemin)
create or replace function public.stock_regles_documents() returns trigger
language plpgsql as $$
declare v_missing jsonb; v_products uuid[]; n int; v_emise boolean;
begin
  if tg_table_name = 'invoices' then
    if coalesce(new.number, '') like 'AVR-%' then return new; end if;
    -- S-05 : une facture naît en brouillon ; elle n'est émise que par le passage brouillon → émise (contrôlé ci-dessous)
    if tg_op = 'INSERT' then
      if new.status is distinct from 'draft' then
        perform public.geg_refus('Une facture est créée en brouillon, puis émise (contrôle de disponibilité). Rien n''a été enregistré.');
      end if;
      return new;
    end if;
    v_emise := old.status = 'draft' and new.status in ('sent', 'partial', 'paid');
    if not v_emise then return new; end if;
    -- R1 sur tout passage vers émise (pas seulement brouillon → envoyée)
    execute format('select count(*) from %I.invoice_lines where invoice_id = $1 and product_id is null and line_type <> ''comment''', tg_table_schema) into n using old.id;
    if n > 0 then perform public.geg_refus(format('Facture : %s ligne(s) sans produit du catalogue. Associez chaque ligne à un produit ou service avant d''émettre', n)); end if;
    execute format('select array_agg(distinct product_id) from %I.invoice_lines where invoice_id = $1 and product_id is not null', tg_table_schema) into v_products using old.id;
    execute format('select %I.disponibilite_verrouiller($1)', tg_table_schema) using coalesce(v_products, '{}'::uuid[]);
    execute format('select %I.controle_disponibilite(''facture'', $1)', tg_table_schema) into v_missing using old.id;
    if jsonb_array_length(coalesce(v_missing, '[]'::jsonb)) > 0 then
      perform public.geg_refus('Facture non émise : disponibilité commerciale insuffisante (stock + en transit + achats à recevoir − déjà réservé).',
        jsonb_build_object('code', 'disponibilite', 'manques', v_missing));
    end if;
    return new;

  elsif tg_table_name = 'sales_orders' then
    if old.status = 'draft' and new.status = 'confirmed' then
      execute format('select array_agg(distinct product_id) from %I.sales_order_lines where order_id = $1 and product_id is not null', tg_table_schema) into v_products using old.id;
      execute format('select %I.disponibilite_verrouiller($1)', tg_table_schema) using coalesce(v_products, '{}'::uuid[]);
      execute format('select %I.controle_disponibilite(''devis'', $1)', tg_table_schema) into v_missing using old.id;
      if jsonb_array_length(coalesce(v_missing, '[]'::jsonb)) > 0 then
        perform public.geg_refus('Devis non accepté : disponibilité commerciale insuffisante (stock + en transit + achats à recevoir − déjà réservé).',
          jsonb_build_object('code', 'disponibilite', 'manques', v_missing));
      end if;
    end if;
    return new;
  end if;
  return new;
end $$;

-- S-05 : paiement seulement sur une facture émise (ni brouillon, ni annulée)
create or replace function public.stock_regles_paiements() returns trigger
language plpgsql as $$
declare v_status text;
begin
  execute format('select status from %I.invoices where id = $1', tg_table_schema) into v_status using new.invoice_id;
  if new.invoice_id is not null and coalesce(v_status, '') not in ('sent', 'partial', 'paid') then
    perform public.geg_refus('Paiement refusé : la facture doit être émise (ni brouillon, ni annulée)');
  end if;
  return new;
end $$;

-- S-04 : commande d'achat — statuts « partielle » / « reçue » justifiés par les réceptions ; lignes figées après réception
create or replace function public.stock_regles_achats() returns trigger
language plpgsql as $$
declare v_recu numeric; v_total numeric; v_status text; v_line_recu numeric;
begin
  if tg_table_name = 'purchase_orders' then
    if new.status is not distinct from old.status then return new; end if;
    execute format($q$select coalesce(sum(r.quantity), 0) from %1$I.purchase_reception_lines r join %1$I.purchase_order_lines l on l.id = r.order_line_id where l.order_id = $1$q$, tg_table_schema)
      into v_recu using old.id;
    execute format('select coalesce(sum(quantity), 0) from %I.purchase_order_lines where order_id = $1', tg_table_schema) into v_total using old.id;
    if new.status = 'received' and v_recu < v_total then
      perform public.geg_refus('Le statut « Reçue » est donné par la réception complète des marchandises (réceptionner les quantités).');
    end if;
    if new.status = 'partial' and v_recu <= 0 then
      perform public.geg_refus('Le statut « Partiellement reçue » est donné par une réception.');
    end if;
    if v_recu > 0 and new.status in ('draft', 'sent', 'confirmed', 'ordered', 'in_transit') then
      perform public.geg_refus('Commande déjà réceptionnée : son statut ne peut pas revenir en arrière.');
    end if;
    return new;
  else -- purchase_order_lines
    execute format('select status from %I.purchase_orders where id = $1', tg_table_schema) into v_status
      using case when tg_op = 'DELETE' then old.order_id else new.order_id end;
    if tg_op <> 'INSERT' then
      execute format('select coalesce(sum(quantity), 0) from %I.purchase_reception_lines where order_line_id = $1', tg_table_schema) into v_line_recu using old.id;
    else v_line_recu := 0; end if;
    if tg_op = 'DELETE' and v_line_recu > 0 then perform public.geg_refus('Ligne déjà réceptionnée : elle ne peut pas être supprimée.'); end if;
    if tg_op = 'INSERT' and v_status in ('received', 'cancelled') then perform public.geg_refus('Commande reçue ou annulée : aucune ligne ne peut être ajoutée.'); end if;
    if tg_op = 'UPDATE' and v_line_recu > 0 then
      if new.product_id is distinct from old.product_id or new.order_id is distinct from old.order_id then
        perform public.geg_refus('Ligne déjà réceptionnée : le produit ne peut plus changer.');
      end if;
      if new.quantity < v_line_recu then perform public.geg_refus('La quantité commandée ne peut pas être inférieure à la quantité déjà reçue.'); end if;
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
end $$;

-- S-07 : une ligne de BL porte la même fiche que la ligne de facture (ou de devis) qu'elle livre
create or replace function public.stock_regles_lignes_bl() returns trigger
language plpgsql as $$
declare v_p uuid;
begin
  if new.line_type = 'comment' or new.product_id is null then return new; end if;
  if new.invoice_line_id is not null then
    execute format('select product_id from %I.invoice_lines where id = $1', tg_table_schema) into v_p using new.invoice_line_id;
    if v_p is not null and v_p <> new.product_id then
      perform public.geg_refus('La ligne du bon de livraison doit porter la même fiche que la ligne de facture qu''elle livre.');
    end if;
  end if;
  if new.order_line_id is not null then
    execute format('select product_id from %I.sales_order_lines where id = $1', tg_table_schema) into v_p using new.order_line_id;
    if v_p is not null and v_p <> new.product_id then
      perform public.geg_refus('La ligne du bon de livraison doit porter la même fiche que la ligne de devis qu''elle livre.');
    end if;
  end if;
  return new;
end $$;

-- S-11 / AR-17 : un dépôt qui contient du stock (ou des transferts en cours) ne peut pas être désactivé
create or replace function public.stock_regles_depots() returns trigger
language plpgsql as $$
declare v_q numeric; n int;
begin
  if coalesce(old.is_active, false) and not coalesce(new.is_active, false) then
    execute format('select coalesce(sum(quantity), 0) from %I.stock_levels where warehouse_id = $1', tg_table_schema) into v_q using old.id;
    if v_q <> 0 then perform public.geg_refus(format('Ce dépôt contient encore du stock (%s) : videz-le par un transfert avant de le désactiver.', trim_scale(v_q))); end if;
    execute format($q$select count(*) from %I.stock_transfers where (from_warehouse_id = $1 or to_warehouse_id = $1) and status in ('draft', 'in_transit', 'partially_received', 'gap_pending')$q$, tg_table_schema)
      into n using old.id;
    if n > 0 then perform public.geg_refus('Ce dépôt a des transferts en cours : il ne peut pas être désactivé.'); end if;
  end if;
  if old.kind is distinct from new.kind then perform public.geg_refus('La nature d''un emplacement ne peut pas changer.'); end if;
  return new;
end $$;

-- AR-2 / AR-3 / AR-5 : mouvements manuels limités aux entrées et sorties motivées ; les transferts passent par un bon
-- de transfert, les ajustements par un inventaire validé, les pertes et destructions par une mise au rebut validée.
create or replace function public.stock_regles_mouvements() returns trigger
language plpgsql as $$
begin
  if new.doc_type = 'manual' then
    if new.type not in ('in', 'out') then
      perform public.geg_refus(case new.type
        when 'transfer' then 'Un transfert entre dépôts passe par un bon de transfert (départ, puis réception).'
        when 'adjustment' then 'Un ajustement de stock passe par un inventaire validé.'
        else 'Une perte, une casse ou une destruction passe par une mise au rebut validée par un Admin.' end);
    end if;
    if btrim(coalesce(new.reason, '')) = '' then perform public.geg_refus('Indiquez le motif du mouvement manuel.'); end if;
  end if;
  return new;
end $$;

do $$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- M4 v2 remplace le contrôle d'émission précédent (mêmes règles, étendues aux réservations et à tous les chemins)
    execute format('drop trigger if exists controle_achat_vente on %I.invoices', s);
    execute format('drop trigger if exists stock_regles_documents on %I.invoices', s);
    execute format('create trigger stock_regles_documents before insert or update of status on %I.invoices for each row execute function public.stock_regles_documents()', s);
    execute format('drop trigger if exists stock_regles_documents on %I.sales_orders', s);
    execute format('create trigger stock_regles_documents before update of status on %I.sales_orders for each row execute function public.stock_regles_documents()', s);
    execute format('drop trigger if exists stock_regles_paiements on %I.payments', s);
    execute format('create trigger stock_regles_paiements before insert or update of invoice_id on %I.payments for each row execute function public.stock_regles_paiements()', s);
    execute format('drop trigger if exists stock_regles_achats on %I.purchase_orders', s);
    execute format('create trigger stock_regles_achats before update of status on %I.purchase_orders for each row execute function public.stock_regles_achats()', s);
    execute format('drop trigger if exists stock_regles_achats on %I.purchase_order_lines', s);
    execute format('create trigger stock_regles_achats before insert or update or delete on %I.purchase_order_lines for each row execute function public.stock_regles_achats()', s);
    execute format('drop trigger if exists stock_regles_lignes_bl on %I.delivery_note_lines', s);
    execute format('create trigger stock_regles_lignes_bl before insert or update on %I.delivery_note_lines for each row execute function public.stock_regles_lignes_bl()', s);
    execute format('drop trigger if exists stock_regles_depots on %I.warehouses', s);
    execute format('create trigger stock_regles_depots before update on %I.warehouses for each row execute function public.stock_regles_depots()', s);
    execute format('drop trigger if exists stock_regles_mouvements on %I.stock_moves', s);
    execute format('create trigger stock_regles_mouvements before insert on %I.stock_moves for each row execute function public.stock_regles_mouvements()', s);
    -- S-14 : unicité des nouveaux numéros (index partiel : les doublons historiques éventuels ne sont pas touchés)
    execute format($i$create unique index if not exists delivery_notes_numero_unique on %I.delivery_notes(number) where number like 'BL/%%' and created_at >= '2026-12-04'$i$, s);
    execute format($i$create unique index if not exists purchase_receptions_numero_unique on %I.purchase_receptions(number) where number like 'BR/%%' and created_at >= '2026-12-04'$i$, s);
  end loop;
end $$;

-- -----------------------------------------------------------------------------------------------------------------
-- 6. AR-9 : nouvelles permissions (catalogue de Dev). Les validations sont réservées aux Admins et Super admins.
-- -----------------------------------------------------------------------------------------------------------------
insert into public.permission_catalog (key, module, label, sort, sensitive, customizable, grantable_to_sales_rep) values
  ('stock.transfert', 'Stock', 'Stock : transfert entre dépôts (départ, réception)', 532, false, true, false),
  ('stock.valider_ecart', 'Stock', 'Stock : valider un écart de transfert', 533, false, false, false)
on conflict (key) do update set module = excluded.module, label = excluded.label, sort = excluded.sort, customizable = excluded.customizable, grantable_to_sales_rep = excluded.grantable_to_sales_rep;
insert into public.role_permissions (role, permission_key) values
  ('manager', 'stock.transfert'), ('admin', 'stock.transfert'), ('super_admin', 'stock.transfert'),
  ('admin', 'stock.valider_ecart'), ('super_admin', 'stock.valider_ecart')
on conflict do nothing;
