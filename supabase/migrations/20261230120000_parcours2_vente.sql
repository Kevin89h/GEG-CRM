-- Parcours 2 (vente stockée) : corrections rétablissant des décisions déjà validées. Aucune donnée n'est modifiée.
--  1. AR-1 / CH-11 : le contrôle de disponibilité ne porte que sur ce qui RESTE à livrer (la marchandise déjà livrée depuis le devis
--     n'est plus demandée une seconde fois à l'émission de la facture).
--  2. AR-1 / P2-08 : sur un devis confirmé, une quantité augmentée, une ligne ajoutée ou un produit changé repasse par le même contrôle ;
--     une ligne déjà livrée ne peut ni disparaître, ni changer de produit, ni descendre sous la quantité livrée.
--  3. AR-11 / P2-14 : la personne qui a demandé la validation d'un doublon est prévenue de la réponse.
--  4. AR-1 / CH-07 : un devis « Facturé » dont toutes les factures sont annulées peut être annulé, ce qui libère sa réservation.
--  5. AR-5 : la marchandise isolée ne sort pas par un bon de livraison.
-- Retour arrière : supabase/rollback/20261230120000_parcours2_vente_rollback.sql

do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    -- 1. contrôle de disponibilité sur le reste à livrer
    execute format($f$
      create or replace function %1$I.controle_disponibilite(p_kind text, p_id uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare v_quote uuid; v_res jsonb;
      begin
        if p_kind = 'facture' then select order_id into v_quote from invoices where id = p_id; end if;
        with need as (
          select x.product_id, sum(x.remaining) as q from invoice_line_delivery x
          where p_kind = 'facture' and x.invoice_id = p_id and x.product_id is not null group by 1
          union all
          select sol.product_id, sum(greatest(sol.quantity - coalesce(sol.qty_delivered, 0), 0)) from sales_order_lines sol join products p on p.id = sol.product_id
          where p_kind = 'devis' and sol.order_id = p_id and sol.line_type <> 'comment' and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
          group by 1
        ), other as (
          select e.product_id, sum(e.quantite) as q from stock_engagements e
          where e.product_id in (select product_id from need)
            and not (e.source = 'facture' and e.document_id = p_id)
            and not (e.source = 'devis' and (e.document_id = p_id or (v_quote is not null and e.document_id = v_quote)))
          group by 1
        )
        select coalesce(jsonb_agg(jsonb_build_object('product_id', n.product_id, 'product', geg_libelle_produit(n.product_id), 'demande', n.q,
                 'physique', d.physique, 'en_transit', d.en_transit, 'achats_a_recevoir', d.achats_a_recevoir,
                 'engage_ailleurs', coalesce(o.q, 0),
                 'manque', n.q - (d.physique + d.en_transit + d.achats_a_recevoir - coalesce(o.q, 0))) order by n.product_id), '[]'::jsonb)
          into v_res
        from need n join stock_disponibilite d on d.product_id = n.product_id left join other o on o.product_id = n.product_id
        where n.q > 0 and d.physique + d.en_transit + d.achats_a_recevoir - coalesce(o.q, 0) < n.q;
        return v_res;
      end $b$ $f$, s);

    -- 3. réponse au demandeur
    execute format($f$
      create or replace function %1$I.doublon_approuver(p_kind text, p_id uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v_requested uuid; v_num text;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'ventes.doublon_valider', 'Seul un Admin ou un Super admin peut valider un doublon possible');
        if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Indiquez pourquoi ce document n''est pas un doublon'); end if;
        insert into duplicate_alerts (doc_kind, doc_id, similaires, requested_by, status, approved_by, approved_at, note)
        values (p_kind, p_id, doublons_detecter(p_kind, p_id), p_user, 'approuve', p_user, now(), btrim(p_note))
        on conflict (doc_kind, doc_id) do update set status = 'approuve', approved_by = p_user, approved_at = now(), note = btrim(p_note),
          similaires = excluded.similaires;
        -- la personne qui a demandé la validation est prévenue (P2-14)
        select requested_by into v_requested from duplicate_alerts where doc_kind = p_kind and doc_id = p_id;
        if v_requested is not null and v_requested <> p_user then
          v_num := case when p_kind = 'devis' then (select number from sales_orders where id = p_id) else (select number from invoices where id = p_id) end;
          insert into public.notifications (user_id, type, title, body, link, read)
          values (v_requested, 'doublon_valide', 'Doublon possible validé',
                  coalesce(v_num, 'Document') || ' : un Admin a confirmé que ce n''est pas un doublon (' || btrim(p_note) || '). Vous pouvez poursuivre.',
                  case when p_kind = 'devis' then '/ventes/devis/' else '/ventes/factures/' end || p_id, false);
        end if;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);
  end loop;
end $do$;

-- 2. lignes d'un devis confirmé
create or replace function public.stock_regles_lignes_devis() returns trigger
language plpgsql as $$
declare v_status text; v_missing jsonb; v_goods boolean;
begin
  if tg_op in ('UPDATE', 'DELETE') and coalesce(old.qty_delivered, 0) > 0 then
    if tg_op = 'DELETE' then
      perform public.geg_refus(format('« %s » : %s déjà livré(s), la ligne ne peut pas être supprimée. Rien n''a été enregistré.', old.description, trim_scale(old.qty_delivered)));
    end if;
    if new.product_id is distinct from old.product_id then
      perform public.geg_refus(format('« %s » : %s déjà livré(s), le produit de la ligne ne peut plus changer. Rien n''a été enregistré.', old.description, trim_scale(old.qty_delivered)));
    end if;
    if new.quantity < old.qty_delivered then
      perform public.geg_refus(format('« %s » : %s déjà livré(s), la quantité ne peut pas être inférieure. Rien n''a été enregistré.', old.description, trim_scale(old.qty_delivered)));
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.line_type = 'comment' or new.product_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.product_id is not distinct from old.product_id and new.quantity <= old.quantity then return new; end if;
  execute format('select status from %I.sales_orders where id = $1', tg_table_schema) into v_status using new.order_id;
  if v_status is distinct from 'confirmed' then return new; end if;
  execute format('select coalesce(product_type, ''storable'') in (''storable'', ''consumable'') from %I.products where id = $1', tg_table_schema) into v_goods using new.product_id;
  if not coalesce(v_goods, false) then return new; end if;
  execute format('select %I.disponibilite_verrouiller($1)', tg_table_schema) using array[new.product_id];
  execute format('select %I.controle_disponibilite(''devis'', $1)', tg_table_schema) into v_missing using new.order_id;
  select coalesce(jsonb_agg(m), '[]'::jsonb) into v_missing from jsonb_array_elements(coalesce(v_missing, '[]'::jsonb)) m where (m ->> 'product_id')::uuid = new.product_id;
  if jsonb_array_length(v_missing) > 0 then
    perform public.geg_refus('Modification refusée : ce devis est confirmé et la disponibilité commerciale ne couvre pas la nouvelle quantité. Rien n''a été enregistré.',
      jsonb_build_object('code', 'disponibilite', 'manques', v_missing));
  end if;
  return new;
end $$;
revoke all on function public.stock_regles_lignes_devis() from public, anon, authenticated;

do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    execute format('drop trigger if exists stock_regles_lignes_devis on %I.sales_order_lines', s);
    execute format('create trigger stock_regles_lignes_devis after insert or delete or update of quantity, product_id on %I.sales_order_lines for each row execute function public.stock_regles_lignes_devis()', s);
  end loop;
end $do$;

-- 4. annulation d'un devis dont toutes les factures sont annulées (E1 inchangé pour le reste)
do $do$
declare v_def text; v_old text := 'if k not in (''project_code'', ''updated_at'') and (to_jsonb(new) -> k)'; v_new text := 'if k not in (''project_code'', ''updated_at'') and not (k = ''status'' and new.status = ''cancelled'' and n = 0) and (to_jsonb(new) -> k)';
begin
  select pg_get_functiondef('public.document_rules()'::regprocedure) into v_def;
  if position(v_new in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'document_rules : règle E1 introuvable, rien n''est modifié'; end if;
  execute replace(v_def, v_old, v_new);
end $do$;

-- 5. marchandise isolée
create or replace function public.stock_regles_lignes_bl() returns trigger
language plpgsql as $$
declare v_p uuid; v_kind text;
begin
  -- AR-5 : la marchandise isolée n'est pas vendable, elle ne sort jamais par un bon de livraison
  if new.warehouse_id is not null and (tg_op = 'INSERT' or new.warehouse_id is distinct from old.warehouse_id) then
    execute format('select kind from %I.warehouses where id = $1', tg_table_schema) into v_kind using new.warehouse_id;
    if v_kind = 'isolated' then
      perform public.geg_refus('Les marchandises isolées ne peuvent pas être livrées à un client. Choisissez un autre dépôt. Rien n''a été enregistré.');
    end if;
  end if;
  if new.line_type = 'comment' or new.product_id is null then return new; end if;
  if new.invoice_line_id is not null then
    execute format('select product_id from %I.invoice_lines where id = $1', tg_table_schema) into v_p using new.invoice_line_id;
    if v_p is not null and v_p <> new.product_id then
      perform public.geg_refus('La ligne du bon de livraison doit porter la même fiche que la ligne de facture qu''elle livre.');
    end if;
  end if;
  if new.order_line_id is not null then
    execute format('select product_id from %I.sales_order_lines where id = $1', tg_table_schema) into v_p using new.order_line_id;
    if v_p is not null and v_p <> new.product_id then
      perform public.geg_refus('La ligne du bon de livraison doit porter la même fiche que la ligne de devis qu''elle livre.');
    end if;
  end if;
  return new;
end $$;
notify pgrst, 'reload schema';
