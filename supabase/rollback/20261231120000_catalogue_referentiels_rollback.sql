-- Retour arrière du catalogue (20261231120000). Aucune ligne n'est supprimée : les conditionnements créés restent des unités ordinaires,
-- et une fiche qui en utilise un garde son libellé dans « Autre » (« Bidon 20 L »).
do $do$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists catalogue_fiche_referentiels on %I.products', s);
    execute format('drop trigger if exists catalogue_regles_conditionnement on %I.units', s);
    execute format('drop trigger if exists catalogue_regles_categorie on %I.product_categories', s);
    execute format($f$ update %I.products set packaging_other = packaging, packaging = 'Autre'
      where packaging is not null and packaging not in ('1 L', '4 L', '5 L', '20 L', '200 L', '208 L', 'Autre') $f$, s);
    execute format($f$ alter table %I.products add constraint products_packaging_check check (packaging in ('1 L', '4 L', '5 L', '20 L', '200 L', '208 L', 'Autre')) $f$, s);
    execute format('drop index if exists %I.units_conditionnement_unique', s);
    execute format('drop index if exists %I.product_categories_unique', s);
    execute format('alter table %I.units drop column if exists kind, drop column if exists capacity, drop column if exists measure, drop column if exists base_key, drop column if exists is_active', s);
    execute format('alter table %I.product_categories drop column if exists cle, drop column if exists is_active', s);
    foreach t in array array['units', 'product_categories'] loop
      execute format('drop policy if exists perm_insert on %I.%I', s, t);
      execute format('drop policy if exists perm_update on %I.%I', s, t);
      execute format('create policy perm_insert on %1$I.%2$I as restrictive for insert to authenticated with check ((select public.has_any_permission(array[%3$L], %1$L)))', s, t, case t when 'units' then 'parametres.gerer' else 'produits.gerer' end);
      execute format('create policy perm_update on %1$I.%2$I as restrictive for update to authenticated using ((select public.has_any_permission(array[%3$L], %1$L))) with check ((select public.has_any_permission(array[%3$L], %1$L)))', s, t, case t when 'units' then 'parametres.gerer' else 'produits.gerer' end);
    end loop;
  end loop;
end $do$;
drop function if exists public.catalogue_fiche_referentiels();
drop function if exists public.catalogue_regles_conditionnement();
drop function if exists public.catalogue_regles_categorie();
drop function if exists public.geg_cle_libelle(text);
delete from public.role_permissions where permission_key = 'catalogue.referentiels';
delete from public.permission_catalog where key = 'catalogue.referentiels';
