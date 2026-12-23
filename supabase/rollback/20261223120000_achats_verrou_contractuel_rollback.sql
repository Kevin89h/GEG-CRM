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
do $do$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach t in array array['purchase_orders', 'purchase_order_lines', 'purchase_reception_lines', 'purchase_costs'] loop
      execute format('grant select on %I.%I to authenticated', s, t);
    end loop;
  end loop;
end $do$;
-- L'historique des achats de Singapour n'est retiré que s'il est vide : aucune note ni condition n'est perdue
do $do$
declare n int;
begin
  if to_regclass('geg_singapore.purchase_order_events') is not null then
    select count(*) into n from geg_singapore.purchase_order_events;
    if n = 0 then drop table geg_singapore.purchase_order_events; end if;
  end if;
end $do$;
notify pgrst, 'reload schema';
