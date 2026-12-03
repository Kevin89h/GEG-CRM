-- =================================================================================================================
-- Chantier stock (décisions GEG du 03/12/2026) — 3/3 : doublons commerciaux, seuils minimum, relances, confidentialité
-- =================================================================================================================
-- AR-11 : doublons — critère de Kevin (même client + même produit à moins de 5 jours) et critère du comptable
--         (même client + même montant + même date), contrôlés à la validation du devis et à l'émission de la facture ;
--         seconde validation par un Admin ou Super admin ; alertes et approbations tracées ; la transformation d'un
--         devis en sa propre facture ne déclenche pas d'alerte.
-- AR-14 : seuil minimum par référence stockable (20 par défaut, unité de la fiche), alerte si stock physique ≤ seuil,
--         désactivable par référence ; services et remises exclus ; aucune commande automatique.
-- AR-12 / AR-15 : relances J+1 puis quotidiennes des justificatifs signés manquants (responsable, Admins, Super admins).
-- AR-16 : la valeur du stock et le prix d'achat ne peuvent jamais être accordés à un Commercial (même individuellement).
-- Retour arrière : supabase/rollback/20261204140000_chantier_stock_alertes_rollback.sql
-- =================================================================================================================

do $$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format($t$
      create table if not exists %1$I.duplicate_alerts (
        id uuid primary key default gen_random_uuid(),
        doc_kind text not null check (doc_kind in ('devis', 'facture')),
        doc_id uuid not null,
        similaires jsonb not null default '[]'::jsonb,
        status text not null default 'en_attente' check (status in ('en_attente', 'approuve')),
        requested_by uuid, created_at timestamptz not null default now(),
        approved_by uuid, approved_at timestamptz, note text,
        unique (doc_kind, doc_id))$t$, s);
    execute format('alter table %I.duplicate_alerts enable row level security', s);
    execute format('revoke all on %I.duplicate_alerts from anon, authenticated', s);
    execute format('grant select, insert, update on %I.duplicate_alerts to service_role', s);
  end loop;
end $$;

do $do$
declare s text; f text; v_cid uuid;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    -- AR-11 : documents similaires (même nature de document)
    execute format($f$
      create or replace function %1$I.doublons_detecter(p_kind text, p_id uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare v_acc uuid; v_date date; v_amount numeric; v_src uuid; r jsonb;
      begin
        if p_kind = 'devis' then
          select account_id, coalesce((to_jsonb(o) ->> 'date_order')::date, created_at::date) into v_acc, v_date from sales_orders o where id = p_id;
          select coalesce(sum(quantity * unit_price * (1 - coalesce(discount, 0) / 100)), 0) into v_amount from sales_order_lines where order_id = p_id and coalesce(line_type, 'product') <> 'comment';
          with other as (
            select o.id, o.number, coalesce((to_jsonb(o) ->> 'date_order')::date, o.created_at::date) as d, o.status,
                   (select coalesce(sum(l.quantity * l.unit_price * (1 - coalesce(l.discount, 0) / 100)), 0) from sales_order_lines l where l.order_id = o.id and coalesce(l.line_type, 'product') <> 'comment') as amount
            from sales_orders o where o.account_id = v_acc and o.id <> p_id and o.status in ('confirmed', 'invoiced')
          )
          select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'date', x.d, 'amount', x.amount, 'status', x.status,
                   'criteres', to_jsonb(array_remove(array[case when x.kevin then 'produit_5_jours' end, case when x.compta then 'montant_date' end], null)),
                   'produits', x.produits) order by x.d desc), '[]'::jsonb) into r
          from (select o.*, (o.d = v_date and o.amount = v_amount and v_amount <> 0) as compta,
                       exists (select 1 from sales_order_lines a join sales_order_lines b on b.product_id = a.product_id
                               where a.order_id = p_id and b.order_id = o.id and a.product_id is not null) and abs(o.d - v_date) < 5 as kevin,
                       (select jsonb_agg(distinct geg_libelle_produit(a.product_id)) from sales_order_lines a join sales_order_lines b on b.product_id = a.product_id
                        where a.order_id = p_id and b.order_id = o.id and a.product_id is not null) as produits
                from other o) x
          where x.kevin or x.compta;
        else
          select account_id, coalesce(issue_date, created_at::date), order_id into v_acc, v_date, v_src from invoices where id = p_id;
          select coalesce(sum(quantity * unit_price * (1 - coalesce(discount, 0) / 100)), 0) into v_amount from invoice_lines where invoice_id = p_id and coalesce(line_type, 'product') <> 'comment';
          with other as (
            select i.id, i.number, coalesce(i.issue_date, i.created_at::date) as d, i.status, i.order_id,
                   (select coalesce(sum(l.quantity * l.unit_price * (1 - coalesce(l.discount, 0) / 100)), 0) from invoice_lines l where l.invoice_id = i.id and coalesce(l.line_type, 'product') <> 'comment') as amount
            from invoices i where i.account_id = v_acc and i.id <> p_id and i.status in ('sent', 'partial', 'paid') and coalesce(i.number, '') not like 'AVR-%%'
              and i.credit_of is null
          )
          select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'date', x.d, 'amount', x.amount, 'status', x.status,
                   'criteres', to_jsonb(array_remove(array[case when x.kevin then 'produit_5_jours' end, case when x.compta then 'montant_date' end], null)),
                   'produits', x.produits) order by x.d desc), '[]'::jsonb) into r
          from (select o.*, (o.d = v_date and o.amount = v_amount and v_amount <> 0) as compta,
                       exists (select 1 from invoice_lines a join invoice_lines b on b.product_id = a.product_id
                               where a.invoice_id = p_id and b.invoice_id = o.id and a.product_id is not null) and abs(o.d - v_date) < 5 as kevin,
                       (select jsonb_agg(distinct geg_libelle_produit(a.product_id)) from invoice_lines a join invoice_lines b on b.product_id = a.product_id
                        where a.invoice_id = p_id and b.invoice_id = o.id and a.product_id is not null) as produits
                from other o
                -- une facture issue d'un devis n'est pas comparée aux autres factures du même devis (facturation en plusieurs fois)
                where v_src is null or o.order_id is distinct from v_src) x
          where x.kevin or x.compta;
        end if;
        return r;
      end $b$ $f$, s);

    -- AR-11 : signalement tracé (appelé par le serveur après un refus pour doublon) et notification des Admins
    execute format($f$
      create or replace function %1$I.doublon_signaler(p_kind text, p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v_sim jsonb := doublons_detecter(p_kind, p_id); v_num text; v_new boolean;
      begin
        if jsonb_array_length(v_sim) = 0 then return jsonb_build_object('ok', true, 'doublons', 0); end if;
        insert into duplicate_alerts (doc_kind, doc_id, similaires, requested_by) values (p_kind, p_id, v_sim, p_user)
        on conflict (doc_kind, doc_id) do update set similaires = excluded.similaires
        returning (xmax = 0) into v_new;
        if v_new then
          v_num := case when p_kind = 'devis' then (select number from sales_orders where id = p_id) else (select number from invoices where id = p_id) end;
          insert into public.notifications (user_id, type, title, body, link, read)
          select u.id, 'doublon_a_valider', 'Doublon possible à valider',
                 coalesce(v_num, 'Document') || ' ressemble à ' || (select string_agg(e ->> 'number', ', ') from jsonb_array_elements(v_sim) e) || '. Seconde validation requise.',
                 case when p_kind = 'devis' then '/ventes/devis/' else '/ventes/factures/' end || p_id, false
          from geg_destinataires(array['admin', 'super_admin']) u;
        end if;
        return jsonb_build_object('ok', true, 'doublons', jsonb_array_length(v_sim));
      end $b$ $f$, s);

    -- AR-11 : seconde validation par un Admin ou Super admin (tracée)
    execute format($f$
      create or replace function %1$I.doublon_approuver(p_kind text, p_id uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'ventes.doublon_valider', 'Seul un Admin ou un Super admin peut valider un doublon possible');
        if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Indiquez pourquoi ce document n''est pas un doublon'); end if;
        insert into duplicate_alerts (doc_kind, doc_id, similaires, requested_by, status, approved_by, approved_at, note)
        values (p_kind, p_id, doublons_detecter(p_kind, p_id), p_user, 'approuve', p_user, now(), btrim(p_note))
        on conflict (doc_kind, doc_id) do update set status = 'approuve', approved_by = p_user, approved_at = now(), note = btrim(p_note),
          similaires = excluded.similaires;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);

    -- Destinataires des alertes de la société : rôles donnés + Super admins, comptes actifs ayant accès à la société
    select id into v_cid from public.companies where schema_name = s;
    execute format($f$
      create or replace function %1$I.geg_destinataires(p_roles text[]) returns table (id uuid)
      language sql stable set search_path = %1$I, public as $b$
        select p.id from public.profiles p
        where not coalesce(p.is_blocked, false)
          and (p.role = 'super_admin' or (p.role = any (p_roles)
               and (select c.id from public.companies c where c.schema_name = %2$L) = any (coalesce(p.company_access, array[]::uuid[]))))
      $b$ $f$, s, s);

    -- AR-14 : alertes de seuil (stock physique ≤ seuil), avec réservé, disponible et en commande
    execute format($v$
      create or replace view %1$I.stock_alertes_seuil with (security_invoker = true) as
      select p.id as product_id, coalesce(p.min_stock, 20) as seuil, d.physique, d.reserve, d.disponible_immediat, d.achats_a_recevoir as en_commande
      from %1$I.products p
      join %1$I.stock_disponibilite d on d.product_id = p.id
      where coalesce(p.is_active, true) and p.min_stock_alert and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
        and d.physique <= coalesce(p.min_stock, 20)
        -- négoce pur exclu : une référence qui n'a jamais eu de stock physique (achat-revente en direct) n'est pas suivie
        -- tant qu'aucun seuil n'est saisi pour elle ; un seuil saisi la fait entrer dans le suivi
        and (p.min_stock is not null
             or exists (select 1 from %1$I.stock_moves m join %1$I.warehouses w on w.id = coalesce(m.to_warehouse_id, m.from_warehouse_id)
                        where m.product_id = p.id and w.kind = 'physical'))
    $v$, s);
    execute format('revoke all on %I.stock_alertes_seuil from anon, authenticated', s);
    execute format('grant select on %I.stock_alertes_seuil to service_role', s);

    -- AR-14 : notification quotidienne des Managers et Admins de la société : UN récapitulatif par personne et par jour
    -- (nombre de références sous le seuil, les plus critiques nommées), avec le lien vers la liste complète
    execute format($f$
      create or replace function %1$I.seuils_notifier() returns int
      language plpgsql set search_path = %1$I, public as $b$
      declare n int; v_count int; v_body text;
      begin
        select count(*) into v_count from stock_alertes_seuil;
        if v_count = 0 then return 0; end if;
        select string_agg(geg_libelle_produit(a.product_id) || ' : ' || geg_qte(a.physique) || ' (seuil ' || geg_qte(a.seuil)
                          || ', disponible ' || geg_qte(a.disponible_immediat) || ', en commande ' || geg_qte(a.en_commande) || ')', ' ; ')
          into v_body
        from (select * from stock_alertes_seuil order by physique - seuil, physique limit 5) a;
        insert into public.notifications (user_id, type, title, body, link, read)
        select u.id, 'stock_seuil', v_count || ' référence(s) sous le seuil minimum',
               v_body || case when v_count > 5 then ' ; et ' || (v_count - 5) || ' autre(s).' else '.' end,
               '/stock?alertes=seuil&societe=' || %2$L, false
        from geg_destinataires(array['manager', 'admin']) u
        where not exists (select 1 from public.notifications x where x.user_id = u.id and x.type = 'stock_seuil'
                          and x.link = '/stock?alertes=seuil&societe=' || %2$L and x.created_at >= current_date);
        get diagnostics n = row_count;
        return n;
      end $b$ $f$, s, s);

    -- AR-12 / AR-15 : relance des justificatifs signés manquants (J+1, puis chaque jour)
    execute format($f$
      create or replace function %1$I.justificatifs_relancer() returns int
      language plpgsql set search_path = %1$I, public as $b$
      declare d record; n int := 0; v_label text;
      begin
        for d in select * from stock_documents where status = 'a_signer' and proof_expected_from <= now() - interval '1 day'
                   and (last_reminder_at is null or last_reminder_at < now() - interval '20 hours') for update skip locked loop
          v_label := case d.doc_type when 'BL' then 'Bon de livraison' when 'BR' then 'Bon de réception' when 'BT' then 'Bon de transfert'
                       when 'INV' then 'PV d''inventaire' when 'BSI' then 'Bon de sortie interne' when 'BRC' then 'Bon de retour client'
                       when 'BRF' then 'Bon de retour fournisseur' when 'PVR' then 'PV de mise au rebut' else d.doc_type end;
          insert into public.notifications (user_id, type, title, body, link, read)
          select distinct u, 'justificatif_manquant', 'Justificatif signé manquant',
                 v_label || ' ' || coalesce(d.number, '') || ' : document signé non joint depuis ' || (current_date - d.proof_expected_from::date) || ' jour(s).',
                 '/stock/documents?doc=' || d.id, false
          from (select d.responsible_user as u union select id from geg_destinataires(array['admin'])) x where u is not null;
          update stock_documents set last_reminder_at = now() where id = d.id;
          n := n + 1;
        end loop;
        return n;
      end $b$ $f$, s);

    -- STK-11 : fiche de stock par article, dépôt et période, avec solde progressif (tous les mouvements, pièce d'origine)
    execute format($f$
      create or replace function %1$I.fiche_stock(p_product uuid, p_warehouse uuid, p_from date, p_to date)
      returns table (at timestamptz, piece text, doc_type text, doc_id uuid, libelle text, entree numeric, sortie numeric, solde numeric, move_id uuid)
      language sql stable set search_path = %1$I, public as $b$
        with m as (
          select sm.id, sm.created_at, sm.reference, sm.doc_type, sm.doc_id, coalesce(sm.notes, sm.reason, sm.type) as libelle,
                 case when sm.to_warehouse_id = p_warehouse and (sm.type <> 'adjustment' or coalesce(sm.direction, '+') = '+') then sm.quantity else 0 end as e,
                 case when sm.from_warehouse_id = p_warehouse and sm.type <> 'adjustment' then sm.quantity
                      when sm.type = 'adjustment' and sm.direction = '-' and (sm.from_warehouse_id = p_warehouse or sm.to_warehouse_id = p_warehouse) then sm.quantity else 0 end as s
          from stock_moves sm
          where sm.product_id = p_product and (sm.from_warehouse_id = p_warehouse or sm.to_warehouse_id = p_warehouse)
        ), ouverture as (
          select coalesce(sum(e - s), 0) as q from m where p_from is not null and created_at < p_from
        )
        select null::timestamptz, 'Solde au ' || to_char(p_from, 'DD/MM/YYYY'), null, null, 'Report', null, null, (select q from ouverture), null::uuid where p_from is not null
        union all
        select m.created_at, m.reference, m.doc_type, m.doc_id, m.libelle, nullif(m.e, 0), nullif(m.s, 0),
               (select q from ouverture) + sum(m.e - m.s) over (order by m.created_at, m.id), m.id
        from m where (p_from is null or m.created_at >= p_from) and (p_to is null or m.created_at < p_to + 1)
        order by 1 nulls first, 9
      $b$ $f$, s);

    foreach f in array array['doublons_detecter(text,uuid)', 'doublon_signaler(text,uuid,uuid)', 'doublon_approuver(text,uuid,uuid,text)',
                              'geg_destinataires(text[])', 'seuils_notifier()', 'justificatifs_relancer()', 'fiche_stock(uuid,uuid,date,date)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;
end $do$;

-- AR-11 : contrôle à la validation du devis et à l'émission de la facture (sauf approbation tracée)
create or replace function public.stock_regles_doublons() returns trigger
language plpgsql as $$
declare v_kind text; v_sim jsonb; v_ok boolean;
begin
  if tg_table_name = 'invoices' then
    if not (old.status = 'draft' and new.status in ('sent', 'partial', 'paid')) or coalesce(new.number, '') like 'AVR-%' or new.credit_of is not null then return new; end if;
    v_kind := 'facture';
  else
    if not (old.status = 'draft' and new.status = 'confirmed') then return new; end if;
    v_kind := 'devis';
  end if;
  execute format('select exists (select 1 from %I.duplicate_alerts where doc_kind = $1 and doc_id = $2 and status = ''approuve'')', tg_table_schema)
    into v_ok using v_kind, new.id;
  if v_ok then return new; end if;
  execute format('select %I.doublons_detecter($1, $2)', tg_table_schema) into v_sim using v_kind, new.id;
  if jsonb_array_length(v_sim) > 0 then
    perform public.geg_refus(case when v_kind = 'devis' then 'Doublon possible : un devis semblable existe déjà pour ce client.'
                                  else 'Doublon possible : une facture semblable existe déjà pour ce client.' end
                             || ' Une seconde validation par un Admin ou un Super admin est nécessaire.',
                             jsonb_build_object('code', 'doublon', 'similaires', v_sim));
  end if;
  return new;
end $$;

do $$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_regles_doublons on %I.invoices', s);
    execute format('create trigger stock_regles_doublons before update of status on %I.invoices for each row execute function public.stock_regles_doublons()', s);
    execute format('drop trigger if exists stock_regles_doublons on %I.sales_orders', s);
    execute format('create trigger stock_regles_doublons before update of status on %I.sales_orders for each row execute function public.stock_regles_doublons()', s);
  end loop;
end $$;

-- AR-9 / AR-11 / AR-14 / AR-16 : permissions
insert into public.permission_catalog (key, module, label, sort, sensitive, customizable, grantable_to_sales_rep) values
  ('ventes.doublon_valider', 'Ventes', 'Devis et factures : valider un doublon possible (seconde validation)', 224, false, false, false),
  ('stock.seuils', 'Stock', 'Stock : modifier les seuils minimum', 538, false, true, false)
on conflict (key) do update set module = excluded.module, label = excluded.label, sort = excluded.sort, customizable = excluded.customizable, grantable_to_sales_rep = excluded.grantable_to_sales_rep;
insert into public.role_permissions (role, permission_key) values
  ('admin', 'ventes.doublon_valider'), ('super_admin', 'ventes.doublon_valider'),
  ('manager', 'stock.seuils'), ('admin', 'stock.seuils'), ('super_admin', 'stock.seuils')
on conflict do nothing;
-- AR-16 : jamais de valeur ni de coût pour un Commercial, même par permission individuelle (filtre de effective_permissions)
update public.permission_catalog set grantable_to_sales_rep = false where key in ('stock.valeur', 'produits.prix_achat');

-- AR-12 / AR-15 : espace PRIVÉ des justificatifs signés (lecture par lien temporaire émis par le serveur uniquement)
insert into storage.buckets (id, name, public) values ('stock-justificatifs', 'stock-justificatifs', false)
on conflict (id) do update set public = false;
