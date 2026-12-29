-- Retour arrière du parcours 2 (20261230120000) : fonctions précédentes, aucune donnée touchée.
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    execute format('drop trigger if exists stock_regles_lignes_devis on %I.sales_order_lines', s);
    execute format($f$
      create or replace function %1$I.controle_disponibilite(p_kind text, p_id uuid) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare v_quote uuid; v_res jsonb;
      begin
        if p_kind = 'facture' then select order_id into v_quote from invoices where id = p_id; end if;
        with need as (
          select x.product_id, sum(x.quantity) as q from invoice_line_delivery x
          where p_kind = 'facture' and x.invoice_id = p_id and x.product_id is not null group by 1
          union all
          select sol.product_id, sum(sol.quantity) from sales_order_lines sol join products p on p.id = sol.product_id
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
        where d.physique + d.en_transit + d.achats_a_recevoir - coalesce(o.q, 0) < n.q;
        return v_res;
      end $b$ $f$, s);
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
  end loop;
end $do$;
drop function if exists public.stock_regles_lignes_devis();
do $do$
declare v_def text; v_old text := 'if k not in (''project_code'', ''updated_at'') and not (k = ''status'' and new.status = ''cancelled'' and n = 0) and (to_jsonb(new) -> k)'; v_new text := 'if k not in (''project_code'', ''updated_at'') and (to_jsonb(new) -> k)';
begin
  select pg_get_functiondef('public.document_rules()'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then raise exception 'document_rules : règle E1 introuvable, rien n''est modifié'; end if;
  execute replace(v_def, v_old, v_new);
end $do$;
create or replace function public.stock_regles_lignes_bl() returns trigger
language plpgsql as $$
declare v_p uuid;
begin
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
