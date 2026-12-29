-- Retour arrière de 20261229180000_recette_p1_cloture : fonctions de coût, accès aux documents et règles d'avant. Aucune donnée supprimée,
-- sauf les deux colonnes ajoutées (quantités physiques notées à la finalisation, déclaration « aucune procédure dédiée »).
update storage.buckets set public = true where id = 'documents';
do $do$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can read documents') then
    alter policy "Authenticated users can read documents" on storage.objects using (bucket_id = 'documents'
      and (name not like 'achats/%' or public.has_any_permission(array['produits.prix_achat'], 'geg_guinee') or public.has_any_permission(array['produits.prix_achat'], 'geg_singapore')));
  end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can upload documents') then
    alter policy "Authenticated users can upload documents" on storage.objects with check (bucket_id = 'documents');
  end if;
end $do$;
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists achats_parametre_fiscal_admin on %I.purchase_tax_params', s);
    execute format('drop trigger if exists stock_exceptionnel_hors_procedure on %I.stock_exceptional_moves', s);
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
    execute format('drop function if exists %I.cump_composition(uuid)', s);
    execute format('drop function if exists %I.est_marchandise(uuid)', s);
    execute format('alter table %I.purchase_cost_closures drop column if exists physical', s);
    execute format('alter table %I.stock_exceptional_moves drop column if exists no_process', s);
  end loop;
end $do$;
drop function if exists public.achats_parametre_fiscal_admin();
drop function if exists public.stock_exceptionnel_hors_procedure();
drop function if exists public.stock_procedure_dediee(text);
notify pgrst, 'reload schema';
