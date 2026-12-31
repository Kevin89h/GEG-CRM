-- Consommable = article NON suivi en stock (décision GEG du 10/11/2026, confirmée le 31/12/2026).
-- 1. Vente : aucun contrôle de disponibilité, aucune réservation. Réception et livraison : aucun mouvement, aucun dépôt demandé.
--    Aucune valorisation : un consommable n'entre pas dans la base des coûts de revient. L'achat, la vente, la quantité reçue,
--    la quantité livrée, le retour et l'avoir restent possibles et tracés sur les documents.
-- 2. Un article suivi en stock ne peut pas devenir consommable, service ou remise tant qu'il a du stock, des réservations ou des opérations en cours.
-- Aucune fiche, aucun mouvement et aucun document existant n'est modifié.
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
declare s text; goods text[] := array['COALESCE(p.product_type, ''storable''::text) = ANY (ARRAY[''storable''::text, ''consumable''::text])', 'COALESCE(p.product_type, ''storable''::text) = ''storable''::text'];
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- suivi en stock : la marchandise, et elle seule
    execute format($f$ create or replace function %1$I.est_marchandise(p_product uuid) returns boolean language sql stable set search_path = %1$I, public as
      $b$ select coalesce((select coalesce(product_type, 'storable') = 'storable' from products where id = p_product), false) $b$ $f$, s);
    -- article autorisé dans une opération de stock : la marchandise, ou une ancienne fiche qui porterait encore une quantité (pour pouvoir la sortir)
    execute format($f$ create or replace function %1$I.suivi_en_stock(p_product uuid) returns boolean language sql stable set search_path = %1$I, public as
      $b$ select est_marchandise(p_product) or exists (select 1 from stock_levels where product_id = p_product and quantity <> 0) $b$ $f$, s);
    execute format('revoke all on function %1$I.suivi_en_stock(uuid) from public, anon, authenticated', s);
    execute format('grant execute on function %1$I.suivi_en_stock(uuid) to service_role', s);

    -- ---------------------------------------------------------------- réservations et disponibilité
    perform pg_temp.remplacer_vue(format('%I.stock_engagements', s)::regclass, array[goods, array[
       '(x.product_id IS NOT NULL) AND (x.remaining > (0)::numeric)',
       format('%I.est_marchandise(x.product_id) AND (x.remaining > (0)::numeric)', s)]]);
    perform pg_temp.remplacer_vue(format('%I.stock_disponibilite', s)::regclass, array[goods]);
    perform pg_temp.remplacer_vue(format('%I.stock_alertes_seuil', s)::regclass, array[goods]);
    perform pg_temp.remplacer(format('%I.controle_disponibilite(text,uuid)', s)::regprocedure, array[
      ['x.invoice_id = p_id and x.product_id is not null group by 1', 'x.invoice_id = p_id and est_marchandise(x.product_id) group by 1'],
      ['coalesce(p.product_type, ''storable'') in (''storable'', ''consumable'')', 'coalesce(p.product_type, ''storable'') = ''storable''']]);
    perform pg_temp.remplacer(format('%I.controle_achat_vente(uuid)', s)::regprocedure, array[
      ['x.invoice_id = p_invoice and x.product_id is not null group by 1', 'x.invoice_id = p_invoice and est_marchandise(x.product_id) group by 1']]);

    -- ---------------------------------------------------------------- réception : quantité reçue enregistrée, ni dépôt ni mouvement
    perform pg_temp.remplacer(format('%I.achat_receptionner(uuid,text,jsonb,uuid)', s)::regprocedure, array[
      ['if v_type in (''service'', ''discount'') then continue; end if;   -- prestation : réceptionnée sans stock (T-01)',
       'if coalesce(v_type, ''storable'') <> ''storable'' then continue; end if;   -- consommable ou prestation : réceptionné sans stock'],
      ['coalesce(p.product_type, ''storable'') not in (''service'', ''discount'')', 'coalesce(p.product_type, ''storable'') = ''storable'''],
      ['case when coalesce(v_type, ''storable'') in (''service'', ''discount'') then null', 'case when coalesce(v_type, ''storable'') <> ''storable'' then null'],
      ['if coalesce(v_type, ''storable'') not in (''service'', ''discount'') then', 'if coalesce(v_type, ''storable'') = ''storable'' then']]);

    -- ---------------------------------------------------------------- livraison : quantité livrée et plafonds conservés, ni dépôt ni mouvement
    perform pg_temp.remplacer(format('%I.livraison_confirmer(uuid,jsonb,uuid)', s)::regprocedure, array[
      ['coalesce(p.product_type, ''storable'') not in (''service'', ''discount'')', 'coalesce(p.product_type, ''storable'') = ''storable'''],
      ['        -- 2. contrôles sur les lignes finales',
       '        -- un consommable n''est pas suivi en stock : aucun dépôt de sortie
        update delivery_note_lines l set warehouse_id = null from products p
        where l.delivery_note_id = p_dn and p.id = l.product_id and p.product_type = ''consumable'' and l.warehouse_id is not null;
        -- 2. contrôles sur les lignes finales']]);

    -- ---------------------------------------------------------------- retours : document et quantité conservés, aucun mouvement pour un consommable
    perform pg_temp.remplacer(format('%I.retour_client_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select * from customer_return_lines where return_id = p_id order by product_id loop',
       'for l in select * from customer_return_lines where return_id = p_id order by product_id loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock']]);
    perform pg_temp.remplacer(format('%I.retour_fournisseur_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from supplier_return_lines where return_id = p_id group by 1 order by 1 loop',
       'for l in select product_id, sum(quantity) q from supplier_return_lines where return_id = p_id group by 1 order by 1 loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock'],
      ['for l in select * from supplier_return_lines where return_id = p_id order by product_id loop',
       'for l in select * from supplier_return_lines where return_id = p_id order by product_id loop
          continue when exists (select 1 from products where id = l.product_id and product_type = ''consumable'');   -- non suivi en stock']]);

    -- ---------------------------------------------------------------- opérations de stock : refusées pour un article non suivi
    perform pg_temp.remplacer(format('%I.stock_appliquer(text,uuid,uuid,uuid,numeric,uuid,text,text)', s)::regprocedure, array[
      ['if v_prod.product_type in (''service'', ''discount'') then', 'if not suivi_en_stock(p_product) then'],
      ['n''''est pas une marchandise : aucun mouvement', 'n''''est pas suivi en stock : aucun mouvement']]);
    perform pg_temp.remplacer(format('%I.ajustement_soumettre(uuid,jsonb,uuid,text)', s)::regprocedure, array[
      ['if v_type in (''service'', ''discount'') then', 'if not suivi_en_stock(it.pid) then'],
      ['n''''est pas une marchandise : pas d''''ajustement', 'n''''est pas suivi en stock : pas d''''ajustement']]);
    perform pg_temp.remplacer(format('%I.inventaire_valider(jsonb,uuid,text)', s)::regprocedure, array[
      ['if v_type in (''service'', ''discount'') then', 'if not suivi_en_stock(it.pid) then'],
      ['n''''est pas une marchandise : pas d''''inventaire', 'n''''est pas suivi en stock : pas d''''inventaire']]);
    perform pg_temp.remplacer(format('%I.inventaire_ouvrir(uuid,text,text,uuid[],uuid,text)', s)::regprocedure, array[
      ['coalesce(p.product_type, ''storable'') in (''storable'', ''consumable'')', 'suivi_en_stock(p.id)']]);
    perform pg_temp.remplacer(format('%I.exceptionnel_valider(uuid,uuid)', s)::regprocedure, array[
      ['if l.t in (''service'', ''discount'') then perform public.geg_refus(''Une prestation ou une remise n''''a pas de stock''); end if;',
       'if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;']]);
    perform pg_temp.remplacer(format('%I.transfert_expedier(uuid,uuid)', s)::regprocedure, array[
      ['if v_l.product_type in (''service'', ''discount'') then', 'if not suivi_en_stock(v_l.product_id) then'],
      ['» n''''est pas une marchandise''', '» n''''est pas suivi en stock''']]);
    perform pg_temp.remplacer(format('%I.consommation_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from internal_consumption_lines where consumption_id = p_id group by 1 order by 1 loop',
       'for l in select product_id, sum(quantity) q from internal_consumption_lines where consumption_id = p_id group by 1 order by 1 loop
          if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;']]);
    perform pg_temp.remplacer(format('%I.rebut_valider(uuid,uuid)', s)::regprocedure, array[
      ['for l in select product_id, sum(quantity) q from stock_scrap_lines where scrap_id = p_id group by 1 order by 1 loop',
       'for l in select product_id, sum(quantity) q from stock_scrap_lines where scrap_id = p_id group by 1 order by 1 loop
          if not suivi_en_stock(l.product_id) then perform public.geg_refus(format(''« %s » n''''est pas suivi en stock'', geg_libelle_produit(l.product_id))); end if;']]);

    -- ---------------------------------------------------------------- 2. changement de type
    execute format('drop trigger if exists catalogue_regles_produit on %I.products', s);
    execute format('create trigger catalogue_regles_produit before delete or update of is_active, product_type on %I.products for each row execute function public.catalogue_regles_produit()', s);
  end loop;
end $do$;

select pg_temp.remplacer('public.stock_regles_lignes_devis()', array[
  ['coalesce(product_type, ''''storable'''') in (''''storable'''', ''''consumable'''')', 'coalesce(product_type, ''''storable'''') = ''''storable''''']]);

select pg_temp.remplacer('public.catalogue_regles_produit()', array[
  ['  return new;',
   '  -- un article suivi en stock ne quitte pas le suivi tant qu''il a du stock, des réservations ou des opérations en cours
  if coalesce(old.product_type, ''storable'') = ''storable'' and coalesce(new.product_type, ''storable'') <> ''storable'' then
    execute format(''select %I.produit_operations_en_cours($1)'', tg_table_schema) into v using old.id;
    if v <> ''[]''::jsonb then
      perform public.geg_refus(''Changement de type impossible : '' || (select string_agg((x ->> ''label'') || '' : '' || trim_scale((x ->> ''quantity'')::numeric), '' ; '') from jsonb_array_elements(v) x) || ''.'', jsonb_build_object(''code'', ''type_article'', ''operations'', v));
    end if;
  end if;
  return new;']]);

notify pgrst, 'reload schema';
