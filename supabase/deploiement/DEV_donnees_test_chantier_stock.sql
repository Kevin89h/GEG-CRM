-- Données de la campagne de tests manuels du chantier stock — base DEV UNIQUEMENT (jamais en production).
-- Préfixe « TEST CHANTIER » + suffixe horodaté (rejouable). Les stocks sont posés par les fonctions du moteur
-- (réception d'achat valorisée, entrée manuelle non valorisée), jamais par écriture directe.
begin;
create temporary table fx (cle text, valeur text, detail text) on commit drop;
do $$
declare sfx text := to_char(now(), 'DDHH24MI');
  v_admin uuid := (select id from public.profiles where email = 'test-admin@example.com');
  v_unit uuid; v_lam uuid; v_sig uuid; v_kan uuid; v_acc uuid; v_sup uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; po uuid; pol uuid; inv uuid; n int; r jsonb;
begin
  select id into v_unit from geg_guinee.units where name = 'Unité' limit 1;
  select id into v_lam from geg_guinee.warehouses where name = 'Depot Lambanyi';
  select id into v_sig from geg_guinee.warehouses where name = 'Siguiri';

  -- Dépôt de Kankan (existence physique confirmée par GEG le 04/12/2026)
  select id into v_kan from geg_guinee.warehouses where name = 'Depot Kankan';
  if v_kan is null then
    insert into geg_guinee.warehouses (name, city, kind, is_active) values ('Depot Kankan', 'Kankan', 'physical', true) returning id into v_kan;
  end if;
  insert into fx values ('Dépôt', 'Depot Kankan', 'dépôt physique actif, vide');

  insert into geg_guinee.accounts (name) values ('TEST CHANTIER Client ' || sfx) returning id into v_acc;
  insert into fx values ('Client', 'TEST CHANTIER Client ' || sfx, 'client de tous les documents de test');

  select coalesce(max(substring(product_code from 5)::int), 0) into n from geg_guinee.products where product_code ~ '^PRD-\d+$';
  insert into geg_guinee.products (name, product_code, product_type, packaging, packaging_status, unit_id, unit_ids, brand, currency, sell_price, is_active, can_be_sold, can_be_purchased)
    values ('TEST CHANTIER HUILE 15W40 20 L ' || sfx, 'PRD-' || lpad((n + 1)::text, 5, '0'), 'storable', '20 L', 'valide', v_unit, array[v_unit], 'TESTCH', 'GNF', 300000, true, true, true) returning id into p1;
  insert into geg_guinee.products (name, product_code, product_type, packaging, packaging_status, unit_id, unit_ids, brand, currency, sell_price, is_active, can_be_sold, can_be_purchased)
    values ('TEST CHANTIER GRAISSE EP2 4 L ' || sfx, 'PRD-' || lpad((n + 2)::text, 5, '0'), 'storable', '4 L', 'valide', v_unit, array[v_unit], 'TESTCH', 'GNF', 450000, true, true, true) returning id into p2;
  insert into geg_guinee.products (name, product_code, product_type, packaging, packaging_other, packaging_status, unit_id, unit_ids, currency, sell_price, is_active, can_be_sold, can_be_purchased)
    values ('TEST CHANTIER FILTRE A HUILE ' || sfx, 'PRD-' || lpad((n + 3)::text, 5, '0'), 'storable', 'Autre', 'pièce', 'valide', v_unit, array[v_unit], 'GNF', 120000, true, true, true) returning id into p3;
  insert into geg_guinee.products (name, product_code, product_type, packaging, packaging_status, unit_id, unit_ids, brand, currency, sell_price, is_active, can_be_sold, can_be_purchased)
    values ('TEST CHANTIER LUBRIFIANT DIRECT 208 L ' || sfx, 'PRD-' || lpad((n + 4)::text, 5, '0'), 'storable', '208 L', 'valide', v_unit, array[v_unit], 'TESTCH', 'GNF', 4000000, true, true, true) returning id into p4;

  -- P1 : 20 en stock à Lambanyi + 6 à Siguiri, par une RÉCEPTION d'achat (valorisée : CUMP 200 000 GNF)
  insert into geg_guinee.purchase_orders (number, supplier_name, status, currency, notes) values ('PO-TEST-CH-1-' || sfx, 'TEST CHANTIER Fournisseur', 'confirmed', 'GNF', 'TEST CHANTIER') returning id into po;
  insert into geg_guinee.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) select po, p1, name, 26, 200000, 0 from geg_guinee.products where id = p1 returning id into pol;
  r := geg_guinee.achat_receptionner(po, geg_guinee.numero_suivant('BR', current_date), jsonb_build_array(
         jsonb_build_object('order_line_id', pol, 'quantity', 20, 'unit_price', 200000, 'warehouse_id', v_lam),
         jsonb_build_object('order_line_id', pol, 'quantity', 6, 'unit_price', 200000, 'warehouse_id', v_sig)), v_admin);
  insert into fx select 'Fiche P1 (20 Lambanyi + 6 Siguiri, valorisée 200 000)', product_code, name from geg_guinee.products where id = p1;

  -- P2 : aucun stock ; commande d'achat CONFIRMÉE de 10 à 250 000 (réceptions complète, partielle, excessive, CUMP)
  insert into fx select 'Fiche P2 (aucun stock, commande de 10 à recevoir)', product_code, name from geg_guinee.products where id = p2;
  insert into geg_guinee.purchase_orders (number, supplier_name, status, currency, notes) values ('PO-TEST-CH-2-' || sfx, 'TEST CHANTIER Fournisseur', 'confirmed', 'GNF', 'TEST CHANTIER') returning id into po;
  insert into geg_guinee.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) select po, p2, name, 10, 250000, 0 from geg_guinee.products where id = p2;
  insert into fx values ('Commande d''achat P2 × 10 (confirmée, 250 000)', 'PO-TEST-CH-2-' || sfx, po::text);
  -- seconde commande de P2 à un autre prix (CUMP sur réceptions successives)
  insert into geg_guinee.purchase_orders (number, supplier_name, status, currency, notes) values ('PO-TEST-CH-3-' || sfx, 'TEST CHANTIER Fournisseur', 'confirmed', 'GNF', 'TEST CHANTIER') returning id into po;
  insert into geg_guinee.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) select po, p2, name, 10, 310000, 0 from geg_guinee.products where id = p2;
  insert into fx values ('Commande d''achat P2 × 10 (confirmée, 310 000)', 'PO-TEST-CH-3-' || sfx, po::text);

  -- P3 : 6 à Lambanyi + 4 à Siguiri, par une ENTRÉE MANUELLE (stock repris, NON valorisé)
  perform geg_guinee.stock_appliquer('in', p3, null, v_lam, 6, v_admin, 'TEST CHANTIER : stock de départ', 'Données de test');
  perform geg_guinee.stock_appliquer('in', p3, null, v_sig, 4, v_admin, 'TEST CHANTIER : stock de départ', 'Données de test');
  insert into fx select 'Fiche P3 (6 Lambanyi + 4 Siguiri, non valorisée)', product_code, name from geg_guinee.products where id = p3;

  -- P4 : livraison directe — commande d'achat EN TRANSIT × 3 et facture émise × 3 (couverte par l'achat)
  insert into fx select 'Fiche P4 (livraison directe, aucun stock)', product_code, name from geg_guinee.products where id = p4;
  insert into geg_guinee.purchase_orders (number, supplier_name, status, currency, notes) values ('PO-TEST-CH-4-' || sfx, 'TEST CHANTIER Fournisseur', 'in_transit', 'GNF', 'TEST CHANTIER') returning id into po;
  insert into geg_guinee.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) select po, p4, name, 3, 3000000, 0 from geg_guinee.products where id = p4;
  insert into fx values ('Commande d''achat P4 × 3 (en transit)', 'PO-TEST-CH-4-' || sfx, po::text);
  insert into geg_guinee.invoices (number, account_id, status, currency, issue_date, notes) values ('FAC-TEST-CH-D-' || sfx, v_acc, 'draft', 'GNF', current_date, 'TEST CHANTIER') returning id into inv;
  insert into geg_guinee.invoice_lines (invoice_id, product_id, description, quantity, unit_price, discount, position) select inv, p4, name, 3, 4000000, 0, 0 from geg_guinee.products where id = p4;
  update geg_guinee.invoices set status = 'sent' where id = inv;
  insert into fx values ('Facture émise P4 × 3 (livraison directe)', 'FAC-TEST-CH-D-' || sfx, inv::text);
end $$;
select cle, valeur, detail from fx;
commit;
