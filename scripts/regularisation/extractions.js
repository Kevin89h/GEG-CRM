// D-B: exhaustive historical extraction for the stock regularisation (GEG, decided 03/12/2026).
// READ-ONLY: SELECT statements only, over the WHOLE history of every company schema. Nothing is corrected here.
// Each query takes the company schema (geg_guinee, geg_singapore). Optional columns are read through to_jsonb()
// so that the same queries run on production (no stock engine yet) and on Dev.

const goods = S => `
  goods as (
    select il.id line_id, il.invoice_id, il.product_id, il.quantity q, il.position
    from ${S}.invoice_lines il join ${S}.products p on p.id = il.product_id
    where il.quantity > 0 and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
  ),
  dn_inv as (   -- delivered BL lines attached to the invoice
    select d.invoice_id, dl.product_id, sum(dl.quantity) q, string_agg(distinct d.number, ', ') bls
    from ${S}.delivery_note_lines dl join ${S}.delivery_notes d on d.id = dl.delivery_note_id
    where d.status = 'delivered' and d.invoice_id is not null group by 1, 2
  ),
  dn_quote as ( -- delivered BL lines made from the QUOTE the invoice comes from (gap S-02)
    select i.id invoice_id, dl.product_id, sum(dl.quantity) q, string_agg(distinct d.number, ', ') bls
    from ${S}.invoices i
    join ${S}.delivery_notes d on (to_jsonb(d) ->> 'order_id')::uuid = (to_jsonb(i) ->> 'order_id')::uuid and d.invoice_id is null
    join ${S}.delivery_note_lines dl on dl.delivery_note_id = d.id
    where d.status = 'delivered' and (to_jsonb(i) ->> 'order_id') is not null group by 1, 2
  ),
  alloc as (    -- delivered quantities allocated to the lines of the invoice in their order
    select g.*, coalesce(di.q, 0) + coalesce(dq.q, 0) livre_total, coalesce(di.q, 0) livre_bl_facture, coalesce(dq.q, 0) livre_bl_devis,
      di.bls bls_facture, dq.bls bls_devis,
      greatest(g.q - greatest(coalesce(di.q, 0) + coalesce(dq.q, 0)
        - coalesce(sum(g.q) over (partition by g.invoice_id, g.product_id order by g.position, g.line_id rows between unbounded preceding and 1 preceding), 0), 0), 0) reste
    from goods g
    left join dn_inv di on di.invoice_id = g.invoice_id and di.product_id = g.product_id
    left join dn_quote dq on dq.invoice_id = g.invoice_id and dq.product_id = g.product_id
  )`

const Q = {
  // 0. Unfiltered volumes, to check that nothing was cut off
  volumes: S => `
    select '${S}' societe, t.tbl, t.n from (
      select 'products' tbl, count(*) n from ${S}.products union all
      select 'invoices', count(*) from ${S}.invoices union all
      select 'invoice_lines', count(*) from ${S}.invoice_lines union all
      select 'sales_orders', count(*) from ${S}.sales_orders union all
      select 'sales_order_lines', count(*) from ${S}.sales_order_lines union all
      select 'delivery_notes', count(*) from ${S}.delivery_notes union all
      select 'delivery_note_lines', count(*) from ${S}.delivery_note_lines union all
      select 'stock_levels', count(*) from ${S}.stock_levels union all
      select 'stock_moves', count(*) from ${S}.stock_moves union all
      select 'warehouses', count(*) from ${S}.warehouses union all
      select 'purchase_orders', count(*) from ${S}.purchase_orders union all
      select 'purchase_order_lines', count(*) from ${S}.purchase_order_lines
    ) t`,

  periode: S => `
    select '${S}' societe,
      (select min(issue_date)::text from ${S}.invoices) premiere_facture, (select max(issue_date)::text from ${S}.invoices) derniere_facture,
      (select min(created_at)::date::text from ${S}.stock_moves) premier_mouvement, (select max(created_at)::date::text from ${S}.stock_moves) dernier_mouvement`,

  // 1. Every product: stock by warehouse, commercial position, history markers
  produits: S => `
    with ${goods(S)},
    stock as (select product_id, sum(quantity) s, string_agg(w.name || '=' || trim_scale(quantity), ', ' order by w.name) filter (where quantity <> 0) par_depot
              from ${S}.stock_levels sl join ${S}.warehouses w on w.id = sl.warehouse_id group by 1),
    po as (select l.product_id, sum(greatest(l.quantity - greatest(coalesce((to_jsonb(l) ->> 'qty_received')::numeric, 0),
              coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0)), 0)) p
           from ${S}.purchase_order_lines l join ${S}.purchase_orders o on o.id = l.order_id
           where o.status in ('confirmed', 'ordered', 'in_transit', 'partial') group by 1),
    pend as (select a.product_id, sum(a.reste) o, count(distinct a.invoice_id) nf from alloc a join ${S}.invoices i on i.id = a.invoice_id
             where i.status in ('sent', 'partial', 'paid') and i.number not like 'AVR-%' and a.reste > 0 group by 1),
    inv as (select product_id, count(*) n, max(created_at)::date d from ${S}.stock_moves where type = 'adjustment' group by 1),
    man as (select product_id, count(*) n from ${S}.stock_moves m
            where m.type in ('in', 'out', 'damaged', 'lost', 'destroyed') and coalesce(to_jsonb(m) ->> 'reference_type', to_jsonb(m) ->> 'source_type', '') = '' group by 1),
    sold as (select l.product_id, max(i.issue_date) d, count(*) n from ${S}.invoice_lines l join ${S}.invoices i on i.id = l.invoice_id where i.status <> 'cancelled' group by 1)
    select '${S}' societe, p.id::text product_id, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, p.product_type type, p.is_active actif, u.name unite,
      trim_scale(coalesce(st.s, 0)) stock_total, st.par_depot, trim_scale(coalesce(po.p, 0)) achats_non_recus,
      trim_scale(coalesce(pe.o, 0)) facture_non_livre, coalesce(pe.nf, 0) factures_non_livrees,
      trim_scale(coalesce(st.s, 0) + coalesce(po.p, 0) - coalesce(pe.o, 0)) disponible_m4,
      coalesce(inv.n, 0) inventaires, inv.d::text dernier_inventaire, coalesce(man.n, 0) mouvements_manuels,
      sold.d::text derniere_vente, coalesce(sold.n, 0) lignes_vendues,
      case when sold.d >= date '2026-11-01' then 'P1' when sold.d >= date '2026-09-01' then 'P2' when sold.d is not null then 'P3' else '—' end priorite
    from ${S}.products p left join ${S}.units u on u.id = (to_jsonb(p) ->> 'unit_id')::uuid
    left join stock st on st.product_id = p.id left join po on po.product_id = p.id left join pend pe on pe.product_id = p.id
    left join inv on inv.product_id = p.id left join man on man.product_id = p.id left join sold on sold.product_id = p.id
    order by (coalesce(st.s, 0) + coalesce(po.p, 0) - coalesce(pe.o, 0)), coalesce(to_jsonb(p) ->> 'product_code', p.reference)`,

  // 2. Every invoice line of goods with a remaining quantity: classification for the teams
  lignes_non_livrees: S => `
    with ${goods(S)}
    select '${S}' societe, a.line_id::text line_id, i.number facture, i.issue_date::text date, i.status statut, ac.name client,
      coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, trim_scale(a.q) facture_qte, trim_scale(a.livre_bl_facture) livre_bl_facture,
      a.bls_facture, trim_scale(a.livre_bl_devis) livre_bl_devis, a.bls_devis, trim_scale(a.reste) reste,
      (select min(m.created_at)::date::text from ${S}.stock_moves m where m.product_id = a.product_id and m.type = 'adjustment' and m.created_at::date > i.issue_date) premier_inventaire_posterieur,
      (select count(*) from ${S}.stock_moves m where m.product_id = a.product_id and m.type = 'adjustment' and m.created_at::date > i.issue_date) inventaires_posterieurs,
      (select string_agg(d.number, ', ') from ${S}.delivery_notes d where d.invoice_id = i.id and d.status = 'draft') bl_brouillon,
      (select string_agg(w.name || '=' || trim_scale(s.quantity), ', ') from ${S}.stock_levels s join ${S}.warehouses w on w.id = s.warehouse_id
        where s.product_id = a.product_id and s.quantity <> 0) stock_actuel,
      (select trim_scale(round(sum(l.quantity*l.unit_price*(1-coalesce(l.discount,0)/100)),2)) from ${S}.invoice_lines l where l.invoice_id = i.id)::text montant_ht_facture
    from alloc a join ${S}.invoices i on i.id = a.invoice_id join ${S}.products p on p.id = a.product_id
    left join ${S}.accounts ac on ac.id = i.account_id
    where i.status in ('sent', 'partial', 'paid') and i.number not like 'AVR-%' and a.reste > 0
    order by coalesce(to_jsonb(p) ->> 'product_code', p.reference), i.issue_date, i.number`,

  // 3. Invoices with goods delivered BOTH from the quote and from the invoice (possible double exit, S-02)
  doubles_sorties: S => `
    with ${goods(S)}
    select '${S}' societe, i.number facture, i.issue_date::text date, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, trim_scale(sum(a.q)) facture_qte,
      trim_scale(max(a.livre_bl_facture)) livre_bl_facture, max(a.bls_facture) bls_facture, trim_scale(max(a.livre_bl_devis)) livre_bl_devis, max(a.bls_devis) bls_devis
    from alloc a join ${S}.invoices i on i.id = a.invoice_id join ${S}.products p on p.id = a.product_id
    group by i.number, i.issue_date, coalesce(to_jsonb(p) ->> 'product_code', p.reference), p.name
    having max(a.livre_bl_facture) + max(a.livre_bl_devis) > sum(a.q) or (max(a.livre_bl_facture) > 0 and max(a.livre_bl_devis) > 0)
    order by i.issue_date`,

  // 4. Draft and cancelled-after-delivery BLs
  bl_brouillons: S => `
    select '${S}' societe, d.number bl, d.status, d.created_at::date::text cree, i.number facture, i.status statut_facture, a.name client,
      (select string_agg(coalesce(coalesce(to_jsonb(p) ->> 'product_code', p.reference), '—') || ' ' || coalesce(p.name, l.description) || ' × ' || trim_scale(l.quantity), ' ; ' order by l.position)
        from ${S}.delivery_note_lines l left join ${S}.products p on p.id = l.product_id where l.delivery_note_id = d.id) lignes,
      (select string_agg(d2.number || ' (' || d2.status || ')', ', ') from ${S}.delivery_notes d2
        where d2.invoice_id = d.invoice_id and d2.id <> d.id and d2.status <> 'cancelled') autres_bl_meme_facture
    from ${S}.delivery_notes d left join ${S}.invoices i on i.id = d.invoice_id left join ${S}.accounts a on a.id = coalesce(d.account_id, i.account_id)
    where d.status = 'draft' order by d.created_at`,

  bl_livres_sans_mouvement: S => `
    select '${S}' societe, d.number bl, d.created_at::date::text date, i.number facture, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, trim_scale(l.quantity) quantite
    from ${S}.delivery_note_lines l join ${S}.delivery_notes d on d.id = l.delivery_note_id join ${S}.products p on p.id = l.product_id
    left join ${S}.invoices i on i.id = d.invoice_id
    where d.status = 'delivered' and coalesce(p.product_type, 'storable') in ('storable', 'consumable')
      and not exists (select 1 from ${S}.stock_moves m where m.product_id = l.product_id and m.type = 'out'
        and (to_jsonb(m) ->> 'reference_id' = d.id::text or to_jsonb(m) ->> 'delivery_note_id' = d.id::text or to_jsonb(m) ->> 'reference' = d.number))
    order by d.created_at`,

  // 5. Draft invoices and free lines
  factures_brouillons: S => `
    select '${S}' societe, i.number facture, i.issue_date::text date, ac.name client,
      (select count(*) from ${S}.invoice_lines l where l.invoice_id = i.id) lignes,
      (select count(*) from ${S}.invoice_lines l where l.invoice_id = i.id and l.product_id is null and (l.quantity <> 0 or l.unit_price <> 0)) lignes_libres
    from ${S}.invoices i left join ${S}.accounts ac on ac.id = i.account_id where i.status = 'draft' order by i.issue_date`,

  lignes_libres: S => `
    select '${S}' societe, 'Devis' doc_type, s.number doc, s.status, s.date_order::text date, ac.name client, l.description, trim_scale(l.quantity) q, trim_scale(l.unit_price) prix
    from ${S}.sales_order_lines l join ${S}.sales_orders s on s.id = l.order_id left join ${S}.accounts ac on ac.id = s.account_id
    where l.product_id is null and (l.quantity <> 0 or l.unit_price <> 0) and s.status not in ('cancelled', 'invoiced')
    union all
    select '${S}', 'Facture', i.number, i.status, i.issue_date::text, ac.name, l.description, trim_scale(l.quantity), trim_scale(l.unit_price)
    from ${S}.invoice_lines l join ${S}.invoices i on i.id = l.invoice_id left join ${S}.accounts ac on ac.id = i.account_id
    where l.product_id is null and (l.quantity <> 0 or l.unit_price <> 0) and i.status in ('sent', 'partial', 'paid', 'draft')
    order by 2, 3`,

  // 6. Stock checks: services with stock, negative stock, stock vs movements, moves without warehouse
  stocks_anormaux: S => `
    with mv as (
      select product_id, warehouse_id, sum(q) bal from (
        select product_id, to_warehouse_id warehouse_id, quantity q from ${S}.stock_moves where type in ('in', 'transfer') and to_warehouse_id is not null
        union all select product_id, from_warehouse_id, -quantity from ${S}.stock_moves where type in ('out', 'transfer', 'damaged', 'lost', 'destroyed') and from_warehouse_id is not null
      ) x group by 1, 2),
    adj as (select product_id, to_warehouse_id warehouse_id, count(*) n from ${S}.stock_moves where type = 'adjustment' group by 1, 2)
    select '${S}' societe, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, p.product_type type, w.name depot, w.is_active depot_actif,
      trim_scale(coalesce(s.quantity, 0)) stock, trim_scale(coalesce(mv.bal, 0)) solde_mouvements, coalesce(adj.n, 0) ajustements,
      case when p.product_type = 'service' and coalesce(s.quantity, 0) <> 0 then 'Prestation avec du stock'
           when coalesce(s.quantity, 0) < 0 then 'Stock négatif'
           when not w.is_active and coalesce(s.quantity, 0) <> 0 then 'Stock dans un dépôt inactif'
           when coalesce(s.quantity, 0) = 0 and coalesce(mv.bal, 0) < 0 then 'Stock à 0, sorties supérieures aux entrées'
           else 'Écart stock / mouvements sans inventaire' end motif
    from ${S}.stock_levels s full join mv on mv.product_id = s.product_id and mv.warehouse_id = s.warehouse_id
    join ${S}.products p on p.id = coalesce(s.product_id, mv.product_id) join ${S}.warehouses w on w.id = coalesce(s.warehouse_id, mv.warehouse_id)
    left join adj on adj.product_id = p.id and adj.warehouse_id = w.id
    where (p.product_type = 'service' and coalesce(s.quantity, 0) <> 0) or coalesce(s.quantity, 0) < 0
       or (not w.is_active and coalesce(s.quantity, 0) <> 0)
       or (coalesce(adj.n, 0) = 0 and coalesce(s.quantity, 0) <> coalesce(mv.bal, 0))
    union all
    select '${S}', coalesce(to_jsonb(p) ->> 'product_code', p.reference), p.name, p.product_type, '(aucun dépôt)', null, null, trim_scale(m.quantity), 0,
      'Mouvement sans dépôt (' || m.type || ', ' || m.created_at::date || ')'
    from ${S}.stock_moves m join ${S}.products p on p.id = m.product_id where m.from_warehouse_id is null and m.to_warehouse_id is null
    order by 2`,

  // 7. Inventories and manual movements, in chronological order
  mouvements_manuels: S => `
    select '${S}' societe, m.created_at::date::text date, m.type, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, trim_scale(m.quantity) quantite,
      wf.name depot_origine, wt.name depot_destination, coalesce(to_jsonb(m) ->> 'notes', to_jsonb(m) ->> 'reason', to_jsonb(m) ->> 'reference', '') motif_ou_reference,
      u.full_name auteur
    from ${S}.stock_moves m join ${S}.products p on p.id = m.product_id
    left join ${S}.warehouses wf on wf.id = m.from_warehouse_id left join ${S}.warehouses wt on wt.id = m.to_warehouse_id
    left join public.profiles u on u.id::text = coalesce(to_jsonb(m) ->> 'user_id', to_jsonb(m) ->> 'created_by')
    where m.type in ('adjustment', 'damaged', 'lost', 'destroyed') or (m.type in ('in', 'out', 'transfer')
      and coalesce(to_jsonb(m) ->> 'reference_type', to_jsonb(m) ->> 'source_type', '') = ''
      and coalesce(to_jsonb(m) ->> 'reference_id', to_jsonb(m) ->> 'delivery_note_id', '') = '')
    order by m.created_at`,

  // 8. Purchase receptions: open orders, received status inconsistent with reception lines
  achats: S => `
    select '${S}' societe, o.number commande, o.status, (to_jsonb(o) ->> 'order_date') date, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit,
      trim_scale(l.quantity) commande_qte, trim_scale(coalesce((to_jsonb(l) ->> 'qty_received')::numeric, 0)) qty_received,
      trim_scale(coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0)) recu_receptions,
      case when o.status = 'received' and coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0) < l.quantity then 'Statut « reçue » sans réception complète'
           when coalesce((to_jsonb(l) ->> 'qty_received')::numeric, 0) <> coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0) then 'Quantité reçue ≠ réceptions'
           when o.status in ('confirmed', 'ordered', 'in_transit', 'partial') then 'Commande ouverte'
           else 'Annulée avec réception' end motif
    from ${S}.purchase_order_lines l join ${S}.purchase_orders o on o.id = l.order_id left join ${S}.products p on p.id = l.product_id
    where o.status in ('confirmed', 'ordered', 'in_transit', 'partial')
       or (o.status = 'received' and coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0) < l.quantity)
       or coalesce((to_jsonb(l) ->> 'qty_received')::numeric, 0) <> coalesce((select sum(quantity) from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id), 0)
       or (o.status = 'cancelled' and exists (select 1 from ${S}.purchase_reception_lines rl where rl.order_line_id = l.id))
    order by o.number`,

  // 9. Product duplicates (same normalised name) and unit inconsistencies
  doublons_produits: S => `
    with n as (select p.*, regexp_replace(lower(translate(p.name, 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc')), '[^a-z0-9]+', '', 'g') k from ${S}.products p)
    select '${S}' societe, n.k cle, coalesce(to_jsonb(n) ->> 'product_code', n.reference) code, n.name produit, n.product_type type, n.is_active actif,
      (select trim_scale(sum(quantity)) from ${S}.stock_levels s where s.product_id = n.id) stock,
      (select count(*) from ${S}.invoice_lines l where l.product_id = n.id) lignes_facture
    from n where n.k in (select k from n group by k having count(*) > 1) order by n.k, coalesce(to_jsonb(n) ->> 'product_code', n.reference)`,

  unites: S => `
    select '${S}' societe, 'Devis' doc_type, s.number doc, s.status, s.date_order::text date, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit, trim_scale(l.quantity) q, ul.name unite_ligne, up.name unite_fiche
    from ${S}.sales_order_lines l join ${S}.sales_orders s on s.id = l.order_id join ${S}.products p on p.id = l.product_id
    join ${S}.units ul on ul.id = (to_jsonb(l) ->> 'unit_id')::uuid join ${S}.units up on up.id = (to_jsonb(p) ->> 'unit_id')::uuid where (to_jsonb(l) ->> 'unit_id')::uuid <> (to_jsonb(p) ->> 'unit_id')::uuid
    union all
    select '${S}', 'Facture', i.number, i.status, i.issue_date::text, coalesce(to_jsonb(p) ->> 'product_code', p.reference), p.name, trim_scale(l.quantity), ul.name, up.name
    from ${S}.invoice_lines l join ${S}.invoices i on i.id = l.invoice_id join ${S}.products p on p.id = l.product_id
    join ${S}.units ul on ul.id = (to_jsonb(l) ->> 'unit_id')::uuid join ${S}.units up on up.id = (to_jsonb(p) ->> 'unit_id')::uuid where (to_jsonb(l) ->> 'unit_id')::uuid <> (to_jsonb(p) ->> 'unit_id')::uuid
    order by 2, 3`,

  // 10. Commercial duplicates over the whole history, with both AR-11 criteria
  doublons_documents: S => `
    with f as (select i.id, i.number, i.issue_date, i.account_id, i.status, (select round(sum(l.quantity*l.unit_price*(1-coalesce(l.discount,0)/100)),2) from ${S}.invoice_lines l where l.invoice_id = i.id) total from ${S}.invoices i where i.status <> 'cancelled' and i.number not like 'AVR-%'),
    lp as (select distinct l.invoice_id, l.product_id from ${S}.invoice_lines l where l.product_id is not null)
    select '${S}' societe, 'Même client, même montant, même date' critere, a.name client, f1.number facture_1, f2.number facture_2, f1.issue_date::text date_1, f2.issue_date::text date_2, f1.total::text montant_1, f2.total::text montant_2, null produit
    from f f1 join f f2 on f2.account_id = f1.account_id and f2.issue_date = f1.issue_date and f2.total = f1.total and f2.id > f1.id
    left join ${S}.accounts a on a.id = f1.account_id
    union all
    select '${S}', 'Même client, même produit, moins de 5 jours', a.name, f1.number, f2.number, f1.issue_date::text, f2.issue_date::text, f1.total::text, f2.total::text, coalesce(to_jsonb(p) ->> 'product_code', p.reference) || ' ' || p.name
    from f f1 join lp l1 on l1.invoice_id = f1.id
    join f f2 on f2.account_id = f1.account_id and f2.id <> f1.id and f2.issue_date >= f1.issue_date and f2.issue_date - f1.issue_date < 5 and (f2.issue_date > f1.issue_date or f2.id > f1.id)
    join lp l2 on l2.invoice_id = f2.id and l2.product_id = l1.product_id
    join ${S}.products p on p.id = l1.product_id left join ${S}.accounts a on a.id = f1.account_id
    order by 2, 4`,

  depots: S => `
    select '${S}' societe, w.id::text, w.name depot, w.is_active actif, to_jsonb(w) ->> 'code' code, to_jsonb(w) ->> 'kind' nature,
      (select trim_scale(sum(quantity)) from ${S}.stock_levels s where s.warehouse_id = w.id) stock_total,
      (select count(*) from ${S}.stock_levels s where s.warehouse_id = w.id and s.quantity <> 0) references_en_stock
    from ${S}.warehouses w order by w.name`,
  // 15. D-B (04/12/2026): old adjustments whose direction was never recorded. They are NEVER counted as entries:
  // the stock card shows them in a separate column and the CUMP ignores them until the teams settle each one.
  ajustements_sens_inconnu: S => `
    select '${S}' societe, m.id::text move_id, m.created_at::date::text date, coalesce(to_jsonb(p) ->> 'product_code', p.reference) code, p.name produit,
      trim_scale(m.quantity) quantite, coalesce(wt.name, wf.name, '(aucun dépôt)') depot,
      coalesce(to_jsonb(m) ->> 'notes', to_jsonb(m) ->> 'reason', to_jsonb(m) ->> 'reference', '') motif_ou_reference, u.full_name auteur,
      (select trim_scale(sum(quantity)) from ${S}.stock_levels s where s.product_id = m.product_id) stock_actuel_produit,
      -- Proposal only (never applied): an "Inventaire: X → Y" note tells the direction; the teams confirm it
      case when inv.x is null then 'Non déductible du motif'
           when inv.y - inv.x = m.quantity then 'Entrée proposée (inventaire ' || trim_scale(inv.x) || ' → ' || trim_scale(inv.y) || ')'
           when inv.x - inv.y = m.quantity then 'Sortie proposée (inventaire ' || trim_scale(inv.x) || ' → ' || trim_scale(inv.y) || ')'
           else 'Motif incohérent avec la quantité' end sens_propose_a_confirmer
    from ${S}.stock_moves m join ${S}.products p on p.id = m.product_id
    left join ${S}.warehouses wf on wf.id = m.from_warehouse_id left join ${S}.warehouses wt on wt.id = m.to_warehouse_id
    left join public.profiles u on u.id::text = coalesce(to_jsonb(m) ->> 'user_id', to_jsonb(m) ->> 'created_by')
    left join lateral (select replace(r[1], ',', '.')::numeric x, replace(r[2], ',', '.')::numeric y from regexp_matches(coalesce(to_jsonb(m) ->> 'notes', to_jsonb(m) ->> 'reason', to_jsonb(m) ->> 'reference', ''), '([0-9]+(?:[.,][0-9]+)?)[[:space:]]*→[[:space:]]*([0-9]+(?:[.,][0-9]+)?)') r) inv on true
    where m.type = 'adjustment' and coalesce(to_jsonb(m) ->> 'direction', '') not in ('+', '-')
    order by m.created_at`,
}

module.exports = { Q, SCHEMAS: ['geg_guinee', 'geg_singapore'] }
