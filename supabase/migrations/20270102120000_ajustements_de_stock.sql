-- Parcours 1, lot 2 (demande GEG du 30/12/2026) : comptage et ajustement séparés.
--  1. Comptage physique (mensuel ou intermédiaire) : à l'aveugle, saisi et soumis par toute personne autorisée. Inchangé.
--  2. Ajustement : saisi par un Admin ou un Super admin (droit « stock.inventaire_valider », jamais accordé par exception), dépôt par dépôt,
--     avec une justification par écart. Il ne change rien au stock tant qu'un AUTRE Admin ou Super admin ne l'a pas validé.
--  3. Validation : refusée aussi à la personne qui a recompté pendant le contrôle (elle pouvait recompter puis valider seule).
--  4. Textes fabriqués par la base : tirets courts seulement. Les anciens textes enregistrés ne sont pas réécrits.
-- Aucune donnée existante n'est modifiée. Retour arrière : supabase/rollback/20270102120000_ajustements_de_stock_rollback.sql
do $do$
declare s text; f record;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('alter table %I.inventory_sessions drop constraint inventory_sessions_kind_check', s);
    execute format('alter table %I.inventory_sessions add constraint inventory_sessions_kind_check check (kind in (''mensuel'', ''intermediaire'', ''ajustement''))', s);
    execute format('alter table %I.inventory_sessions add column if not exists cancel_reason text', s);
    execute format('alter table %I.inventory_counts add column if not exists recounted_by uuid', s);

    execute format($f$
      create or replace function %1$I.inventaire_ouvrir(p_wh uuid, p_kind text, p_scope text, p_products uuid[], p_user uuid, p_notes text default null) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v uuid; v_ok boolean; v_period text := to_char(current_date, 'YYYY-MM');
      begin
        perform public.geg_exiger_droit(p_user, '%1$s', 'stock.inventaire', 'Vos permissions ne permettent pas de saisir un inventaire');
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = p_wh;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        if p_kind not in ('mensuel', 'intermediaire') or p_scope not in ('complet', 'partiel') then perform public.geg_refus('Type d''inventaire invalide'); end if;
        if p_scope = 'partiel' and coalesce(array_length(p_products, 1), 0) = 0 then perform public.geg_refus('Choisissez les produits à compter'); end if;
        perform pg_advisory_xact_lock(hashtextextended('%1$s' || ':inventaire:' || p_wh::text, 0));
        if exists (select 1 from inventory_sessions where warehouse_id = p_wh and status in ('comptage', 'a_valider') and kind <> 'ajustement') then
          perform public.geg_refus('Un inventaire de ce dépôt est déjà en cours : terminez-le ou annulez-le d''abord.');
        end if;
        if exists (select 1 from inventory_sessions where warehouse_id = p_wh and status = 'a_valider' and kind = 'ajustement') then
          perform public.geg_refus('Un ajustement de ce dépôt attend sa validation : faites-le valider ou refuser avant de compter.');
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

    execute format($f$
      create or replace function %1$I.ajustement_soumettre(p_wh uuid, p_lines jsonb, p_user uuid, p_notes text default null) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v uuid; v_ok boolean; it record; q numeric; v_type text; v_changed jsonb := '[]'::jsonb; n int := 0;
      begin
        perform public.geg_exiger_droit(p_user, '%1$s', 'stock.inventaire_valider', 'Seul un Admin ou un Super admin peut proposer un ajustement de stock');
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = p_wh;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public.geg_refus('Aucun écart à enregistrer'); end if;
        if (select count(*) <> count(distinct e ->> 'product_id') from jsonb_array_elements(p_lines) e) then perform public.geg_refus('Un même produit apparaît deux fois'); end if;
        perform pg_advisory_xact_lock(hashtextextended('%1$s' || ':inventaire:' || p_wh::text, 0));
        if exists (select 1 from inventory_sessions where warehouse_id = p_wh and status in ('comptage', 'a_valider') and kind <> 'ajustement') then
          perform public.geg_refus('Un inventaire de ce dépôt est en cours : terminez-le ou annulez-le avant d''ajuster.');
        end if;
        insert into inventory_sessions (warehouse_id, kind, scope, status, created_by, submitted_by, submitted_at, notes)
        values (p_wh, 'ajustement', 'partiel', 'a_valider', p_user, p_user, now(), nullif(btrim(p_notes), '')) returning id into v;
        for it in select (e ->> 'product_id')::uuid pid, (e ->> 'counted')::numeric counted, (e ->> 'shown')::numeric shown, btrim(coalesce(e ->> 'justification', '')) why
                  from jsonb_array_elements(p_lines) e order by e ->> 'product_id' loop
          select product_type into v_type from products where id = it.pid;
          if not found then perform public.geg_refus('Produit introuvable'); end if;
          if v_type in ('service', 'discount') then perform public.geg_refus(format('« %%s » n''est pas une marchandise : pas d''ajustement', geg_libelle_produit(it.pid))); end if;
          if it.counted is null or it.counted = 'NaN'::numeric or it.counted < 0 then perform public.geg_refus(format('Quantité constatée invalide pour %%s', geg_libelle_produit(it.pid))); end if;
          if exists (select 1 from inventory_counts c join inventory_sessions x on x.id = c.session_id
                     where x.warehouse_id = p_wh and x.status = 'a_valider' and x.id <> v and c.product_id = it.pid) then
            perform public.geg_refus(format('Un ajustement de %%s attend déjà sa validation dans ce dépôt', geg_libelle_produit(it.pid)));
          end if;
          q := stock_verrouiller(it.pid, p_wh);
          if it.shown is null or it.shown <> q then
            v_changed := v_changed || jsonb_build_object('product_id', it.pid, 'product', geg_libelle_produit(it.pid), 'shown', it.shown, 'current', q);
          elsif it.counted = q then
            perform public.geg_refus(format('Aucun écart pour %%s : retirez cette ligne', geg_libelle_produit(it.pid)));
          elsif length(it.why) < 3 then
            perform public.geg_refus(format('Justification obligatoire pour %%s', geg_libelle_produit(it.pid)));
          end if;
          insert into inventory_counts (session_id, product_id, counted, theoretical, justification, counted_by, counted_at) values (v, it.pid, it.counted, q, it.why, p_user, now());
          n := n + 1;
        end loop;
        if jsonb_array_length(v_changed) > 0 then
          perform public.geg_refus('Le stock a changé depuis l''ouverture de la page pour : ' ||
            (select string_agg(format('%%s (affiché %%s, actuel %%s)', e ->> 'product', geg_qte((e ->> 'shown')::numeric), geg_qte((e ->> 'current')::numeric)), ', ') from jsonb_array_elements(v_changed) e) ||
            '. Rien n''a été enregistré : actualisez la page et vérifiez à nouveau.', jsonb_build_object('changed', v_changed));
        end if;
        return jsonb_build_object('ok', true, 'session_id', v, 'count', n);
      end $b$ $f$, s);

    execute format($f$
      create or replace function %1$I.inventaire_valider_session(p_session uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; c record; v_cur numeric; v_final numeric; v_num text; n int := 0; v_adj boolean;
      begin
        perform public.geg_exiger_droit(p_user, '%1$s', 'stock.inventaire_valider', 'Seul un Admin ou un Super admin peut valider un inventaire');
        select * into v from inventory_sessions where id = p_session for update;
        if not found or v.status <> 'a_valider' then perform public.geg_refus('Cet inventaire n''est pas à valider'); end if;
        v_adj := v.kind = 'ajustement';
        if p_user = v.created_by or p_user = v.submitted_by or exists (select 1 from inventory_counts where session_id = p_session and p_user in (counted_by, recounted_by)) then
          perform public.geg_refus('La validation doit être faite par une autre personne que celle qui a saisi ' || case when v_adj then 'l''ajustement.' else 'l''inventaire ou recompté.' end);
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
                    abs(v_final - v_cur), v_num, case when v_adj then 'Ajustement : ' else 'Inventaire : ' end || geg_qte(v_cur) || ' → ' || geg_qte(v_final) || coalesce(' - ' || c.justification, ''),
                    p_user, 'inventory', p_session, c.id, case when v_adj then 'ajustement' else 'inventaire' end, case when v_final > v_cur then '+' else '-' end);
            n := n + 1;
          end if;
        end loop;
        update inventory_sessions set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_session;
        perform document_enregistrer('INV', p_session, v_num, p_user, v.submitted_by);
        return jsonb_build_object('ok', true, 'number', v_num, 'ajustements', n);
      end $b$ $f$, s);

    execute format('revoke all on function %I.ajustement_soumettre(uuid, jsonb, uuid, text) from public, anon, authenticated', s);
    execute format('grant execute on function %I.ajustement_soumettre(uuid, jsonb, uuid, text) to service_role', s);
  end loop;

  -- textes fabriqués par la base : même fonction, tiret court
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname in ('geg_guinee', 'geg_singapore') and p.proname in ('emplacement_isole', 'livraison_confirmer', 'stock_appliquer'))
              or (n.nspname = 'public' and p.proname = 'controle_achat_vente_emission') loop
    execute replace(replace(pg_get_functiondef(f.oid), '—', '-'), '–', '-');
  end loop;

  update public.permission_catalog set label = 'Stock : compter un inventaire' where key = 'stock.inventaire';
  update public.permission_catalog set label = 'Stock : ajuster le stock, valider un inventaire ou un ajustement' where key = 'stock.inventaire_valider';
  update public.permission_catalog set label = 'Stock : créer / modifier les dépôts' where key = 'stock.entrepots';
end $do$;
