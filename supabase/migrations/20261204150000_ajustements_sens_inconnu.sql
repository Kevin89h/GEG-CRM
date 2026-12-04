-- Chantier stock (4/4) — D-B, consigne GEG du 04/12/2026 : les anciens ajustements dont le sens n'est pas connu
-- (mouvements « adjustment » antérieurs au moteur, sans sens enregistré) ne sont JAMAIS considérés automatiquement
-- comme des entrées.
-- - Fiche de stock (STK-11) : ils ne sont comptés ni en entrée ni en sortie ; leur quantité est affichée à part
--   (colonne « sens_inconnu ») pour être régularisée avec les équipes.
-- - CUMP (AR-6) : un tel mouvement ne change pas la valorisation.
-- Retour arrière : supabase/rollback/20261204150000_ajustements_sens_inconnu_rollback.sql

do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- AR-6 : CUMP — appliqué à chaque mouvement (déclencheur sur stock_moves)
    execute format($f$
      create or replace function %1$I.cump_appliquer(p_move uuid) returns void
      language plpgsql set search_path = %1$I, public as $b$
      declare m record; v record; v_sign int; v_cost numeric; v_q numeric; v_qv numeric; v_cump numeric; v_out_valued numeric;
              v_rl record; v_event text; v_rate numeric; v_orig numeric; v_cur text; v_prov boolean;
      begin
        select * into m from stock_moves where id = p_move;
        -- les transferts entre dépôts ne changent ni la quantité détenue ni sa valeur
        if m.type = 'transfer' then return; end if;
        -- D-B (GEG 04/12/2026) : un ancien ajustement dont le sens n'est pas connu n'est jamais compté comme une entrée
        -- (ni comme une sortie) : il ne change pas la valorisation et reste à régulariser
        if m.type = 'adjustment' and m.direction is null then return; end if;
        v_sign := case when m.type in ('in') then 1 when m.type = 'adjustment' then case when m.direction = '-' then -1 else 1 end else -1 end;
        insert into stock_valuation (product_id) values (m.product_id) on conflict do nothing;
        select * into v from stock_valuation where product_id = m.product_id for update;
        v_q := v.quantity; v_qv := v.quantity_valued; v_cump := v.unit_cost;
        if v_sign > 0 then
          v_event := 'entree';
          -- coût de l'entrée : réception = coût d'approche converti ; autre entrée = CUMP courant (aucun coût inventé)
          if m.doc_type = 'reception' then
            select * into v_rl from purchase_reception_lines where id = m.doc_line_id;
            v_cost := v_rl.cost_unit; v_cur := v_rl.cost_currency; v_orig := v_rl.cost_unit_original; v_rate := v_rl.exchange_rate; v_prov := v_rl.cost_provisional;
          elsif m.doc_type in ('customer_return', 'inventory') then   -- entrée manuelle : non valorisée (valorisation initiale validée par un Admin)
            v_cost := v_cump;
          end if;
          if v_cost is not null then
            v_cump := case when v_qv + m.quantity > 0 then (coalesce(v_cump, 0) * v_qv + v_cost * m.quantity) / (v_qv + m.quantity) else v_cost end;
            v_qv := v_qv + m.quantity;
          end if;
          v_q := v_q + m.quantity;
        else
          v_event := 'sortie';
          v_cost := v_cump;
          v_out_valued := case when v_q > 0 then least(v_qv, m.quantity * v_qv / v_q) else 0 end;
          v_q := greatest(v_q - m.quantity, 0); v_qv := greatest(v_qv - v_out_valued, 0);
          if v_qv = 0 and v_q = 0 then null; end if;
        end if;
        update stock_moves set unit_cost = v_cost where id = m.id;
        insert into stock_cost_history (product_id, at, event, doc_type, doc_id, move_id, quantity, unit_cost, original_currency, original_unit_cost,
                                        exchange_rate, provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id)
        values (m.product_id, m.created_at, v_event, m.doc_type, m.doc_id, m.id, m.quantity * v_sign, v_cost, v_cur, v_orig, v_rate, v_prov,
                v.quantity, v.quantity_valued, v.unit_cost, v_q, v_qv, v_cump, m.user_id);
        update stock_valuation set quantity = v_q, quantity_valued = v_qv, unit_cost = v_cump, updated_at = now() where product_id = m.product_id;
      end $b$ $f$, s);

    execute format('drop function if exists %I.fiche_stock(uuid, uuid, date, date)', s);
    -- STK-11 : fiche de stock par article, dépôt et période, avec solde progressif (tous les mouvements, pièce d'origine)
    execute format($f$
      create or replace function %1$I.fiche_stock(p_product uuid, p_warehouse uuid, p_from date, p_to date)
      returns table (at timestamptz, piece text, doc_type text, doc_id uuid, libelle text, entree numeric, sortie numeric, solde numeric, move_id uuid, sens_inconnu numeric)
      language sql stable set search_path = %1$I, public as $b$
        with m as (
          select sm.id, sm.created_at, sm.reference, sm.doc_type, sm.doc_id, coalesce(sm.notes, sm.reason, sm.type) as libelle,
                 case when sm.to_warehouse_id = p_warehouse and (sm.type <> 'adjustment' or sm.direction = '+') then sm.quantity else 0 end as e,
                 case when sm.from_warehouse_id = p_warehouse and sm.type <> 'adjustment' then sm.quantity
                      when sm.type = 'adjustment' and sm.direction = '-' and (sm.from_warehouse_id = p_warehouse or sm.to_warehouse_id = p_warehouse) then sm.quantity else 0 end as s,
                 case when sm.type = 'adjustment' and sm.direction is null then sm.quantity end as x
          from stock_moves sm
          where sm.product_id = p_product and (sm.from_warehouse_id = p_warehouse or sm.to_warehouse_id = p_warehouse)
        ), ouverture as (
          select coalesce(sum(e - s), 0) as q from m where p_from is not null and created_at < p_from
        )
        select null::timestamptz, 'Solde au ' || to_char(p_from, 'DD/MM/YYYY'), null, null, 'Report', null, null, (select q from ouverture), null::uuid, null::numeric where p_from is not null
        union all
        select m.created_at, m.reference, m.doc_type, m.doc_id, m.libelle, nullif(m.e, 0), nullif(m.s, 0),
               (select q from ouverture) + sum(m.e - m.s) over (order by m.created_at, m.id), m.id, m.x
        from m where (p_from is null or m.created_at >= p_from) and (p_to is null or m.created_at < p_to + 1)
        order by 1 nulls first, 9
      $b$ $f$, s);
    execute format('revoke all on function %I.fiche_stock(uuid,uuid,date,date) from public, anon, authenticated', s);
    execute format('grant execute on function %I.fiche_stock(uuid,uuid,date,date) to service_role', s);
    execute format('revoke all on function %I.cump_appliquer(uuid) from public, anon, authenticated', s);
    execute format('grant execute on function %I.cump_appliquer(uuid) to service_role', s);
  end loop;
end $do$;

notify pgrst, 'reload schema';
