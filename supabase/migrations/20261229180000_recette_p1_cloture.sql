-- Clôture du parcours 1, décisions GEG du 29/12/2026 (second envoi). Les deux sociétés. Aucun mouvement, coût passé, stock ni
-- conditionnement n'est modifié par cette mise à jour.
-- 1. Documents : l'espace « documents » n'est plus public ; une ancienne adresse directe ne s'ouvre plus. Les fichiers restent en place
--    et s'ouvrent par le CRM, qui contrôle la société et la permission.
-- 2. Coûts définitifs : la part encore en stock de chaque réception suit le CUMP (par produit et par société, tous dépôts), au lieu de
--    supposer que les premières réceptions sont encore là. Plusieurs commandes ne se partagent plus deux fois le même stock.
-- 3. Régime fiscal exigé avant la finalisation ; taux enregistrés ou retirés par un Admin ou un Super admin seulement.
-- 4. Mouvement exceptionnel : absence de procédure dédiée déclarée, et motif relevant d'une procédure dédiée refusé.
-- 5. Prestation ou ligne sans fiche : jamais dans le coût du stock, ni dans la répartition des frais.
-- Retour arrière : supabase/rollback/20261229180000_recette_p1_cloture_rollback.sql

-- =============================================================================================== 1. documents
update storage.buckets set public = false where id = 'documents';
do $do$
begin
  -- un accès direct ne sert plus qu'à l'auteur du fichier ; les pièces d'achat (achats/…) passent toujours par le CRM
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can read documents') then
    alter policy "Authenticated users can read documents" on storage.objects using (bucket_id = 'documents' and split_part(name, '/', 1) = (select auth.uid())::text);
  end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can upload documents') then
    alter policy "Authenticated users can upload documents" on storage.objects with check (bucket_id = 'documents' and split_part(name, '/', 1) = (select auth.uid())::text);
  end if;
end $do$;

-- =============================================================================================== 2., 3. et 5. coûts
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('alter table %I.purchase_cost_closures add column if not exists physical jsonb', s);
    execute format('alter table %I.stock_exceptional_moves add column if not exists no_process boolean not null default false', s);

    -- une ligne entre en stock si elle désigne une fiche qui n'est ni une prestation ni une remise
    execute format($f$
      create or replace function %1$I.est_marchandise(p_product uuid) returns boolean
      language sql stable set search_path = %1$I, public as $b$
        select coalesce((select coalesce(product_type, 'storable') not in ('service', 'discount') from products where id = p_product), false) $b$ $f$, s);

    -- Même règle de coût que 20261229120000 ; les prestations et lignes sans fiche sont retirées du calcul et de la répartition.
    execute format($f$
      create or replace function %1$I.cout_approche(p_line uuid, p_date date) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare l record; v_tot numeric; v_rate numeric; v_costs numeric := 0; c record; v_r numeric; v_unit numeric; v_tax numeric := 0; v_sup jsonb := '[]'::jsonb;
      begin
        select pl.quantity, pl.fob_unit_price, pl.order_id, o.global_discount_pct, o.currency, o.tax_regime, o.tax_rate, o.tax_in_cost, est_marchandise(pl.product_id) stocke into l
        from purchase_order_lines pl join purchase_orders o on o.id = pl.order_id where pl.id = p_line;
        if not found then return null; end if;
        if not l.stocke then return jsonb_build_object('company', null, 'original', null, 'rate', taux_vers_societe(l.currency, p_date), 'currency', l.currency, 'hors_stock', true); end if;
        select sum(quantity * fob_unit_price) into v_tot from purchase_order_lines where order_id = l.order_id and est_marchandise(product_id);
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

    -- Composition du stock restant selon le CUMP. Une sortie se fait au coût moyen : elle prélève donc sur chaque réception au prorata
    -- de ce qu'elle pèse dans le stock, quel que soit le dépôt. Un retour fournisseur est prélevé sur la réception retournée. Une entrée
    -- au coût moyen (retour client, écart d'inventaire) garde la composition du moment. Lecture seule de stock_cost_history.
    -- Retour : {valorise: {ligne de réception: unités}, non_valorise: {…}, suivies: {ligne: true}}
    execute format($f$
      create or replace function %1$I.cump_composition(p_product uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare h record; a_v jsonb := '{}'; a_u jsonb := '{}'; mix jsonb := '{}'; seen jsonb := '{}'; v0 numeric; v1 numeric; u0 numeric; u1 numeric; l text; t numeric; v_have numeric; v_rest numeric; k record;
      begin
        for h in select c.*, m.doc_type m_type, m.doc_line_id from stock_cost_history c left join stock_moves m on m.id = c.move_id where c.product_id = p_product order by c.id loop
          v0 := coalesce(h.valued_before, 0); v1 := coalesce(h.valued_after, 0); u0 := greatest(coalesce(h.qty_before, 0) - v0, 0); u1 := greatest(coalesce(h.qty_after, 0) - v1, 0);
          if h.event = 'entree' and h.m_type = 'reception' and h.doc_line_id is not null then
            l := h.doc_line_id::text; seen := seen || jsonb_build_object(l, true);
            if v1 > v0 then a_v := a_v || jsonb_build_object(l, coalesce((a_v ->> l)::numeric, 0) + v1 - v0);
            else a_u := a_u || jsonb_build_object(l, coalesce((a_u ->> l)::numeric, 0) + u1 - u0); end if;
          elsif h.event = 'entree' and v1 > v0 then
            if v0 > 0 then a_v := (select coalesce(jsonb_object_agg(key, value::numeric * v1 / v0), '{}') from jsonb_each_text(a_v));
            else a_v := (select coalesce(jsonb_object_agg(key, value::numeric * v1), '{}') from jsonb_each_text(mix)); end if;
          elsif h.event = 'sortie' then
            l := null;
            if h.m_type = 'supplier_return' then select reception_line_id::text into l from supplier_return_lines where id = h.doc_line_id; end if;
            if v0 > v1 then
              v_have := coalesce((a_v ->> l)::numeric, 0); t := least(v_have, v0 - v1); v_rest := v0 - v1 - t;
              if v1 = 0 and l is null then mix := (select coalesce(jsonb_object_agg(key, value::numeric / v0), '{}') from jsonb_each_text(a_v)); end if;
              a_v := (select coalesce(jsonb_object_agg(key, case when key = l then value::numeric - t when v0 - v_have > 0 then value::numeric * (v0 - v_have - v_rest) / (v0 - v_have) else 0 end), '{}') from jsonb_each_text(a_v));
            end if;
            if u0 > u1 then
              v_have := coalesce((a_u ->> l)::numeric, 0); t := least(v_have, u0 - u1); v_rest := u0 - u1 - t;
              a_u := (select coalesce(jsonb_object_agg(key, case when key = l then value::numeric - t when u0 - v_have > 0 then value::numeric * (u0 - v_have - v_rest) / (u0 - v_have) else 0 end), '{}') from jsonb_each_text(a_u));
            end if;
          elsif h.event = 'initialisation' then a_u := '{}';  -- tout le stock restant a reçu une valeur validée par un Admin
          elsif h.event = 'correction' and v1 > v0 then       -- coût connu après coup : ces unités deviennent valorisées
            t := v1 - v0;
            for k in select e.key, e.value::numeric q from jsonb_each_text(a_u) e join purchase_reception_lines rl on rl.id::text = e.key and rl.reception_id = h.doc_id order by rl.created_at, rl.id loop
              v_have := least(k.q, t); t := t - v_have;
              a_u := a_u || jsonb_build_object(k.key, k.q - v_have); a_v := a_v || jsonb_build_object(k.key, coalesce((a_v ->> k.key)::numeric, 0) + v_have);
            end loop;
          end if;
        end loop;
        return jsonb_build_object('suivies', seen, 'valorise', (select coalesce(jsonb_object_agg(key, round(value::numeric, 9)), '{}') from jsonb_each_text(a_v)),
                                  'non_valorise', (select coalesce(jsonb_object_agg(key, round(value::numeric, 9)), '{}') from jsonb_each_text(a_u)));
      end $b$ $f$, s);

    -- Finalisation des coûts (paramètres et traces : voir 20261229120000). Ce qui change : régime fiscal exigé ; prestations ignorées ;
    -- part encore en stock donnée par cump_composition ; quantités physiques par dépôt rendues à part.
    execute format($f$
      create or replace function %1$I.achats_finaliser_couts(p_order uuid, p_costs jsonb, p_goods jsonb, p_user uuid, p_note text,
                                                             p_partial boolean default false, p_preview boolean default false) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare o record; r record; v record; c jsonb; v_cost record; v_c jsonb; v_rest numeric; v_before jsonb; v_after jsonb; v_goods numeric; v_final numeric;
              v_new numeric; v_rate numeric; v_comp jsonb := '{}'::jsonb; v_part jsonb; v_old boolean; v_known numeric; v_phys jsonb; v_hold numeric; v_back numeric; v_out numeric; v_cump numeric; v_lines jsonb := '[]'::jsonb;
              v_gh numeric := 0; v_go numeric := 0; v_n int := 0; v_id uuid; v_res jsonb; v_unknown boolean := false;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valeur_corriger', 'Seul un Admin ou un Super admin peut rendre les coûts définitifs');
        select * into o from purchase_orders where id = p_order for update;
        if not found then perform public.geg_refus('Commande introuvable'); end if;
        if o.costs_final then perform public.geg_refus('Les coûts de cette commande sont déjà définitifs'); end if;
        if o.status = 'cancelled' then perform public.geg_refus('Commande annulée : ses coûts ne se finalisent pas'); end if;
        if o.tax_regime is null then perform public.geg_refus('Régime fiscal obligatoire avant de finaliser les coûts : complétez-le d''abord sur la commande.', jsonb_build_object('code', 'regime_fiscal')); end if;
        if not exists (select 1 from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id where pr.order_id = p_order and est_marchandise(rl.product_id)) then
          perform public.geg_refus('Aucune marchandise reçue : les coûts se finalisent après la réception.');
        end if;
        select coalesce(sum(greatest(quantity - coalesce(qty_received, 0), 0)), 0) into v_rest from purchase_order_lines where order_id = p_order and est_marchandise(product_id);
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
          select coalesce(sum(quantity * fob_unit_price), 0) * (1 - coalesce(o.global_discount_pct, 0) / 100) into v_goods from purchase_order_lines where order_id = p_order and est_marchandise(product_id);
          v_final := coalesce((p_goods ->> 'amount')::numeric, v_goods);
          if v_final < 0 then perform public.geg_refus('Montant définitif des marchandises invalide'); end if;
          if v_final <> v_goods then
            if v_goods = 0 then perform public.geg_refus('Marchandises commandées à prix nul : l''écart ne peut pas être réparti.'); end if;
            insert into purchase_costs (order_id, type, label, amount, currency, created_by, invoice_ref)
            values (p_order, 'ecart_prix', 'Écart entre la facture définitive du fournisseur et la commande', v_final - v_goods, o.currency, p_user, nullif(btrim(coalesce(p_goods ->> 'invoice_ref', '')), ''));
          end if;

          for r in select rl.*, pr.received_at, pr.number as reception from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id
                   where pr.order_id = p_order and est_marchandise(rl.product_id) order by pr.received_at, rl.created_at, rl.id loop
            v_c := cout_approche(r.order_line_id, r.received_at::date);
            v_rate := (v_c ->> 'rate')::numeric; v_new := (v_c ->> 'company')::numeric;
            if v_new is null then perform public.geg_refus('Taux de change manquant (devise de la commande ou d''un frais) : saisissez-le avant de rendre les coûts définitifs.'); end if;
            if v_new < 0 then perform public.geg_refus('Le coût définitif d''un produit serait négatif : vérifiez les montants saisis.'); end if;
            insert into stock_valuation (product_id) values (r.product_id) on conflict do nothing;
            select * into v from stock_valuation where product_id = r.product_id for update;
            -- composition du stock restant selon le CUMP, lue avant toute écriture sur ce produit
            if not v_comp ? r.product_id::text then v_comp := v_comp || jsonb_build_object(r.product_id::text, cump_composition(r.product_id)); end if;
            v_part := v_comp -> r.product_id::text;
            v_old := not (v_part -> 'suivies') ? r.id::text;  -- reçue avant le suivi des coûts : aucune trace d'entrée valorisée
            select coalesce(sum(sl.quantity), 0) into v_back from supplier_return_lines sl join supplier_returns sr on sr.id = sl.return_id where sl.reception_line_id = r.id and sr.status = 'valide';
            v_cump := v.unit_cost;
            if r.cost_unit is null then
              -- reçu sans coût connu (taux manquant à la réception) : la part encore détenue et non valorisée l'est maintenant
              v_unknown := true;
              if v_old then
                -- la part des réceptions suivies, non valorisée, leur reste réservée
                select coalesce(sum(value::numeric), 0) into v_known from jsonb_each_text(v_part -> 'non_valorise');
                v_hold := least(greatest(r.quantity - v_back, 0), greatest(v.quantity - v.quantity_valued - v_known, 0));
              else
                v_hold := least(greatest(r.quantity - v_back, 0), greatest(v.quantity - v.quantity_valued, 0), coalesce((v_part -> 'non_valorise' ->> r.id::text)::numeric, 0));
              end if;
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
              v_hold := least(greatest(r.quantity - v_back, 0), greatest(coalesce(v.quantity_valued, 0), 0), coalesce((v_part -> 'valorise' ->> r.id::text)::numeric, 0));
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
            v_lines := v_lines || jsonb_build_object('product_id', r.product_id, 'product', geg_libelle_produit(r.product_id), 'reception', r.reception, 'reception_line_id', r.id, 'quantity', r.quantity, 'methode', case when v_old then 'reception_non_suivie' else 'cump' end,
              'warehouse', (select name from warehouses where id = r.warehouse_id),
              'cost_before', r.cost_unit, 'cost_after', v_new, 'held', v_hold, 'returned', v_back, 'out', v_out,
              'gap_held', case when r.cost_unit is not null then (v_new - r.cost_unit) * v_hold end, 'gap_out', case when r.cost_unit is not null then (v_new - r.cost_unit) * v_out end,
              'cump_before', v.unit_cost, 'cump_after', v_cump);
            if r.cost_unit is not null then v_gh := v_gh + (v_new - r.cost_unit) * v_hold; v_go := v_go + (v_new - r.cost_unit) * v_out; end if;
            update purchase_reception_lines set cost_unit_initial = coalesce(cost_unit_initial, cost_unit), cost_unit = v_new, cost_unit_original = (v_c ->> 'original')::numeric,
                   exchange_rate = v_rate, cost_provisional = false where id = r.id;
          end loop;

          select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'label', label, 'amount', amount, 'currency', currency, 'invoice_ref', invoice_ref) order by id), '[]'::jsonb) into v_after from purchase_costs where order_id = p_order;
          -- quantités PHYSIQUES par dépôt, à part de la répartition ci-dessus qui ne sert qu'au calcul du coût
          select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'product', geg_libelle_produit(x.product_id), 'total', x.q, 'depots', x.d) order by geg_libelle_produit(x.product_id)), '[]'::jsonb) into v_phys
          from (select p.product_id, coalesce(sum(sl.quantity), 0) q, coalesce(jsonb_agg(jsonb_build_object('name', w.name, 'quantity', sl.quantity) order by w.name) filter (where sl.quantity <> 0), '[]'::jsonb) d
                from (select distinct (e ->> 'product_id')::uuid product_id from jsonb_array_elements(v_lines) e) p left join stock_levels sl on sl.product_id = p.product_id left join warehouses w on w.id = sl.warehouse_id group by 1) x;
          v_res := jsonb_build_object('ok', true, 'physical', v_phys, 'corrections', v_n, 'lines', v_lines, 'goods_ordered', v_goods, 'goods_final', v_final, 'gap_held', v_gh, 'gap_out', v_go, 'remaining', v_rest, 'unknown_cost', v_unknown);
          if coalesce(p_preview, false) then raise exception 'apercu' using errcode = 'GP001'; end if;
          insert into purchase_cost_closures (order_id, closed_by, note, goods_ordered, goods_final, goods_invoice_ref, costs_before, costs_after, lines, physical, gap_held, gap_out, gap_out_status)
          values (p_order, p_user, btrim(p_note), v_goods, v_final, nullif(btrim(coalesce(p_goods ->> 'invoice_ref', '')), ''), v_before, v_after, v_lines, v_phys, v_gh, v_go,
                  case when exists (select 1 from jsonb_array_elements(v_lines) x where (x ->> 'out')::numeric > 0) then 'a_confirmer_comptable' else 'sans_objet' end) returning id into v_id;
          update purchase_orders set costs_final = true where id = p_order;
          insert into purchase_order_events (order_id, event_type, payload, user_id) values (p_order, 'costs_final', jsonb_build_object('closure_id', v_id, 'notes', btrim(p_note)), p_user);
        exception when sqlstate 'GP001' then null;
        end;
        return v_res;
      end $b$ $f$, s, s);

    foreach f in array array['est_marchandise(uuid)', 'cout_approche(uuid,date)', 'cump_composition(uuid)', 'achats_finaliser_couts(uuid,jsonb,jsonb,uuid,text,boolean,boolean)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;
end $do$;

-- =============================================================================================== 3. paramètres fiscaux : Admin et Super admin
create or replace function public.achats_parametre_fiscal_admin() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.is_active is not distinct from old.is_active then return new; end if;  -- modification : refusée par l'autre verrou
  if not exists (select 1 from public.profiles where id = case when tg_op = 'INSERT' then new.created_by else new.closed_by end and role in ('admin', 'super_admin')) then
    perform public.geg_refus('Seul un Admin ou un Super admin peut enregistrer ou retirer un taux.', jsonb_build_object('code', 'droit'));
  end if;
  return new;
end $$;

-- =============================================================================================== 4. mouvements exceptionnels
-- procédure dédiée dont relève un motif, ou null
create or replace function public.stock_procedure_dediee(p_reason text) returns text
language sql immutable as $$
  select case
    when r ~ '\m(correction|corrig|ajust|regularis|inventaire|ecart)|erreur de stock' then 'Une correction de quantité passe par un inventaire (Stock, Inventaires)'
    when r ~ '\mtransf[eé]r' then 'Un déplacement entre dépôts passe par un transfert'
    when r ~ '\mretour' then 'Un retour passe par un retour client ou un retour fournisseur'
    when r ~ '\m(cass[eé]|perte|perdu|rebut|endommag|perim|vol\M|vole|detrui|destruction|fuite)' then 'Une casse, une perte ou un rebut passe par une mise au rebut'
    when r ~ '\mconsomm|(usage|besoin|utilisation) interne' then 'Une consommation interne passe par un bon de consommation interne'
    when r ~ '\m(livraison|livrer|livre au|livre a|vente|vendu|factur)' then 'Une livraison client passe par un bon de livraison'
    when r ~ '\m(reception|fournisseur|achat)' then 'Une réception fournisseur passe par un bon de réception, depuis la commande' end
  from (select translate(lower(coalesce(p_reason, '')), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc') r) x $$;
create or replace function public.stock_exceptionnel_hors_procedure() returns trigger
language plpgsql set search_path = public as $$
declare v text;
begin
  if tg_op = 'UPDATE' and not (new.status = 'valide' and old.status is distinct from 'valide') then return new; end if;
  v := public.stock_procedure_dediee(new.reason);
  if v is not null then perform public.geg_refus(v || ', pas par un mouvement exceptionnel.', jsonb_build_object('code', 'procedure_dediee')); end if;
  if not new.no_process then perform public.geg_refus('Confirmez qu''aucune procédure dédiée ne correspond à cette opération. Une demande faite avant cette règle se refuse et se refait.', jsonb_build_object('code', 'procedure_dediee')); end if;
  return new;
end $$;
revoke all on function public.achats_parametre_fiscal_admin(), public.stock_exceptionnel_hors_procedure(), public.stock_procedure_dediee(text) from public, anon, authenticated;
grant execute on function public.stock_procedure_dediee(text) to service_role;
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists achats_parametre_fiscal_admin on %I.purchase_tax_params', s);
    execute format('create trigger achats_parametre_fiscal_admin before insert or update on %I.purchase_tax_params for each row execute function public.achats_parametre_fiscal_admin()', s);
    execute format('drop trigger if exists stock_exceptionnel_hors_procedure on %I.stock_exceptional_moves', s);
    execute format('create trigger stock_exceptionnel_hors_procedure before insert or update on %I.stock_exceptional_moves for each row execute function public.stock_exceptionnel_hors_procedure()', s);
  end loop;
end $do$;
notify pgrst, 'reload schema';
