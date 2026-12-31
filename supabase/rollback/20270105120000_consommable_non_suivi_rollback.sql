-- Retour arrière de 20270105120000 : le consommable redevient suivi en stock et le changement de type n'est plus contrôlé.
-- Refusé si une réception ou une livraison de consommable a été enregistrée sans mouvement : le suivi reprendrait sur une base fausse.
create or replace function pg_temp.remplacer(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    continue when length(p_pairs[i][2]) > length(p_pairs[i][1]) and position(p_pairs[i][2] in v) > 0;   -- déjà fait
    continue when position(p_pairs[i][1] in v) = 0 and position(p_pairs[i][2] in v) > 0;
    if position(p_pairs[i][1] in v) = 0 then raise exception '% : texte attendu introuvable (%)', p_fn, left(p_pairs[i][1], 80); end if;
    v := replace(v, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute v;
end $$;

-- même principe pour une vue : ses options et ses droits sont conservés
create or replace function pg_temp.remplacer_vue(p_view regclass, p_pairs text[]) returns void language plpgsql as $$
declare v text := pg_get_viewdef(p_view); i int; o text;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    continue when position(p_pairs[i][2] in v) > 0;   -- déjà fait
    if position(p_pairs[i][1] in v) = 0 then raise exception '% : texte attendu introuvable (%)', p_view, left(p_pairs[i][1], 80); end if;
    v := replace(v, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  select array_to_string(reloptions, ', ') into o from pg_class where oid = p_view;
  execute format('create or replace view %s %s as %s', p_view, case when o is not null then 'with (' || o || ')' else '' end, v);
end $$;

do $do$
declare s text; n bigint; goods text[] := array['COALESCE(p.product_type, ''storable''::text) = ''storable''::text', 'COALESCE(p.product_type, ''storable''::text) = ANY (ARRAY[''storable''::text, ''consumable''::text])'];
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format($f$ select (select count(*) from %1$I.purchase_reception_lines x join %1$I.products p on p.id = x.product_id where p.product_type = 'consumable')
      + (select count(*) from %1$I.delivery_note_lines x join %1$I.products p on p.id = x.product_id join %1$I.delivery_notes d on d.id = x.delivery_note_id where p.product_type = 'consumable' and d.status = 'delivered') $f$, s) into n;
    if n > 0 then raise exception '% : % ligne(s) de consommable réceptionnée(s) ou livrée(s) sans mouvement, retour arrière impossible', s, n; end if;
    execute format($f$ create or replace function %1$I.est_marchandise(p_product uuid) returns boolean language sql stable set search_path = %1$I, public as
      $b$
        select coalesce((select coalesce(product_type, 'storable') not in ('service', 'discount') from products where id = p_product), false) $b$ $f$, s);

    -- ---------------------------------------------------------------- réservations et disponibilité
    perform pg_temp.remplacer_vue(format('%I.stock_engagements', s)::regclass, array[goods, array[
       format('%I.est_marchandise(x.product_id) AND (x.remaining > (0)::numeric)', s),
       '(x.product_id IS NOT NULL) AND (x.remaining > (0)::numeric)']]);
    perform pg_temp.remplacer_vue(format('%I.stock_disponibilite', s)::regclass, array[goods]);
    perform pg_temp.remplacer_vue(format('%I.stock_alertes_seuil', s)::regclass, array[goods]);
    perform pg_temp.remplacer(format('%I.controle_disponibilite(text,uuid)', s)::regprocedure, array[
      ['x.invoice_id = p_id and est_marchandise(x.product_id) group by 1', 'x.invoice_id = p_id and x.product_id is not null group by 1'],
      ['coalesce(p.product_type, ''storable'') = ''storable''', 'coalesce(p.product_type, ''storable'') in (''storable'', ''consumable'')']]);
    perform pg_temp.remplacer(format('%I.controle_achat_vente(uuid)', s)::regprocedure, array[
      ['x.invoice_id = p_invoice and est_marchandise(x.product_id) group by 1', 'x.invoice_id = p_invoice and x.product_id is not null group by 1']]);

    -- ---------------------------------------------------------------- réception : quantité reçue enregistrée, ni dépôt ni mouvement
    perform pg_temp.remplacer(format('%I.achat_receptionner(uuid,text,jsonb,uuid)', s)::regprocedure, array[
      ['if coalesce(v_type, ''storable'') <> ''storable'' then continue; end if;   -- consommable ou prestation : réceptionné sans stock',
       'if v_type in (''service'', ''discount'') then continue; end if;   -- prestation : réceptionnée sans stock (T-01)'],
      ['coalesce(p.product_type, ''storable'') = ''storable''', 'coalesce(p.product_type, ''storable'') not in (''service'', ''discount'')'],
      ['case when coalesce(v_type, ''storable'') <> ''storable'' then null', 'case when coalesce(v_type, ''storable'') in (''service'', ''discount'') then null'],
      ['if coalesce(v_type, ''storable'') = ''storable'' then', 'if coalesce(v_type, ''storable'') not in (''service'', ''discount'') then']]);

    -- ---------------------------------------------------------------- livraison : quantité livrée et plafonds conservés, ni dépôt ni mouvement
    perform pg_temp.remplacer(format('%I.livraison_confirmer(uuid,jsonb,uuid)', s)::regprocedure, array[
      ['coalesce(p.product_type, ''storable'') = ''storable''', 'coalesce(p.product_type, ''storable'') not in (''service'', ''discount'')'],
      ['        -- un consommable n''est pas suivi en stock : aucun dépôt de sortie
        update delivery_note_lines l set warehouse_id = null from products p
        where l.delivery_note_id = p_dn and p.id = l.product_id and p.product_type = ''consumable'' and l.warehouse_id is not null;
        -- 2. contrôles sur les lignes finales',
       '        -- 2. contrôles sur les lignes finales']]);

    -- ---------------------------------------------------------------- retours : document et quantité conservés, aucun mouvement pour un consommable
    perform pg_temp.remplacer(format('%I.retour_client_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select * from customer_return_lines where return_id = p_id order by product_id loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock',
       'for l in select * from customer_return_lines where return_id = p_id order by product_id loop']]);
    perform pg_temp.remplacer(format('%I.retour_fournisseur_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from supplier_return_lines where return_id = p_id group by 1 order by 1 loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock',
       'for l in select product_id, sum(quantity) q from supplier_return_lines where return_id = p_id group by 1 order by 1 loop'],
      ['for l in select * from supplier_return_lines where return_id = p_id order by product_id loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock',
       'for l in select * from supplier_return_lines where return_id = p_id order by product_id loop']]);

    -- ---------------------------------------------------------------- opérations de stock : refusées pour un article non suivi
    perform pg_temp.remplacer(format('%I.stock_appliquer(text,uuid,uuid,uuid,numeric,uuid,text,text)', s)::regprocedure, array[
      ['if not suivi_en_stock(p_product) then', 'if v_prod.product_type in (''service'', ''discount'') then'],
      ['n''''est pas suivi en stock : aucun mouvement', 'n''''est pas une marchandise : aucun mouvement']]);
    perform pg_temp.remplacer(format('%I.ajustement_soumettre(uuid,jsonb,uuid,text)', s)::regprocedure, array[
      ['if not suivi_en_stock(it.pid) then', 'if v_type in (''service'', ''discount'') then'],
      ['n''''est pas suivi en stock : pas d''''ajustement', 'n''''est pas une marchandise : pas d''''ajustement']]);
    perform pg_temp.remplacer(format('%I.inventaire_valider(jsonb,uuid,text)', s)::regprocedure, array[
      ['if not suivi_en_stock(it.pid) then', 'if v_type in (''service'', ''discount'') then'],
      ['n''''est pas suivi en stock : pas d''''inventaire', 'n''''est pas une marchandise : pas d''''inventaire']]);
    perform pg_temp.remplacer(format('%I.inventaire_ouvrir(uuid,text,text,uuid[],uuid,text)', s)::regprocedure, array[
      ['suivi_en_stock(p.id)', 'coalesce(p.product_type, ''storable'') in (''storable'', ''consumable'')']]);
    perform pg_temp.remplacer(format('%I.exceptionnel_valider(uuid,uuid)', s)::regprocedure, array[
      ['if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;',
       'if l.t in (''service'', ''discount'') then perform public.geg_refus(''Une prestation ou une remise n''''a pas de stock''); end if;']]);
    perform pg_temp.remplacer(format('%I.transfert_expedier(uuid,uuid)', s)::regprocedure, array[
      ['if not suivi_en_stock(v_l.product_id) then', 'if v_l.product_type in (''service'', ''discount'') then'],
      ['» n''''est pas suivi en stock''', '» n''''est pas une marchandise''']]);
    perform pg_temp.remplacer(format('%I.consommation_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from internal_consumption_lines where consumption_id = p_id group by 1 order by 1 loop
          if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;',
       'for l in select product_id, sum(quantity) q from internal_consumption_lines where consumption_id = p_id group by 1 order by 1 loop']]);
    perform pg_temp.remplacer(format('%I.rebut_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from stock_scrap_lines where scrap_id = p_id group by 1 order by 1 loop
          if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;',
       'for l in select product_id, sum(quantity) q from stock_scrap_lines where scrap_id = p_id group by 1 order by 1 loop']]);

    -- ---------------------------------------------------------------- 2. changement de type
    execute format('drop trigger if exists catalogue_regles_produit on %I.products', s);
    execute format('create trigger catalogue_regles_produit before delete or update of is_active on %I.products for each row execute function public.catalogue_regles_produit()', s);
    execute format('drop function if exists %I.suivi_en_stock(uuid)', s);
  end loop;
end $do$;

select pg_temp.remplacer('public.stock_regles_lignes_devis()', array[
  ['coalesce(product_type, ''''storable'''') = ''''storable''''', 'coalesce(product_type, ''''storable'''') in (''''storable'''', ''''consumable'''')']]);

select pg_temp.remplacer('public.catalogue_regles_produit()', array[
  ['  -- un article suivi en stock ne quitte pas le suivi tant qu''il a du stock, des réservations ou des opérations en cours
  if coalesce(old.product_type, ''storable'') = ''storable'' and coalesce(new.product_type, ''storable'') <> ''storable'' then
    execute format(''select %I.produit_operations_en_cours($1)'', tg_table_schema) into v using old.id;
    if v <> ''[]''::jsonb then
      perform public.geg_refus(''Changement de type impossible : '' || (select string_agg((x ->> ''label'') || '' : '' || trim_scale((x ->> ''quantity'')::numeric), '' ; '') from jsonb_array_elements(v) x) || ''.'', jsonb_build_object(''code'', ''type_article'', ''operations'', v));
    end if;
  end if;
  return new;',
   '  return new;']]);

notify pgrst, 'reload schema';
