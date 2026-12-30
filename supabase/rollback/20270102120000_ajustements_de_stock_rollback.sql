-- Retour arrière du lot 2 du parcours 1 (20270102120000) : fonctions précédentes, aucune donnée supprimée.
-- Refusé tant qu'un ajustement attend sa validation (l'ancienne version ne sait pas le lire). Les ajustements déjà validés restent dans l'historique :
-- ils prennent le type « intermediaire », le mouvement et le PV sont conservés. Les colonnes ajoutées et les tirets courts restent (sans effet).
do $do$
declare s text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('select count(*) from %I.inventory_sessions where kind = ''ajustement'' and status = ''a_valider''', s) into n;
    if n > 0 then raise exception '% ajustement(s) à valider dans % : faites-les valider ou refuser avant le retour arrière', n, s; end if;
    execute format('update %I.inventory_sessions set kind = ''intermediaire'' where kind = ''ajustement''', s);
    execute format('alter table %I.inventory_sessions drop constraint inventory_sessions_kind_check', s);
    execute format('alter table %I.inventory_sessions add constraint inventory_sessions_kind_check check (kind in (''mensuel'', ''intermediaire''))', s);
    execute format('drop function if exists %I.ajustement_soumettre(uuid, jsonb, uuid, text)', s);
    execute format($f$ CREATE OR REPLACE FUNCTION %1$I.inventaire_ouvrir(p_wh uuid, p_kind text, p_scope text, p_products uuid[], p_user uuid, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO %1$I, 'public'
AS $b$
      declare v uuid; v_ok boolean; v_period text := to_char(current_date, 'YYYY-MM');
      begin
        perform public.geg_exiger_droit(p_user, '%1$s', 'stock.inventaire', 'Vos permissions ne permettent pas de saisir un inventaire');
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = p_wh;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        if p_kind not in ('mensuel', 'intermediaire') or p_scope not in ('complet', 'partiel') then perform public.geg_refus('Type d''inventaire invalide'); end if;
        if p_scope = 'partiel' and coalesce(array_length(p_products, 1), 0) = 0 then perform public.geg_refus('Choisissez les produits à compter'); end if;
        perform pg_advisory_xact_lock(hashtextextended('%1$s' || ':inventaire:' || p_wh::text, 0));
        if exists (select 1 from inventory_sessions where warehouse_id = p_wh and status in ('comptage', 'a_valider')) then
          perform public.geg_refus('Un inventaire de ce dépôt est déjà en cours : terminez-le ou annulez-le d''abord.');
        end if;
        insert into inventory_sessions (warehouse_id, kind, period, scope, created_by, notes)
        values (p_wh, p_kind, case when p_kind = 'mensuel' then v_period end, p_scope, p_user, nullif(btrim(p_notes), '')) returning id into v;
        insert into inventory_counts (session_id, product_id)
        select v, p.id from products p
        where coalesce(p.product_type, 'storable') in ('storable', 'consumable') and coalesce(p.is_active, true)
          and (p_scope = 'complet' and (exists (select 1 from stock_levels sl where sl.product_id = p.id and sl.warehouse_id = p_wh and sl.quantity <> 0))
               or (p_scope = 'partiel' and p.id = any (p_products)));
        return jsonb_build_object('ok', true, 'session_id', v);
      end $b$ $f$, s);
    execute format($f$ CREATE OR REPLACE FUNCTION %1$I.inventaire_valider_session(p_session uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO %1$I, 'public'
AS $b$
      declare v record; c record; v_cur numeric; v_final numeric; v_num text; n int := 0;
      begin
        perform public.geg_exiger_droit(p_user, '%1$s', 'stock.inventaire_valider', 'Seul un Admin ou un Super admin peut valider un inventaire');
        select * into v from inventory_sessions where id = p_session for update;
        if not found or v.status <> 'a_valider' then perform public.geg_refus('Cet inventaire n''est pas à valider'); end if;
        if p_user = v.created_by or p_user = v.submitted_by or exists (select 1 from inventory_counts where session_id = p_session and counted_by = p_user) then
          perform public.geg_refus('La validation doit être faite par une autre personne que celle qui a saisi l''inventaire.');
        end if;
        if exists (select 1 from inventory_counts where session_id = p_session and coalesce(recount, counted) <> theoretical and btrim(coalesce(justification, '')) = '') then
          perform public.geg_refus('Justifiez chaque écart avant la validation (recomptage et motif).');
        end if;
        v_num := numero_suivant('INV');
        for c in select * from inventory_counts where session_id = p_session order by product_id loop
          v_cur := stock_verrouiller(c.product_id, v.warehouse_id);
          v_final := coalesce(c.recount, c.counted);
          if v_cur <> c.theoretical then
            perform public.geg_refus(format('Le stock de %%s a bougé depuis le comptage (%%s → %%s) : recomptez avant de valider.',
              geg_libelle_produit(c.product_id), geg_qte(c.theoretical), geg_qte(v_cur)), jsonb_build_object('code', 'inventaire_perime'));
          end if;
          if v_final <> v_cur then
            perform stock_fixer(c.product_id, v.warehouse_id, v_final);
            insert into stock_moves (type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
            values ('adjustment', c.product_id, case when v_final < v_cur then v.warehouse_id end, case when v_final > v_cur then v.warehouse_id end,
                    abs(v_final - v_cur), v_num, 'Inventaire : ' || geg_qte(v_cur) || ' → ' || geg_qte(v_final) || coalesce(' — ' || c.justification, ''),
                    p_user, 'inventory', p_session, c.id, 'inventaire', case when v_final > v_cur then '+' else '-' end);
            n := n + 1;
          end if;
        end loop;
        update inventory_sessions set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_session;
        perform document_enregistrer('INV', p_session, v_num, p_user, v.submitted_by);
        return jsonb_build_object('ok', true, 'number', v_num, 'ajustements', n);
      end $b$ $f$, s);
  end loop;
end $do$;
