-- Retour arrière de 20261223120000_achats_verrou_contractuel.sql : retire les verrous et l'unicité, ne touche aucune donnée.
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists achats_verrou_commande on %I.purchase_orders', s);
    execute format('drop trigger if exists achats_verrou_lignes on %I.purchase_order_lines', s);
    execute format('drop trigger if exists achats_verrou_frais on %I.purchase_costs', s);
    execute format('drop trigger if exists achats_reception_depot on %I.purchase_reception_lines', s);
    execute format('drop index if exists %I.purchase_receptions_numero_unique', s);
  end loop;
end $do$;
drop function if exists public.achats_verrou_commande();
drop function if exists public.achats_verrou_lignes();
drop function if exists public.achats_verrou_frais();
drop function if exists public.achats_reception_depot();
