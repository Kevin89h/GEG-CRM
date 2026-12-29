-- Retour arrière de 20261229120000_recette_p1_decisions.sql.
-- Les fonctions, droits et contraintes reviennent à leur version précédente. Aucune donnée saisie n'est perdue : une table ou une
-- colonne ajoutée n'est retirée que si elle est vide. Les fiches des deux catégories fusionnées retrouvent leur catégorie d'origine,
-- sauf celles reclassées à la main depuis.
do $do$
declare s text; t text; n bigint; x record; v_mex boolean; v_ecart boolean;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_mouvements_figes on %I.stock_moves', s);
    execute format('drop trigger if exists catalogue_regles_produit on %I.products', s);
    if to_regclass(s || '.purchase_tax_params') is not null then execute format('drop trigger if exists achats_parametre_fiscal_fige on %I.purchase_tax_params', s); end if;
    -- 8. catégories
    if exists (select 1 from information_schema.columns where table_schema = s and table_name = 'product_categories' and column_name = 'merged_into') then
      for x in execute format('select id, merged_into, merged_products from %I.product_categories where merged_into is not null', s) loop
        execute format('update %I.products set category_id = $1 where id = any ($2) and category_id = $3', s) using x.id, x.merged_products, x.merged_into;
      end loop;
      execute format('alter table %I.product_categories drop column merged_into, drop column merged_at, drop column merged_products', s);
    end if;
    execute format('grant execute on function %I.stock_appliquer(text, uuid, uuid, uuid, numeric, uuid, text, text) to service_role', s);
    execute format('drop function if exists %I.achats_finaliser_couts(uuid,jsonb,jsonb,uuid,text,boolean,boolean)', s);
    execute format('drop function if exists %I.exceptionnel_valider(uuid,uuid)', s);
    execute format('drop function if exists %I.exceptionnel_refuser(uuid,uuid,text)', s);
    execute format('drop function if exists %I.produit_usages(uuid)', s);
    execute format('drop function if exists %I.produit_operations_en_cours(uuid)', s);
    execute format($f$
      create or replace function %1$I.cout_approche(p_line uuid, p_date date) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare l record; v_tot numeric; v_rate numeric; v_costs numeric := 0; c record; v_r numeric; v_unit numeric;
      begin
        select pl.quantity, pl.fob_unit_price, pl.order_id, o.global_discount_pct, o.currency into l
        from purchase_order_lines pl join purchase_orders o on o.id = pl.order_id where pl.id = p_line;
        if not found then return null; end if;
        select sum(quantity * fob_unit_price) into v_tot from purchase_order_lines where order_id = l.order_id;
        v_rate := taux_vers_societe(l.currency, p_date);
        for c in select amount, coalesce(currency, l.currency) cur from purchase_costs
                 where order_id = l.order_id and coalesce(type, '') not in ('assurance', 'tva_avance') loop
          v_r := taux_vers_societe(c.cur, p_date);
          if v_r is null then v_costs := null; exit; end if;
          v_costs := v_costs + c.amount * v_r;
        end loop;
        if v_rate is null or v_costs is null then
          return jsonb_build_object('company', null, 'original', null, 'rate', v_rate, 'currency', l.currency);
        end if;
        v_unit := l.fob_unit_price * (1 - coalesce(l.global_discount_pct, 0) / 100) * v_rate
                  + case when coalesce(v_tot, 0) > 0 then l.fob_unit_price * v_costs / v_tot else 0 end;
        return jsonb_build_object('company', v_unit, 'original', case when v_rate > 0 then v_unit / v_rate end, 'rate', v_rate, 'currency', l.currency);
      end $b$ $f$, s);
    execute format($f$
      create or replace function %1$I.cump_couts_definitifs(p_order uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare r record; v record; v_new_unit numeric; v_rate numeric; v_delta numeric; v_qty numeric; v_cump numeric; n int := 0; v_o record; v_c jsonb;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valeur_corriger', 'Seul un Admin ou un Super admin peut rendre les coûts définitifs');
        select * into v_o from purchase_orders where id = p_order for update;
        if not found then perform public.geg_refus('Commande introuvable'); end if;
        if v_o.costs_final then perform public.geg_refus('Les coûts de cette commande sont déjà définitifs'); end if;
        for r in select rl.*, pr.received_at from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id
                 where pr.order_id = p_order and rl.product_id is not null order by rl.created_at loop
          v_c := cout_approche(r.order_line_id, r.received_at::date);
          v_rate := (v_c ->> 'rate')::numeric; v_new_unit := (v_c ->> 'company')::numeric;
          if v_new_unit is null then
            perform public.geg_refus('Taux de change manquant (devise de la commande ou d''un frais) : saisissez-le avant de rendre les coûts définitifs.');
          end if;
          if r.cost_unit is null then
            -- quantité reçue sans coût connu à la réception : elle est valorisée maintenant (si encore détenue)
            select * into v from stock_valuation where product_id = r.product_id for update;
            v_qty := least(r.quantity, greatest(v.quantity - v.quantity_valued, 0));
            if v_qty > 0 then
              v_cump := (coalesce(v.unit_cost, 0) * v.quantity_valued + v_new_unit * v_qty) / (v.quantity_valued + v_qty);
              insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate,
                                              provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
              values (r.product_id, 'correction', 'reception', r.reception_id, v_qty, v_new_unit, v_o.currency, (v_c ->> 'original')::numeric, v_rate,
                      false, v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued + v_qty, v_cump, p_user,
                      coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (coût inconnu à la réception)');
              update stock_valuation set quantity_valued = quantity_valued + v_qty, unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
              n := n + 1;
            end if;
          elsif v_new_unit <> r.cost_unit then
            select * into v from stock_valuation where product_id = r.product_id for update;
            v_qty := least(r.quantity, coalesce(v.quantity_valued, 0));
            v_delta := (v_new_unit - r.cost_unit) * v_qty;
            v_cump := case when coalesce(v.quantity_valued, 0) > 0 then (coalesce(v.unit_cost, 0) * v.quantity_valued + v_delta) / v.quantity_valued else v.unit_cost end;
            insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate,
                                            provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
            values (r.product_id, 'correction', 'reception', r.reception_id, v_qty, v_new_unit, v_o.currency, (v_c ->> 'original')::numeric, v_rate,
                    false, v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued, v_cump, p_user,
                    coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (ancien coût ' || trim_scale(r.cost_unit) || ')');
            update stock_valuation set unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
            n := n + 1;
          end if;
          update purchase_reception_lines set cost_unit = v_new_unit, cost_unit_original = (v_c ->> 'original')::numeric, exchange_rate = v_rate, cost_provisional = false where id = r.id;
        end loop;
        update purchase_orders set costs_final = true where id = p_order;
        return jsonb_build_object('ok', true, 'corrections', n);
      end $b$ $f$, s, s);
    execute replace(pg_get_functiondef(format('%I.numero_suivant(text, date)', s)::regprocedure), '''PVR'', ''MEX'')', '''PVR'')');
  end loop;
end $do$;

create or replace function public.stock_cout_reception() returns trigger
language plpgsql as $$
declare v_cur text; v_date date; v_c jsonb;
begin
  if new.order_line_id is null or new.cost_unit is not null then return new; end if;
  execute format('select o.currency, coalesce(pr.received_at, now())::date from %1$I.purchase_receptions pr join %1$I.purchase_orders o on o.id = pr.order_id where pr.id = $1', tg_table_schema)
    into v_cur, v_date using new.reception_id;
  execute format('select %I.cout_approche($1, $2)', tg_table_schema) into v_c using new.order_line_id, v_date;
  new.cost_currency := v_cur;
  new.cost_unit_original := (v_c ->> 'original')::numeric;
  new.exchange_rate := (v_c ->> 'rate')::numeric;
  new.cost_unit := (v_c ->> 'company')::numeric;  -- taux inconnu : non valorisé, jamais inventé
  new.cost_provisional := true;
  return new;
end $$;

create or replace function public.stock_operations_figees() returns trigger
language plpgsql as $$
declare v_status text; v_parent text; v_fk text;
begin
  if tg_table_name in ('internal_consumptions', 'customer_returns', 'supplier_returns', 'stock_scraps') then
    if tg_op = 'DELETE' then
      if old.status <> 'brouillon' then perform public.geg_refus('Document validé : il ne peut pas être supprimé (corriger par une opération tracée).'); end if;
      return old;
    end if;
    if old.status = 'valide' then
      -- seuls le suivi de l'avoir fournisseur et le lien vers l'avoir client restent modifiables
      if (to_jsonb(new) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') is distinct from (to_jsonb(old) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') then
        perform public.geg_refus('Document validé : il n''est plus modifiable (corriger par une opération tracée).');
      end if;
    end if;
    return new;
  else
    v_parent := case tg_table_name when 'internal_consumption_lines' then 'internal_consumptions' when 'customer_return_lines' then 'customer_returns'
                                   when 'supplier_return_lines' then 'supplier_returns' when 'stock_scrap_lines' then 'stock_scraps' end;
    v_fk := case tg_table_name when 'internal_consumption_lines' then 'consumption_id' when 'customer_return_lines' then 'return_id'
                               when 'supplier_return_lines' then 'return_id' when 'stock_scrap_lines' then 'scrap_id' end;
    execute format('select status from %I.%I where id = $1::uuid', tg_table_schema, v_parent) into v_status
      using (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> v_fk;
    if v_status = 'valide' then
      -- le coût unitaire est renseigné par le moteur au moment même de la validation
      if tg_op = 'UPDATE' and (to_jsonb(new) - 'unit_cost') = (to_jsonb(old) - 'unit_cost') then return new; end if;
      perform public.geg_refus('Document validé : ses lignes ne sont plus modifiables.');
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
end $$;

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

drop function if exists public.stock_mouvements_figes();
drop function if exists public.catalogue_regles_produit();
drop function if exists public.achats_parametre_fiscal_fige();

-- structure ajoutée : retirée seulement si vide
do $do$
declare s text; t text; n bigint; c record;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach t in array array['purchase_cost_closures', 'stock_exceptional_move_lines', 'stock_exceptional_moves'] loop
      if to_regclass(s || '.' || t) is null then continue; end if;
      execute format('select count(*) from %I.%I', s, t) into n;
      if n = 0 then execute format('drop table %I.%I', s, t); else raise notice '%.% : % ligne(s) conservée(s) pour l''historique', s, t, n; end if;
    end loop;
    for c in select * from (values ('purchase_orders', 'tax_regime'), ('purchase_orders', 'tax_param_id'), ('purchase_orders', 'tax_rate'), ('purchase_orders', 'tax_justification'), ('purchase_orders', 'tax_in_cost'),
      ('purchase_costs', 'amount_provisional'), ('purchase_costs', 'invoice_ref'), ('purchase_reception_lines', 'cost_unit_initial')) v(tbl, col) loop
      if not exists (select 1 from information_schema.columns where table_schema = s and table_name = c.tbl and column_name = c.col) then continue; end if;
      execute format('select count(*) from %I.%I where %I is not null' || case when c.col = 'tax_in_cost' then ' and tax_in_cost' else '' end, s, c.tbl, c.col) into n;
      if n = 0 then execute format('alter table %I.%I drop column %I', s, c.tbl, c.col); else raise notice '%.%.% : % valeur(s) conservée(s)', s, c.tbl, c.col, n; end if;
    end loop;
    if to_regclass(s || '.purchase_tax_params') is not null then
      execute format('select count(*) from %I.purchase_tax_params', s) into n;
      if n = 0 then execute format('drop table %I.purchase_tax_params', s); end if;
    end if;
    execute format('select count(*) from %I.stock_documents where doc_type = ''MEX''', s) into n;
    if n = 0 then
      execute format('alter table %I.stock_documents drop constraint if exists stock_documents_doc_type_check', s);
      execute format($t$alter table %I.stock_documents add constraint stock_documents_doc_type_check check (doc_type in ('BC', 'BL', 'BR', 'BT', 'INV', 'BSI', 'BRC', 'BRF', 'PVR'))$t$, s);
    end if;
    execute format('select count(*) from %I.purchase_costs where type = ''ecart_prix''', s) into n;
    if n = 0 then
      execute format('alter table %I.purchase_costs drop constraint if exists purchase_costs_type_check', s);
      execute format($t$alter table %I.purchase_costs add constraint purchase_costs_type_check check (type = any (array['transport_maritime', 'transport_routier', 'douane', 'tva_avance', 'transport_entrepot', 'dechargement', 'autre', 'assurance'])) not valid$t$, s);
    end if;
    -- droits de lecture précédents
    foreach t in array array['supplier_invoices', 'supplier_invoice_lines', 'supplier_payments', 'purchase_order_events', 'purchase_landed_costs'] loop
      continue when s = 'geg_singapore' and t = 'purchase_order_events';
      if to_regclass(s || '.' || t) is not null then execute format('grant all on %I.%I to authenticated', s, t); end if;
    end loop;
    if to_regclass(s || '.supplier_invoice_totals') is not null then execute format('grant select on %I.supplier_invoice_totals to authenticated', s); end if;
    foreach t in array array['stock_moves', 'product_packaging'] loop
      if to_regclass(s || '.' || t) is not null then execute format('grant select on %I.%I to authenticated', s, t); end if;
    end loop;
  end loop;
end $do$;
grant select (total) on geg_singapore.purchase_orders to authenticated;
grant select (unit_price) on geg_singapore.purchase_order_lines to authenticated;
update public.permission_catalog set grantable_to_sales_rep = true
where key in ('factures_fournisseurs.voir', 'factures_fournisseurs.gerer', 'factures_fournisseurs.annuler', 'paiements_fournisseurs.enregistrer');
do $do$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Authenticated users can read documents') then
    alter policy "Authenticated users can read documents" on storage.objects using (bucket_id = 'documents');
  end if;
end $do$;
notify pgrst, 'reload schema';
