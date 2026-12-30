-- Recette parcours 1, décisions GEG du 29/12/2026. Les deux sociétés. Aucune donnée historique n'est convertie ni réécrite.
-- 1. Confidentialité (AR-16) : factures et paiements fournisseurs, historique des achats, coût des mouvements, prix d'achat des
--    anciens conditionnements illisibles par un accès direct avec une session utilisateur ; droits sur les factures fournisseurs
--    non accordables à un Commercial ; anciennes pièces d'achat du stockage lisibles avec le droit « prix d'achat ».
-- 2. Coûts définitifs (AR-6) : montants définitifs par frais et pour la marchandise, aperçu, recalcul du CUMP plafonné à la
--    quantité encore détenue, part déjà sortie consignée « à confirmer avec le comptable », anciennes valeurs conservées.
-- 4. Mouvements exceptionnels : bon MEX numéroté par le CRM, motif et justificatif obligatoires, validation Admin, mouvements
--    de stock non modifiables ; l'ancienne saisie directe est fermée. Les anciens mouvements restent sans référence.
-- 5. Fiches produits : suppression seulement si jamais utilisée ; désactivation seulement sans stock ni opération en cours.
-- 6. Régime fiscal obligatoire avant validation d'une commande ; taux choisis parmi des paramètres confirmés par le comptable
--    (table VIDE à la livraison : aucun taux inventé) ; justification des exonérations.
-- 8. Catégories Graisse/Graisses et Lubrifiant/Lubrifiants : fiches rattachées à une seule catégorie, l'autre gardée en trace.
-- Retour arrière : supabase/rollback/20261229120000_recette_p1_decisions_rollback.sql

-- =============================================================================================== structure
do $do$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- 2. coûts définitifs
    execute format('alter table %I.purchase_costs add column if not exists amount_provisional numeric, add column if not exists invoice_ref text', s);
    execute format('alter table %I.purchase_costs drop constraint if exists purchase_costs_type_check', s);
    execute format($t$alter table %I.purchase_costs add constraint purchase_costs_type_check check (type = any (array['transport_maritime', 'transport_routier',
      'douane', 'tva_avance', 'transport_entrepot', 'dechargement', 'autre', 'assurance', 'ecart_prix'])) not valid$t$, s);
    execute format('alter table %I.purchase_reception_lines add column if not exists cost_unit_initial numeric', s);
    execute format($t$
      create table if not exists %1$I.purchase_cost_closures (
        id uuid primary key default gen_random_uuid(),
        order_id uuid not null unique references %1$I.purchase_orders(id),
        closed_at timestamptz not null default now(), closed_by uuid not null, note text not null,
        goods_ordered numeric, goods_final numeric, goods_invoice_ref text,
        costs_before jsonb not null, costs_after jsonb not null,
        lines jsonb not null,                    -- par ligne reçue : coût avant / après, part détenue, part déjà sortie et son écart
        gap_held numeric not null default 0,     -- écart porté sur le stock encore détenu (CUMP recalculé)
        gap_out numeric not null default 0,      -- écart des quantités déjà sorties : jamais comptabilisé automatiquement
        gap_out_status text not null default 'a_confirmer_comptable' check (gap_out_status in ('sans_objet', 'a_confirmer_comptable')))$t$, s);
    -- 4. mouvements exceptionnels
    execute format($t$
      create table if not exists %1$I.stock_exceptional_moves (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        direction text not null check (direction in ('in', 'out')),
        warehouse_id uuid not null references %1$I.warehouses(id),
        reason text not null check (btrim(reason) <> ''),
        attachments jsonb not null default '[]'::jsonb,
        status text not null default 'brouillon' check (status in ('brouillon', 'valide', 'annule')),
        created_by uuid, created_at timestamptz not null default now(),
        validated_by uuid, validated_at timestamptz,
        refused_by uuid, refused_at timestamptz, refusal_note text)$t$, s);
    execute format($t$
      create table if not exists %1$I.stock_exceptional_move_lines (
        id uuid primary key default gen_random_uuid(),
        move_id uuid not null references %1$I.stock_exceptional_moves(id) on delete cascade,
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        unit_cost numeric)$t$, s);
    execute format('alter table %I.stock_documents drop constraint if exists stock_documents_doc_type_check', s);
    execute format($t$alter table %I.stock_documents add constraint stock_documents_doc_type_check check (doc_type in ('BC', 'BL', 'BR', 'BT', 'INV', 'BSI', 'BRC', 'BRF', 'PVR', 'MEX'))$t$, s);
    -- 6. paramètres fiscaux confirmés et régime de la commande
    execute format($t$
      create table if not exists %1$I.purchase_tax_params (
        id uuid primary key default gen_random_uuid(),
        label text not null check (btrim(label) <> ''),
        nature text not null check (nature in ('recuperable', 'non_recuperable')),
        rate numeric not null check (rate > 0 and rate <= 100),
        in_stock_cost boolean not null default false,
        confirmed_by text not null check (btrim(confirmed_by) <> ''), confirmed_on date not null, source text not null check (btrim(source) <> ''),
        is_active boolean not null default true,
        created_by uuid, created_at timestamptz not null default now(), closed_by uuid, closed_at timestamptz,
        check (nature = 'non_recuperable' or not in_stock_cost))$t$, s);
    execute format($t$alter table %1$I.purchase_orders
      add column if not exists tax_regime text check (tax_regime in ('sans_taxe', 'recuperable', 'non_recuperable')),
      add column if not exists tax_param_id uuid references %1$I.purchase_tax_params(id),
      add column if not exists tax_rate numeric, add column if not exists tax_in_cost boolean not null default false,
      add column if not exists tax_justification text$t$, s);
    -- 8. catégories
    execute format('alter table %1$I.product_categories add column if not exists merged_into uuid references %1$I.product_categories(id), add column if not exists merged_at timestamptz, add column if not exists merged_products uuid[]', s);
    foreach t in array array['purchase_cost_closures', 'stock_exceptional_moves', 'stock_exceptional_move_lines', 'purchase_tax_params'] loop
      execute format('alter table %I.%I enable row level security', s, t);
      execute format('revoke all on %I.%I from anon, authenticated', s, t);
      execute format('grant select, insert, update, delete on %I.%I to service_role', s, t);
      execute format('drop trigger if exists audit_row on %I.%I', s, t);
      execute format('create trigger audit_row after insert or update or delete on %I.%I for each row execute function public.audit_row()', s, t);
    end loop;
  end loop;
end $do$;

-- =============================================================================================== 1. confidentialité
do $do$
declare s text; t text; x record; cols text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach t in array array['supplier_invoices', 'supplier_invoice_lines', 'supplier_payments', 'supplier_invoice_totals', 'purchase_order_events', 'purchase_landed_costs'] loop
      if to_regclass(s || '.' || t) is not null then execute format('revoke all on %I.%I from anon, authenticated', s, t); end if;
    end loop;
    for x in select * from (values
      ('stock_moves', array['unit_cost']), ('product_packaging', array['buy_price', 'buy_price_currency']),
      ('purchase_orders', array['freight_cost', 'insurance_cost', 'pret_montant', 'commission_client', 'total', 'tax_regime', 'tax_param_id', 'tax_rate', 'tax_in_cost', 'tax_justification']),
      ('purchase_order_lines', array['fob_unit_price', 'unit_price']),
      ('purchase_reception_lines', array['unit_price', 'cost_unit', 'cost_unit_original', 'exchange_rate', 'cost_unit_initial'])
    ) as v(tbl, hidden) loop
      continue when to_regclass(s || '.' || x.tbl) is null;
      select string_agg(quote_ident(attname), ', ' order by attnum) into cols
      from pg_attribute where attrelid = to_regclass(s || '.' || x.tbl) and attnum > 0 and not attisdropped and attname <> all (x.hidden)
        and has_column_privilege('authenticated', attrelid, attnum, 'SELECT');
      continue when cols is null;
      execute format('revoke select on %I.%I from authenticated', s, x.tbl);
      execute format('grant select (%s) on %I.%I to authenticated', cols, s, x.tbl);
    end loop;
  end loop;
end $do$;
update public.permission_catalog set grantable_to_sales_rep = false
where key in ('factures_fournisseurs.voir', 'factures_fournisseurs.gerer', 'factures_fournisseurs.annuler', 'paiements_fournisseurs.enregistrer');
do $do$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can read documents') then
    alter policy "Authenticated users can read documents" on storage.objects using (bucket_id = 'documents'
      and (name not like 'achats/%' or public.has_any_permission(array['produits.prix_achat'], 'geg_guinee') or public.has_any_permission(array['produits.prix_achat'], 'geg_singapore')));
  end if;
end $do$;

-- =============================================================================================== 2. et 6. coûts
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- Même règle qu'avant (voir 20261204130000) ; seule addition : la taxe NON récupérable, si et seulement si le paramètre
    -- confirmé par le comptable dit qu'elle entre dans le coût du stock. Base : marchandises remisées et frais facturés par le
    -- fournisseur, hors frais exclus du coût (assurance, avance de TVA).
    execute format($f$
      create or replace function %1$I.cout_approche(p_line uuid, p_date date) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare l record; v_tot numeric; v_rate numeric; v_costs numeric := 0; c record; v_r numeric; v_unit numeric; v_tax numeric := 0; v_sup jsonb := '[]'::jsonb;
      begin
        select pl.quantity, pl.fob_unit_price, pl.order_id, o.global_discount_pct, o.currency, o.tax_regime, o.tax_rate, o.tax_in_cost into l
        from purchase_order_lines pl join purchase_orders o on o.id = pl.order_id where pl.id = p_line;
        if not found then return null; end if;
        select sum(quantity * fob_unit_price) into v_tot from purchase_order_lines where order_id = l.order_id;
        v_rate := taux_vers_societe(l.currency, p_date);
        if l.tax_regime = 'non_recuperable' and l.tax_in_cost then
          v_tax := coalesce(l.tax_rate, 0) / 100;
          v_sup := coalesce((select payload -> 'supplier_cost_ids' from purchase_order_events where order_id = l.order_id and event_type = 'terms' order by created_at desc limit 1), '[]'::jsonb);
        end if;
        for c in select id, type, amount, coalesce(currency, l.currency) cur from purchase_costs
                 where order_id = l.order_id and coalesce(type, '') not in ('assurance', 'tva_avance') loop
          v_r := taux_vers_societe(c.cur, p_date);
          if v_r is null then v_costs := null; exit; end if;
          v_costs := v_costs + c.amount * v_r * case when v_tax > 0 and (c.type = 'ecart_prix' or v_sup ? c.id::text) then 1 + v_tax else 1 end;
        end loop;
        if v_rate is null or v_costs is null then
          return jsonb_build_object('company', null, 'original', null, 'rate', v_rate, 'currency', l.currency);
        end if;
        v_unit := l.fob_unit_price * (1 - coalesce(l.global_discount_pct, 0) / 100) * v_rate * (1 + v_tax)
                  + case when coalesce(v_tot, 0) > 0 then l.fob_unit_price * v_costs / v_tot else 0 end;
        return jsonb_build_object('company', v_unit, 'original', case when v_rate > 0 then v_unit / v_rate end, 'rate', v_rate, 'currency', l.currency);
      end $b$ $f$, s);

    -- Finalisation des coûts d'une commande.
    -- p_costs : [{id, amount, invoice_ref}] pour un frais déjà saisi, [{type, label, amount, currency, invoice_ref}] pour un nouveau.
    -- p_goods : {amount, invoice_ref} montant HT définitif des marchandises (devise de la commande) ; l'écart devient un frais « ecart_prix ».
    -- p_preview : même calcul, puis tout est annulé (rien n'est écrit).
    -- Quantité détenue : au plus la quantité valorisée du produit, partagée entre les réceptions de la commande (jamais comptée deux fois).
    -- Les sorties passées, leurs coûts et l'historique ne sont jamais réécrits : l'écart qui leur revient est seulement consigné.
    execute format($f$
      create or replace function %1$I.achats_finaliser_couts(p_order uuid, p_costs jsonb, p_goods jsonb, p_user uuid, p_note text,
                                                             p_partial boolean default false, p_preview boolean default false) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare o record; r record; v record; c jsonb; v_cost record; v_c jsonb; v_rest numeric; v_before jsonb; v_after jsonb; v_goods numeric; v_final numeric;
              v_new numeric; v_rate numeric; v_left jsonb := '{}'::jsonb; v_hold numeric; v_back numeric; v_out numeric; v_cump numeric; v_lines jsonb := '[]'::jsonb;
              v_gh numeric := 0; v_go numeric := 0; v_n int := 0; v_id uuid; v_res jsonb; v_unknown boolean := false;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valeur_corriger', 'Seul un Admin ou un Super admin peut rendre les coûts définitifs');
        select * into o from purchase_orders where id = p_order for update;
        if not found then perform public.geg_refus('Commande introuvable'); end if;
        if o.costs_final then perform public.geg_refus('Les coûts de cette commande sont déjà définitifs'); end if;
        if o.status = 'cancelled' then perform public.geg_refus('Commande annulée : ses coûts ne se finalisent pas'); end if;
        if not exists (select 1 from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id where pr.order_id = p_order and rl.product_id is not null) then
          perform public.geg_refus('Aucune marchandise reçue : les coûts se finalisent après la réception.');
        end if;
        select coalesce(sum(greatest(quantity - coalesce(qty_received, 0), 0)), 0) into v_rest from purchase_order_lines where order_id = p_order and product_id is not null;
        if not coalesce(p_preview, false) then
          if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Indiquez le justificatif de la finalisation (factures définitives reçues).'); end if;
          if v_rest > 0 and not coalesce(p_partial, false) then
            perform public.geg_refus(format('Il reste %%s unité(s) à recevoir : confirmez la finalisation avant la réception complète.', trim_scale(v_rest)), jsonb_build_object('code', 'reception_partielle'));
          end if;
        end if;

        begin
          select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'label', label, 'amount', amount, 'currency', currency) order by id), '[]'::jsonb) into v_before from purchase_costs where order_id = p_order;
          for c in select * from jsonb_array_elements(coalesce(p_costs, '[]'::jsonb)) loop
            if (c ->> 'amount') is null or (c ->> 'amount')::numeric < 0 then perform public.geg_refus('Montant définitif invalide : saisissez un montant positif, ou 0 si le frais n''a pas été facturé.'); end if;
            if nullif(c ->> 'id', '') is not null then
              select * into v_cost from purchase_costs where id = (c ->> 'id')::uuid and order_id = p_order;
              if not found then perform public.geg_refus('Un frais a été modifié entre-temps : rechargez la page.'); end if;
              update purchase_costs set amount_provisional = coalesce(amount_provisional, amount), amount = (c ->> 'amount')::numeric, invoice_ref = nullif(btrim(coalesce(c ->> 'invoice_ref', '')), '') where id = v_cost.id;
            else
              if (c ->> 'type') = 'ecart_prix' then perform public.geg_refus('Nature de frais inconnue'); end if;
              insert into purchase_costs (order_id, type, label, amount, currency, created_by, invoice_ref)
              values (p_order, c ->> 'type', coalesce(nullif(btrim(coalesce(c ->> 'label', '')), ''), c ->> 'type'), (c ->> 'amount')::numeric, coalesce(nullif(c ->> 'currency', ''), o.currency), p_user, nullif(btrim(coalesce(c ->> 'invoice_ref', '')), ''));
            end if;
          end loop;
          select coalesce(sum(quantity * fob_unit_price), 0) * (1 - coalesce(o.global_discount_pct, 0) / 100) into v_goods from purchase_order_lines where order_id = p_order;
          v_final := coalesce((p_goods ->> 'amount')::numeric, v_goods);
          if v_final < 0 then perform public.geg_refus('Montant définitif des marchandises invalide'); end if;
          if v_final <> v_goods then
            if v_goods = 0 then perform public.geg_refus('Marchandises commandées à prix nul : l''écart ne peut pas être réparti.'); end if;
            insert into purchase_costs (order_id, type, label, amount, currency, created_by, invoice_ref)
            values (p_order, 'ecart_prix', 'Écart entre la facture définitive du fournisseur et la commande', v_final - v_goods, o.currency, p_user, nullif(btrim(coalesce(p_goods ->> 'invoice_ref', '')), ''));
          end if;

          for r in select rl.*, pr.received_at, pr.number as reception from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id
                   where pr.order_id = p_order and rl.product_id is not null order by pr.received_at, rl.created_at, rl.id loop
            v_c := cout_approche(r.order_line_id, r.received_at::date);
            v_rate := (v_c ->> 'rate')::numeric; v_new := (v_c ->> 'company')::numeric;
            if v_new is null then perform public.geg_refus('Taux de change manquant (devise de la commande ou d''un frais) : saisissez-le avant de rendre les coûts définitifs.'); end if;
            if v_new < 0 then perform public.geg_refus('Le coût définitif d''un produit serait négatif : vérifiez les montants saisis.'); end if;
            insert into stock_valuation (product_id) values (r.product_id) on conflict do nothing;
            select * into v from stock_valuation where product_id = r.product_id for update;
            if not v_left ? r.product_id::text then v_left := v_left || jsonb_build_object(r.product_id::text, coalesce(v.quantity_valued, 0)); end if;
            select coalesce(sum(sl.quantity), 0) into v_back from supplier_return_lines sl join supplier_returns sr on sr.id = sl.return_id where sl.reception_line_id = r.id and sr.status = 'valide';
            v_cump := v.unit_cost;
            if r.cost_unit is null then
              -- reçu sans coût connu (taux manquant à la réception) : la part encore détenue et non valorisée l'est maintenant
              v_unknown := true;
              v_hold := least(greatest(r.quantity - v_back, 0), greatest(v.quantity - v.quantity_valued, 0));
              if v_hold > 0 then
                v_cump := (coalesce(v.unit_cost, 0) * v.quantity_valued + v_new * v_hold) / (v.quantity_valued + v_hold);
                insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate, provisional,
                                                qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
                values (r.product_id, 'correction', 'reception', r.reception_id, v_hold, v_new, o.currency, (v_c ->> 'original')::numeric, v_rate, false,
                        v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued + v_hold, v_cump, p_user, coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (coût inconnu à la réception)');
                update stock_valuation set quantity_valued = quantity_valued + v_hold, unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
                v_n := v_n + 1;
              end if;
            else
              v_hold := least(greatest(r.quantity - v_back, 0), (v_left ->> r.product_id::text)::numeric);
              v_left := v_left || jsonb_build_object(r.product_id::text, (v_left ->> r.product_id::text)::numeric - v_hold);
              if v_new <> r.cost_unit and v_hold > 0 then
                v_cump := (coalesce(v.unit_cost, 0) * v.quantity_valued + (v_new - r.cost_unit) * v_hold) / v.quantity_valued;
                if v_cump < 0 then perform public.geg_refus('Le coût moyen d''un produit deviendrait négatif : vérifiez les montants saisis.'); end if;
                insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate, provisional,
                                                qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
                values (r.product_id, 'correction', 'reception', r.reception_id, v_hold, v_new, o.currency, (v_c ->> 'original')::numeric, v_rate, false,
                        v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued, v_cump, p_user, coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (ancien coût ' || trim_scale(round(r.cost_unit, 4)) || ')');
                update stock_valuation set unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
                v_n := v_n + 1;
              end if;
            end if;
            v_out := greatest(r.quantity - v_back - v_hold, 0);
            v_lines := v_lines || jsonb_build_object('product_id', r.product_id, 'product', geg_libelle_produit(r.product_id), 'reception', r.reception, 'reception_line_id', r.id, 'quantity', r.quantity,
              'cost_before', r.cost_unit, 'cost_after', v_new, 'held', v_hold, 'returned', v_back, 'out', v_out,
              'gap_held', case when r.cost_unit is not null then (v_new - r.cost_unit) * v_hold end, 'gap_out', case when r.cost_unit is not null then (v_new - r.cost_unit) * v_out end,
              'cump_before', v.unit_cost, 'cump_after', v_cump);
            if r.cost_unit is not null then v_gh := v_gh + (v_new - r.cost_unit) * v_hold; v_go := v_go + (v_new - r.cost_unit) * v_out; end if;
            update purchase_reception_lines set cost_unit_initial = coalesce(cost_unit_initial, cost_unit), cost_unit = v_new, cost_unit_original = (v_c ->> 'original')::numeric,
                   exchange_rate = v_rate, cost_provisional = false where id = r.id;
          end loop;

          select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'label', label, 'amount', amount, 'currency', currency, 'invoice_ref', invoice_ref) order by id), '[]'::jsonb) into v_after from purchase_costs where order_id = p_order;
          v_res := jsonb_build_object('ok', true, 'corrections', v_n, 'lines', v_lines, 'goods_ordered', v_goods, 'goods_final', v_final, 'gap_held', v_gh, 'gap_out', v_go, 'remaining', v_rest, 'unknown_cost', v_unknown);
          if coalesce(p_preview, false) then raise exception 'apercu' using errcode = 'GP001'; end if;
          insert into purchase_cost_closures (order_id, closed_by, note, goods_ordered, goods_final, goods_invoice_ref, costs_before, costs_after, lines, gap_held, gap_out, gap_out_status)
          values (p_order, p_user, btrim(p_note), v_goods, v_final, nullif(btrim(coalesce(p_goods ->> 'invoice_ref', '')), ''), v_before, v_after, v_lines, v_gh, v_go,
                  case when exists (select 1 from jsonb_array_elements(v_lines) x where (x ->> 'out')::numeric > 0) then 'a_confirmer_comptable' else 'sans_objet' end) returning id into v_id;
          update purchase_orders set costs_final = true where id = p_order;
          insert into purchase_order_events (order_id, event_type, payload, user_id) values (p_order, 'costs_final', jsonb_build_object('closure_id', v_id, 'notes', btrim(p_note)), p_user);
        exception when sqlstate 'GP001' then null;
        end;
        return v_res;
      end $b$ $f$, s, s);
    -- ancien nom conservé : mêmes contrôles, montants déjà saisis repris tels quels
    execute format($f$
      create or replace function %1$I.cump_couts_definitifs(p_order uuid, p_user uuid, p_note text) returns jsonb
      language sql set search_path = %1$I, public as $b$ select achats_finaliser_couts(p_order, null, null, p_user, coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs'), true, false) $b$ $f$, s);

    -- ============================================================================================= 4. mouvements exceptionnels
    execute format($f$
      create or replace function %1$I.exceptionnel_valider(p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; l record; v_q numeric; v_num text; v_short jsonb := '[]'::jsonb; v_ok boolean;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.retour_valider', 'Seul un Admin ou un Super admin peut valider un mouvement exceptionnel');
        select * into v from stock_exceptional_moves where id = p_id for update;
        if not found or v.status <> 'brouillon' then perform public.geg_refus('Ce mouvement exceptionnel n''est plus en attente. Rien n''a été fait.', jsonb_build_object('code', 'deja_valide')); end if;
        if btrim(v.reason) = '' then perform public.geg_refus('Motif obligatoire'); end if;
        if jsonb_array_length(v.attachments) = 0 then perform public.geg_refus('Justificatif obligatoire : joignez au moins un fichier'); end if;
        if not exists (select 1 from stock_exceptional_move_lines where move_id = p_id) then perform public.geg_refus('Aucun produit'); end if;
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = v.warehouse_id;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        for l in select x.product_id, sum(x.quantity) q, max(p.product_type) t from stock_exceptional_move_lines x join products p on p.id = x.product_id where move_id = p_id group by 1 order by 1 loop
          if l.t in ('service', 'discount') then perform public.geg_refus('Une prestation ou une remise n''a pas de stock'); end if;
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          if v.direction = 'out' and v_q < l.q then v_short := v_short || jsonb_build_object('product', geg_libelle_produit(l.product_id), 'available', v_q, 'requested', l.q); end if;
        end loop;
        if jsonb_array_length(v_short) > 0 then perform public.geg_refus('Stock insuffisant : rien n''est sorti.', jsonb_build_object('shortages', v_short)); end if;
        v_num := numero_suivant('MEX');
        for l in select * from stock_exceptional_move_lines where move_id = p_id order by product_id, id loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          perform stock_fixer(l.product_id, v.warehouse_id, v_q + case when v.direction = 'in' then l.quantity else -l.quantity end);
          insert into stock_moves (type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values (v.direction, l.product_id, case when v.direction = 'out' then v.warehouse_id end, case when v.direction = 'in' then v.warehouse_id end, l.quantity, v_num,
                  case when v.direction = 'in' then 'Entrée exceptionnelle' else 'Sortie exceptionnelle' end, p_user, 'exceptional', p_id, l.id, v.reason, case when v.direction = 'in' then '+' else '-' end);
          update stock_exceptional_move_lines set unit_cost = (select unit_cost from stock_moves where doc_type = 'exceptional' and doc_line_id = l.id) where id = l.id;
        end loop;
        update stock_exceptional_moves set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_id;
        perform document_enregistrer('MEX', p_id, v_num, p_user, v.created_by);
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);
    execute format($f$
      create or replace function %1$I.exceptionnel_refuser(p_id uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.retour_valider', 'Seul un Admin ou un Super admin peut refuser un mouvement exceptionnel');
        if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Indiquez le motif du refus'); end if;
        update stock_exceptional_moves set status = 'annule', refused_by = p_user, refused_at = now(), refusal_note = btrim(p_note) where id = p_id and status = 'brouillon';
        if not found then perform public.geg_refus('Ce mouvement exceptionnel n''est plus en attente. Rien n''a été fait.'); end if;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);

    -- ============================================================================================= 5. utilisation d'une fiche
    -- toutes les tables qui citent le produit, y compris celles qui l'auraient seulement « détaché » à la suppression
    execute format($f$
      create or replace function %1$I.produit_usages(p_product uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare t text; n bigint; v jsonb := '{}'::jsonb;
      begin
        for t in select c.table_name from information_schema.columns c join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
                 where c.table_schema = %2$L and c.column_name = 'product_id' and c.table_name not in ('product_packaging', 'product_documents') order by 1 loop
          execute format('select count(*) from %%I.%%I where product_id = $1', %2$L, t) into n using p_product;
          if n > 0 then v := v || jsonb_build_object(t, n); end if;
        end loop;
        return v;
      end $b$ $f$, s, s);
    execute format($f$
      create or replace function %1$I.produit_operations_en_cours(p_product uuid) returns jsonb
      language sql stable set search_path = %1$I, public as $b$
        select coalesce(jsonb_agg(jsonb_build_object('label', label, 'quantity', q) order by ord), '[]'::jsonb) from (
          select 1 ord, 'stock dans « ' || w.name || ' »' label, l.quantity q from stock_levels l join warehouses w on w.id = l.warehouse_id where l.product_id = p_product and l.quantity <> 0
          union all select 2, 'réservé par des ventes', reserve from stock_disponibilite where product_id = p_product and reserve <> 0
          union all select 3, 'en transit', en_transit from stock_disponibilite where product_id = p_product and en_transit <> 0
          union all select 4, 'à recevoir sur des achats', achats_a_recevoir from stock_disponibilite where product_id = p_product and achats_a_recevoir <> 0
          union all select 5, 'brouillon(s) de commande fournisseur', count(distinct o.id) from purchase_order_lines l join purchase_orders o on o.id = l.order_id where l.product_id = p_product and o.status in ('draft', 'sent') having count(*) > 0
          union all select 6, 'bon(s) de livraison en préparation', count(distinct d.id) from delivery_note_lines l join delivery_notes d on d.id = l.delivery_note_id where l.product_id = p_product and d.status = 'draft' having count(*) > 0
          union all select 7, 'transfert(s) non terminé(s)', count(distinct t.id) from stock_transfer_lines l join stock_transfers t on t.id = l.transfer_id where l.product_id = p_product and t.status in ('draft', 'in_transit', 'partially_received', 'gap_pending') having count(*) > 0
          union all select 8, 'inventaire(s) en cours', count(distinct i.id) from inventory_counts l join inventory_sessions i on i.id = l.session_id where l.product_id = p_product and i.status in ('comptage', 'a_valider') having count(*) > 0
          union all select 9, 'opération(s) de stock à valider', count(*) from (
            select 1 from internal_consumption_lines l join internal_consumptions d on d.id = l.consumption_id where l.product_id = p_product and d.status = 'brouillon'
            union all select 1 from customer_return_lines l join customer_returns d on d.id = l.return_id where l.product_id = p_product and d.status = 'brouillon'
            union all select 1 from supplier_return_lines l join supplier_returns d on d.id = l.return_id where l.product_id = p_product and d.status = 'brouillon'
            union all select 1 from stock_scrap_lines l join stock_scraps d on d.id = l.scrap_id where l.product_id = p_product and d.status = 'brouillon'
            union all select 1 from stock_exceptional_move_lines l join stock_exceptional_moves d on d.id = l.move_id where l.product_id = p_product and d.status = 'brouillon') z having count(*) > 0
        ) x $b$ $f$, s);

    foreach f in array array['cout_approche(uuid,date)', 'achats_finaliser_couts(uuid,jsonb,jsonb,uuid,text,boolean,boolean)', 'cump_couts_definitifs(uuid,uuid,text)', 'exceptionnel_valider(uuid,uuid)',
                              'exceptionnel_refuser(uuid,uuid,text)', 'produit_usages(uuid)', 'produit_operations_en_cours(uuid)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
    -- l'ancienne saisie directe (sans référence, sans justificatif, sans validation) est fermée au serveur du CRM
    execute format('revoke execute on function %I.stock_appliquer(text, uuid, uuid, uuid, numeric, uuid, text, text) from service_role, public', s);
  end loop;
end $do$;

-- une réception faite après la finalisation des coûts porte un coût définitif
create or replace function public.stock_cout_reception() returns trigger
language plpgsql as $$
declare v_cur text; v_date date; v_c jsonb; v_final boolean;
begin
  if new.order_line_id is null or new.cost_unit is not null then return new; end if;
  execute format('select o.currency, coalesce(pr.received_at, now())::date, o.costs_final from %1$I.purchase_receptions pr join %1$I.purchase_orders o on o.id = pr.order_id where pr.id = $1', tg_table_schema)
    into v_cur, v_date, v_final using new.reception_id;
  execute format('select %I.cout_approche($1, $2)', tg_table_schema) into v_c using new.order_line_id, v_date;
  new.cost_currency := v_cur;
  new.cost_unit_original := (v_c ->> 'original')::numeric;
  new.exchange_rate := (v_c ->> 'rate')::numeric;
  new.cost_unit := (v_c ->> 'company')::numeric;  -- taux inconnu : non valorisé, jamais inventé
  new.cost_provisional := not coalesce(v_final, false);
  return new;
end $$;

-- numérotation MEX et gel des documents exceptionnels : ajout aux deux fonctions existantes, contrôlé
do $do$
declare s text; d text; n text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    d := pg_get_functiondef(format('%I.numero_suivant(text, date)', s)::regprocedure);
    if d not like '%''MEX''%' then
      n := replace(d, '''BRF'', ''PVR'')', '''BRF'', ''PVR'', ''MEX'')');
      if n = d then raise exception 'numero_suivant : version inattendue'; end if;
      execute n;
    end if;
  end loop;
end $do$;

create or replace function public.stock_operations_figees() returns trigger
language plpgsql as $$
declare v_status text; v_parent text; v_fk text;
begin
  if tg_table_name in ('internal_consumptions', 'customer_returns', 'supplier_returns', 'stock_scraps', 'stock_exceptional_moves') then
    if tg_op = 'DELETE' then
      if old.status <> 'brouillon' then perform public.geg_refus('Document validé : il ne peut pas être supprimé (corriger par une opération tracée).'); end if;
      return old;
    end if;
    if old.status = 'annule' and tg_table_name = 'stock_exceptional_moves' then perform public.geg_refus('Mouvement refusé : il reste en trace et n''est plus modifiable.'); end if;
    if old.status = 'valide' then
      -- seuls le suivi de l'avoir fournisseur et le lien vers l'avoir client restent modifiables
      if (to_jsonb(new) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') is distinct from (to_jsonb(old) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') then
        perform public.geg_refus('Document validé : il n''est plus modifiable (corriger par une opération tracée).');
      end if;
    end if;
    return new;
  else
    v_parent := case tg_table_name when 'internal_consumption_lines' then 'internal_consumptions' when 'customer_return_lines' then 'customer_returns'
                                   when 'supplier_return_lines' then 'supplier_returns' when 'stock_scrap_lines' then 'stock_scraps' when 'stock_exceptional_move_lines' then 'stock_exceptional_moves' end;
    v_fk := case tg_table_name when 'internal_consumption_lines' then 'consumption_id' when 'customer_return_lines' then 'return_id'
                               when 'supplier_return_lines' then 'return_id' when 'stock_scrap_lines' then 'scrap_id' when 'stock_exceptional_move_lines' then 'move_id' end;
    execute format('select status from %I.%I where id = $1::uuid', tg_table_schema, v_parent) into v_status
      using (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> v_fk;
    if v_status = 'valide' or (v_status = 'annule' and tg_table_name = 'stock_exceptional_move_lines') then
      -- le coût unitaire est renseigné par le moteur au moment même de la validation
      if tg_op = 'UPDATE' and (to_jsonb(new) - 'unit_cost') = (to_jsonb(old) - 'unit_cost') then return new; end if;
      perform public.geg_refus('Document validé : ses lignes ne sont plus modifiables.');
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
end $$;

-- un mouvement de stock enregistré ne se modifie ni ne se supprime (seul le moteur y inscrit le coût ; un compte supprimé se détache)
create or replace function public.stock_mouvements_figes() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'unit_cost' - case when new.user_id is null then 'user_id' else '' end) = (to_jsonb(old) - 'unit_cost' - case when new.user_id is null then 'user_id' else '' end) then return new; end if;
  end if;
  perform public.geg_refus('Un mouvement de stock enregistré n''est ni modifiable ni supprimable : corrigez par un inventaire ou une opération tracée.');
  return null;
end $$;

-- 5. règles d'une fiche produit
create or replace function public.catalogue_regles_produit() returns trigger
language plpgsql set search_path = public as $$
declare v jsonb;
begin
  if tg_op = 'DELETE' then
    execute format('select %I.produit_usages($1)', tg_table_schema) into v using old.id;
    if v <> '{}'::jsonb then
      perform public.geg_refus('Cette fiche a déjà été utilisée : elle ne peut pas être supprimée, son historique serait perdu. Désactivez-la si elle n''a plus de stock ni d''opération en cours.', jsonb_build_object('code', 'fiche_utilisee', 'usages', v));
    end if;
    return old;
  end if;
  if coalesce(old.is_active, true) and new.is_active is false then
    execute format('select %I.produit_operations_en_cours($1)', tg_table_schema) into v using old.id;
    if v <> '[]'::jsonb then
      perform public.geg_refus('Désactivation impossible : ' || (select string_agg((x ->> 'label') || ' : ' || trim_scale((x ->> 'quantity')::numeric), ' ; ') from jsonb_array_elements(v) x) || '.', jsonb_build_object('code', 'fiche_active', 'operations', v));
    end if;
  end if;
  return new;
end $$;

-- 6. un paramètre fiscal enregistré ne se modifie pas : on le désactive et on en crée un autre
create or replace function public.achats_parametre_fiscal_fige() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'is_active' - 'closed_by' - 'closed_at') = (to_jsonb(old) - 'is_active' - 'closed_by' - 'closed_at') and old.is_active then return new; end if;
  end if;
  perform public.geg_refus('Un paramètre fiscal ne se modifie pas : désactivez-le, puis enregistrez le nouveau.');
  return null;
end $$;

-- 6. verrou de la commande (20261223120000) complété par le régime fiscal
create or replace function public.achats_verrou_commande() returns trigger
language plpgsql set search_path = public as $$
declare v_n int; v_p record; v_draft boolean := old.status in ('draft', 'sent');
begin
  if not v_draft then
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
    if (new.tax_regime, new.tax_param_id, new.tax_rate, new.tax_in_cost, new.tax_justification) is distinct from (old.tax_regime, old.tax_param_id, old.tax_rate, old.tax_in_cost, old.tax_justification) then
      if old.tax_regime is not null then perform public.geg_refus('Commande validée : son régime fiscal n''est plus modifiable. Revenez d''abord au brouillon.'); end if;
      if old.costs_final then perform public.geg_refus('Les coûts de cette commande sont définitifs : son régime fiscal n''est plus modifiable.'); end if;
    end if;
  end if;
  -- régime exigé à la validation ; une commande validée avant cette règle peut être complétée une seule fois
  if (v_draft and new.status not in ('draft', 'sent', 'cancelled')) or (not v_draft and new.status not in ('draft', 'sent') and old.tax_regime is null and new.tax_regime is not null) then
    if new.tax_regime is null then
      perform public.geg_refus('Régime fiscal obligatoire avant la validation : choisissez « Sans taxe » avec sa justification, ou un taux confirmé par le comptable.', jsonb_build_object('code', 'regime_fiscal'));
    elsif new.tax_regime = 'sans_taxe' then
      if btrim(coalesce(new.tax_justification, '')) = '' then perform public.geg_refus('Commande sans taxe : indiquez la justification de l''exonération.', jsonb_build_object('code', 'regime_fiscal')); end if;
      new.tax_param_id := null; new.tax_rate := 0; new.tax_in_cost := false;
    else
      execute format('select * from %I.purchase_tax_params where id = $1', tg_table_schema) into v_p using new.tax_param_id;
      if v_p.id is null or not v_p.is_active or v_p.nature <> new.tax_regime then
        perform public.geg_refus('Aucun taux confirmé par le comptable n''est choisi pour ce régime : il s''enregistre dans Paramètres, « Fiscalité des achats ».', jsonb_build_object('code', 'regime_fiscal'));
      end if;
      new.tax_rate := v_p.rate; new.tax_in_cost := v_p.in_stock_cost;
    end if;
  end if;
  return new;
end $$;

revoke all on function public.stock_mouvements_figes(), public.catalogue_regles_produit(), public.achats_parametre_fiscal_fige() from public;

do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_mouvements_figes on %I.stock_moves', s);
    execute format('create trigger stock_mouvements_figes before update or delete on %I.stock_moves for each row execute function public.stock_mouvements_figes()', s);
    execute format('drop trigger if exists catalogue_regles_produit on %I.products', s);
    execute format('create trigger catalogue_regles_produit before delete or update of is_active on %I.products for each row execute function public.catalogue_regles_produit()', s);
    execute format('drop trigger if exists achats_parametre_fiscal_fige on %I.purchase_tax_params', s);
    execute format('create trigger achats_parametre_fiscal_fige before update or delete on %I.purchase_tax_params for each row execute function public.achats_parametre_fiscal_fige()', s);
    execute format('drop trigger if exists stock_operations_figees on %I.stock_exceptional_moves', s);
    execute format('create trigger stock_operations_figees before update or delete on %I.stock_exceptional_moves for each row execute function public.stock_operations_figees()', s);
    execute format('drop trigger if exists stock_operations_figees on %I.stock_exceptional_move_lines', s);
    execute format('create trigger stock_operations_figees before insert or update or delete on %I.stock_exceptional_move_lines for each row execute function public.stock_operations_figees()', s);
  end loop;
end $do$;

-- =============================================================================================== 8. catégories
-- Seules les deux paires strictement équivalentes sont fusionnées. La catégorie au singulier est gardée, marquée « fusionnée »,
-- avec la liste exacte des fiches rattachées : rien n'est supprimé et la fusion est réversible.
do $do$
declare s text; p record; v_from uuid; v_to uuid; v_ids uuid[];
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    for p in select * from (values ('Graisse', 'Graisses'), ('Lubrifiant', 'Lubrifiants')) x(a, b) loop
      execute format('select id from %I.product_categories where btrim(name) = $1 and merged_into is null order by created_at limit 1', s) into v_from using p.a;
      execute format('select id from %I.product_categories where btrim(name) = $1 and merged_into is null order by created_at limit 1', s) into v_to using p.b;
      continue when v_from is null or v_to is null;
      execute format('select coalesce(array_agg(id order by id), ''{}'') from %I.products where category_id = $1', s) into v_ids using v_from;
      execute format('update %I.products set category_id = $1 where category_id = $2', s) using v_to, v_from;
      execute format('update %I.product_categories set merged_into = $1, merged_at = now(), merged_products = $2 where id = $3', s) using v_to, v_ids, v_from;
    end loop;
  end loop;
end $do$;
notify pgrst, 'reload schema';
