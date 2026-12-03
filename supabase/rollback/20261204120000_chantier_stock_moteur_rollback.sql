-- =================================================================================================================
-- Retour arrière de 20261204120000_chantier_stock_moteur (chantier stock 1/3)
-- =================================================================================================================
-- À exécuter APRÈS le retour arrière de 20261204130000 (2/3), et après la sauvegarde complète de la base.
-- Principes : aucune donnée métier supprimée. Les colonnes ajoutées (lien facture → devis, type d'avoir, etc.) sont
-- conservées : l'ancien code les ignore. Les tables de transfert sont conservées si elles contiennent des documents.
-- Refus si un transfert est en cours de route (la marchandise partie ne serait plus visible nulle part).
-- =================================================================================================================
begin;

do $chk$
declare s text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    if to_regclass(s || '.stock_transfers') is not null then
      execute format($q$select count(*) from %I.stock_transfers where status in ('in_transit', 'partially_received', 'gap_pending')$q$, s) into n;
      if n > 0 then
        raise exception '% : % transfert(s) en cours de route. Réceptionnez-les ou validez leurs écarts avant le retour arrière.', s, n;
      end if;
    end if;
  end loop;
end $chk$;

-- 1. Déclencheurs du chantier ; rétablissement du contrôle M4 d'origine à l'émission
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_regles_documents on %I.invoices', s);
    execute format('drop trigger if exists stock_regles_documents on %I.sales_orders', s);
    execute format('drop trigger if exists stock_regles_paiements on %I.payments', s);
    execute format('drop trigger if exists stock_regles_achats on %I.purchase_orders', s);
    execute format('drop trigger if exists stock_regles_achats on %I.purchase_order_lines', s);
    execute format('drop trigger if exists stock_regles_lignes_bl on %I.delivery_note_lines', s);
    execute format('drop trigger if exists stock_regles_depots on %I.warehouses', s);
    execute format('drop trigger if exists stock_regles_mouvements on %I.stock_moves', s);
    if to_regprocedure('public.controle_achat_vente_emission()') is not null then
      execute format('drop trigger if exists controle_achat_vente on %I.invoices', s);
      execute format('create trigger controle_achat_vente before update of status on %I.invoices for each row execute function public.controle_achat_vente_emission()', s);
    end if;
    execute format('drop index if exists %I.delivery_notes_numero_unique', s);
    execute format('drop index if exists %I.purchase_receptions_numero_unique', s);
  end loop;
end $do$;
drop function if exists public.stock_regles_documents();
drop function if exists public.stock_regles_paiements();
drop function if exists public.stock_regles_achats();
drop function if exists public.stock_regles_lignes_bl();
drop function if exists public.stock_regles_depots();
drop function if exists public.stock_regles_mouvements();

-- 2. Fonctions du moteur (transferts, numérotation, disponibilité)
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach f in array array['numero_suivant(text,date)', 'disponibilite_verrouiller(uuid[])', 'controle_disponibilite(text,uuid)',
                              'transfert_expedier(uuid,uuid)', 'transfert_receptionner(uuid,jsonb,uuid,boolean)',
                              'transfert_valider_ecart(uuid,uuid,text)', 'transfert_annuler(uuid,uuid)'] loop
      execute format('drop function if exists %I.%s', s, f);
    end loop;
    execute format('drop table if exists %I.document_counters', s);
  end loop;
end $do$;

-- 3. Vues : disponibilité supprimée, livraison des factures rétablie dans sa version du 24/11
do $do$
declare s text; v_hl text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop view if exists %I.stock_disponibilite', s);
    execute format('drop view if exists %I.stock_engagements', s);
    -- correspondances historiques validées : seulement là où la table existe (déploiement ciblé « stock » : pas encore)
    v_hl := case when to_regclass(s || '.historical_line_links') is not null
      then format('left join %I.historical_line_links hl on il.product_id is null and hl.line_table = ''invoice_lines'' and hl.line_id = il.id and hl.status = ''validated''', s)
      else 'left join (select null::uuid as product_id) hl on false' end;
    execute format('drop view if exists %I.invoice_delivery_status', s);
    execute format('drop view if exists %I.invoice_line_delivery', s);
    execute format($v$
      create or replace view %1$I.invoice_line_delivery with (security_invoker = true) as
      with lines as (
        select il.id as invoice_line_id, il.invoice_id, il.position, il.description, il.quantity,
               coalesce(il.product_id, hl.product_id) as product_id
        from %1$I.invoice_lines il
        %2$s
        where il.line_type <> 'comment' and il.quantity > 0
      ), goods as (
        select l.* from lines l left join %1$I.products p on p.id = l.product_id
        where l.product_id is null or coalesce(p.product_type, 'storable') in ('storable', 'consumable')
      ), dn as (
        select d.invoice_id, dl.invoice_line_id, dl.product_id, dl.description, dl.quantity
        from %1$I.delivery_note_lines dl join %1$I.delivery_notes d on d.id = dl.delivery_note_id
        where d.status = 'delivered' and d.invoice_id is not null and dl.line_type <> 'comment' and dl.quantity > 0
      ), linked as (
        select invoice_line_id, sum(quantity) as q from dn where invoice_line_id is not null group by 1
      ), hist as (
        select invoice_id, product_id, sum(quantity) as q from dn where invoice_line_id is null and product_id is not null group by 1, 2
      ), histdesc as (
        select invoice_id, btrim(lower(description)) as d, sum(quantity) as q from dn where invoice_line_id is null and product_id is null group by 1, 2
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
               a.linked_q + least(a.open_q, greatest(coalesce(case when a.product_id is not null then h.q else hd.q end, 0) - a.before_q, 0)) as delivered
        from alloc a
        left join hist h on a.product_id is not null and h.invoice_id = a.invoice_id and h.product_id = a.product_id
        left join histdesc hd on a.product_id is null and hd.invoice_id = a.invoice_id and hd.d = btrim(lower(a.description))
      )
      select res.*, greatest(res.quantity - res.delivered, 0) as remaining from res
    $v$, s, v_hl);

    execute format($v$
      create or replace view %1$I.invoice_delivery_status with (security_invoker = true) as
      select i.id as invoice_id, i.status as invoice_status,
             coalesce(sum(x.quantity), 0) as goods_qty,
             coalesce(sum(x.delivered), 0) as delivered_qty,
             coalesce(sum(x.remaining), 0) as remaining_qty,
             case when i.status = 'cancelled' then 'annulee'
                  when i.status = 'draft' then 'brouillon'
                  when coalesce(i.number, '') like 'AVR-%%' then 'avoir'
                  when count(x.invoice_line_id) = 0 then 'sans_marchandise'
                  when coalesce(sum(x.delivered), 0) <= 0 then 'non_livree'
                  when coalesce(sum(x.remaining), 0) <= 0 then 'livree'
                  else 'partielle' end as delivery_state,
             (select count(*) from %1$I.delivery_notes d where d.invoice_id = i.id and d.status = 'draft') as draft_notes
      from %1$I.invoices i
      left join %1$I.invoice_line_delivery x on x.invoice_id = i.id
      group by i.id, i.status, i.number
    $v$, s);

    execute format('revoke all on %I.invoice_line_delivery, %I.invoice_delivery_status from anon, authenticated', s, s);
    -- lus par le serveur uniquement (jamais directement depuis le navigateur, quelle que soit la société)
    execute format('grant select on %I.invoice_line_delivery, %I.invoice_delivery_status to service_role', s, s);
  end loop;
end $do$;

-- 4. S-09 : droits et règles d'écriture d'origine sur les tables de stock
do $do$
declare s text; p record;
begin
  -- droits et règles exacts d'avant le chantier, sauvegardés par la migration (variables selon l'environnement)
  if to_regclass('public.geg_politiques_sauvegardees') is null then
    raise exception 'Sauvegarde des droits introuvable (public.geg_politiques_sauvegardees) : retour arrière interrompu.';
  end if;
  for p in select * from public.geg_politiques_sauvegardees where migration = '20261204120000' order by id loop
    if p.policyname not like '(droit) %' then
      execute format('drop policy if exists %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    end if;
    execute p.definition;
  end loop;
  delete from public.geg_politiques_sauvegardees where migration = '20261204120000';
end $do$;

-- 5. Dépôts : contrainte d'origine si aucun emplacement isolé n'existe ; tables de transfert vides supprimées
do $do$
declare s text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format($q$select count(*) from %I.warehouses where kind = 'isolated'$q$, s) into n;
    if n = 0 then
      execute format('alter table %I.warehouses drop constraint if exists warehouses_kind_check', s);
      execute format($c$alter table %I.warehouses add constraint warehouses_kind_check check (kind in ('physical', 'direct'))$c$, s);
    else
      raise notice '% : % emplacement(s) isolé(s) conservé(s) (contrainte élargie maintenue)', s, n;
    end if;
    execute format('select count(*) from %I.stock_transfers', s) into n;
    if n = 0 then
      execute format('drop table if exists %I.stock_transfer_receipts, %I.stock_transfer_lines, %I.stock_transfers', s, s, s);
    else
      raise notice '% : % bon(s) de transfert conservé(s) pour l''historique', s, n;
    end if;
  end loop;
end $do$;

-- 6. Permissions ajoutées par le chantier
delete from public.user_permission_overrides where permission_key in ('stock.transfert', 'stock.valider_ecart');
delete from public.role_permissions where permission_key in ('stock.transfert', 'stock.valider_ecart');
delete from public.permission_catalog where key in ('stock.transfert', 'stock.valider_ecart');
drop function if exists public.geg_exiger_droit(uuid, text, text, text);
drop function if exists public.geg_a_le_droit(uuid, text, text);

notify pgrst, 'reload schema';
commit;
