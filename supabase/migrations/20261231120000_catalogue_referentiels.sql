-- Catalogue produits (demande GEG du 30/12/2026) : un seul référentiel de conditionnements, un seul référentiel de catégories.
--  1. La liste fixe des fiches (1 L, 4 L, 5 L, 20 L, 200 L, 208 L, Autre) et la table des unités deviennent UN référentiel : la table
--     units, dont chaque conditionnement a un type, une contenance et une unité de mesure. Le libellé est fabriqué par la base.
--  2. Les anciennes unités (sans type) restent en place, citées par les anciennes fiches et lignes de devis ; elles ne sont plus proposées.
--     AUCUNE fiche, quantité, ligne ni prix n'est converti : une ancienne fiche garde sa valeur jusqu'à sa validation manuelle.
--  3. Une fiche de marchandise créée ou dont le conditionnement change prend un conditionnement du référentiel (une fiche = un conditionnement).
--  4. Catégories : même nom à l'accent, à la majuscule ou au pluriel près = doublon refusé. Rien n'est supprimé, on désactive.
--  5. Nouvelle prérogative « catalogue.referentiels » : Admin et Super admin seulement, jamais accordée par exception.
-- Retour arrière : supabase/rollback/20261231120000_catalogue_referentiels_rollback.sql

create or replace function public.geg_cle_libelle(p text) returns text language sql immutable as $$
  select replace(regexp_replace(regexp_replace(translate(lower(btrim(coalesce(p, ''))), 'àâäáãéèêëîïíìôöóòõùûüúçñ', 'aaaaaeeeeiiiiooooouuuucn'),
         '[^a-z0-9]+', ' ', 'g'), '([a-z0-9]{3,})[sx]\M', '\1', 'g'), ' ', '')
$$;

-- Conditionnement : contrôle des trois champs, libellé et clé d'unicité (1 L = 1000 mL, 1 t = 1000 kg)
create or replace function public.catalogue_regles_conditionnement() returns trigger language plpgsql as $$
declare v_other record; v_word text; v_factor numeric; v_family text;
begin
  if tg_op = 'DELETE' then
    perform public.geg_refus('Un conditionnement ne se supprime pas : désactivez-le, son historique est conservé.');
  end if;
  if tg_op = 'UPDATE' then
    if (new.name, new.kind, new.capacity, new.measure) is distinct from (old.name, old.kind, old.capacity, old.measure) then
      perform public.geg_refus('Un conditionnement existant ne se modifie pas : désactivez-le et créez le bon.');
    end if;
    return new;
  end if;
  if new.kind is null then
    perform public.geg_refus('Un conditionnement se crée avec un type, une contenance et une unité de mesure (Paramètres, Catégories et conditionnements).');
  end if;
  v_word := case new.kind when 'bidon' then 'Bidon' when 'fut' then 'Fût' when 'seau' then 'Seau' when 'bouteille' then 'Bouteille' when 'cartouche' then 'Cartouche'
    when 'carton' then 'Carton' when 'sac' then 'Sac' when 'ibc' then 'IBC' when 'piece' then 'Pièce' when 'vrac' then 'Vrac' end;
  if v_word is null then perform public.geg_refus('Type de conditionnement inconnu : choisissez dans la liste.'); end if;
  if new.kind = 'piece' then new.capacity := null; new.measure := 'pcs'; end if;
  if new.kind = 'vrac' then new.capacity := null; end if;
  if new.measure is null or new.measure not in ('mL', 'L', 'g', 'kg', 't', 'pcs') then perform public.geg_refus('Choisissez l''unité de mesure : mL, L, g, kg, t ou pcs.'); end if;
  if new.kind = 'vrac' and new.measure = 'pcs' then perform public.geg_refus('Le vrac se mesure en volume ou en poids, pas en pièces.'); end if;
  if new.kind not in ('piece', 'vrac') then
    if new.capacity is null or new.capacity = 'NaN'::numeric or new.capacity <= 0 or new.capacity > 1000000 then perform public.geg_refus('La contenance doit être un nombre positif.'); end if;
    if new.measure = 'pcs' and new.capacity <> trunc(new.capacity) then perform public.geg_refus('Un nombre de pièces est un nombre entier.'); end if;
    new.capacity := trim_scale(new.capacity);
  end if;
  v_family := case when new.measure in ('mL', 'L') then 'volume' when new.measure = 'pcs' then 'pcs' else 'poids' end;
  v_factor := case new.measure when 'L' then 1000 when 'kg' then 1000 when 't' then 1000000 else 1 end;
  new.name := v_word || case new.kind when 'piece' then '' when 'vrac' then ' ' || new.measure else ' ' || replace(new.capacity::text, '.', ',') || ' ' || new.measure end;
  new.type := case v_family when 'volume' then 'volume' when 'poids' then 'weight' else 'unit' end;
  -- le vrac au litre et le vrac au kilo sont deux façons de compter : l'unité fait partie de la clé
  new.base_key := new.kind || ':' || case new.kind when 'piece' then '' when 'vrac' then new.measure else v_family || ':' || trim_scale(new.capacity * v_factor)::text end;
  execute format('select name, is_active from %I.units where base_key = $1', tg_table_schema) into v_other using new.base_key;
  if v_other.name is not null then
    perform public.geg_refus(format('Doublon refusé : le conditionnement « %s » existe déjà%s.', v_other.name, case when v_other.is_active then '' else ' (désactivé : réactivez-le)' end), jsonb_build_object('code', 'doublon'));
  end if;
  return new;
end $$;

create or replace function public.catalogue_regles_categorie() returns trigger language plpgsql as $$
declare v_other record;
begin
  if tg_op = 'DELETE' then
    perform public.geg_refus('Une catégorie ne se supprime pas : désactivez-la, ses produits sont conservés.');
  end if;
  if tg_op = 'UPDATE' then
    if new.name is not distinct from old.name then return new; end if;
    if old.merged_into is not null then perform public.geg_refus('Cette catégorie a été fusionnée : elle ne se modifie plus.'); end if;
  end if;
  new.name := regexp_replace(btrim(coalesce(new.name, '')), '\s+', ' ', 'g');
  new.cle := public.geg_cle_libelle(new.name);
  if new.cle = '' then perform public.geg_refus('Indiquez le nom de la catégorie.'); end if;
  if length(new.name) > 60 then perform public.geg_refus('Nom de catégorie trop long (60 caractères au plus).'); end if;
  new.color := coalesce(new.color, 'gray');
  execute format('select name, is_active from %I.product_categories where cle = $1 and merged_into is null and id <> $2', tg_table_schema) into v_other using new.cle, new.id;
  if v_other.name is not null then
    perform public.geg_refus(format('Doublon refusé : la catégorie « %s » existe déjà%s.', v_other.name, case when v_other.is_active then '' else ' (désactivée : réactivez-la)' end), jsonb_build_object('code', 'doublon'));
  end if;
  return new;
end $$;

-- Fiche produit : catégorie harmonisée, conditionnement du référentiel. Une ancienne fiche dont ces champs ne changent pas n'est jamais bloquée.
create or replace function public.catalogue_fiche_referentiels() returns trigger language plpgsql as $$
declare c record; u_name text; u_kind text; u_active boolean; v_goods text[] := array['storable', 'consumable'];
begin
  if new.category_id is not null and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) then
    execute format('select name, merged_into, is_active from %I.product_categories where id = $1', tg_table_schema) into c using new.category_id;
    if c.merged_into is not null then new.category_id := c.merged_into;
    elsif c.is_active is false then perform public.geg_refus(format('La catégorie « %s » est désactivée.', c.name)); end if;
  end if;
  if not coalesce(new.product_type, 'storable') = any (v_goods) then
    new.packaging := null; new.packaging_other := null; new.packaging_status := null;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if (new.unit_id, new.packaging, new.packaging_other) is not distinct from (old.unit_id, old.packaging, old.packaging_other)
       and coalesce(old.product_type, 'storable') = any (v_goods) then return new; end if;
  end if;
  if new.unit_id is not null then
    execute format('select name, kind, is_active from %I.units where id = $1', tg_table_schema) into u_name, u_kind, u_active using new.unit_id;
  end if;
  if u_kind is null then
    perform public.geg_refus('Conditionnement obligatoire pour une marchandise : choisissez-le dans la liste. S''il manque, un Admin le crée dans les paramètres.', jsonb_build_object('code', 'conditionnement'));
  end if;
  if not u_active and (tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id) then
    perform public.geg_refus(format('Le conditionnement « %s » est désactivé.', u_name));
  end if;
  -- le libellé recopié sur la fiche est toujours celui du référentiel : écrans, commandes et bons affichent la même chose
  new.packaging := u_name; new.packaging_other := null; new.packaging_status := 'valide';
  return new;
end $$;

do $do$
declare s text; p record; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- conditionnements
    execute format('alter table %I.units add column if not exists kind text, add column if not exists capacity numeric, add column if not exists measure text,
                    add column if not exists base_key text, add column if not exists is_active boolean not null default true', s);
    execute format('create unique index if not exists units_conditionnement_unique on %I.units (base_key) where base_key is not null', s);
    execute format('drop trigger if exists catalogue_regles_conditionnement on %I.units', s);
    execute format('create trigger catalogue_regles_conditionnement before insert or update or delete on %I.units for each row execute function public.catalogue_regles_conditionnement()', s);
    -- liste de départ : une seule entrée par contenance déjà utilisée (doublons « 10 L / 10L », « 20 L » × 2, « 205 L » × 2 éliminés)
    for p in select * from (values ('bidon', 1, 'L'), ('bidon', 4, 'L'), ('bidon', 5, 'L'), ('bidon', 10, 'L'), ('bidon', 20, 'L'), ('fut', 170, 'L'), ('fut', 200, 'L'), ('fut', 205, 'L'), ('fut', 208, 'L'),
      ('fut', 180, 'kg'), ('seau', 18, 'kg'), ('bouteille', 500, 'mL'), ('ibc', 1000, 'L'), ('piece', null::int, 'pcs')) v(kind, capacity, measure) loop
      execute format('insert into %I.units (name, type, kind, capacity, measure) values ('''', ''unit'', $1, $2, $3)', s) using p.kind, p.capacity::numeric, p.measure;
    end loop;

    -- catégories
    execute format('alter table %I.product_categories add column if not exists cle text, add column if not exists is_active boolean not null default true', s);
    execute format('update %I.product_categories set cle = public.geg_cle_libelle(name) where cle is null', s);
    execute format('select count(*) from (select 1 from %I.product_categories where merged_into is null group by cle having count(*) > 1) x', s) into n;
    if n > 0 then raise exception '% : % catégorie(s) encore en double, à fusionner avant cette migration', s, n; end if;
    execute format('create unique index if not exists product_categories_unique on %I.product_categories (cle) where merged_into is null', s);
    execute format('drop trigger if exists catalogue_regles_categorie on %I.product_categories', s);
    execute format('create trigger catalogue_regles_categorie before insert or update or delete on %I.product_categories for each row execute function public.catalogue_regles_categorie()', s);

    -- fiches
    execute format('alter table %I.products drop constraint if exists products_packaging_check', s);
    execute format('drop trigger if exists catalogue_fiche_referentiels on %I.products', s);
    execute format('create trigger catalogue_fiche_referentiels before insert or update of category_id, unit_id, packaging, packaging_other, product_type on %I.products for each row execute function public.catalogue_fiche_referentiels()', s);

    -- écriture directe : même prérogative que l'écran
    for p in select t from unnest(array['units', 'product_categories']) t loop
      execute format('drop policy if exists perm_insert on %I.%I', s, p.t);
      execute format('drop policy if exists perm_update on %I.%I', s, p.t);
      execute format('create policy perm_insert on %1$I.%2$I as restrictive for insert to authenticated with check ((select public.has_any_permission(array[''catalogue.referentiels''], %1$L)))', s, p.t);
      execute format('create policy perm_update on %1$I.%2$I as restrictive for update to authenticated using ((select public.has_any_permission(array[''catalogue.referentiels''], %1$L))) with check ((select public.has_any_permission(array[''catalogue.referentiels''], %1$L)))', s, p.t);
    end loop;
  end loop;
end $do$;

insert into public.permission_catalog (key, module, label, sort, sensitive, customizable, grantable_to_sales_rep) values
  ('catalogue.referentiels', 'Stock', 'Catalogue : gérer les catégories et les conditionnements', 539, false, false, false)
on conflict (key) do update set module = excluded.module, label = excluded.label, sort = excluded.sort, customizable = excluded.customizable, grantable_to_sales_rep = excluded.grantable_to_sales_rep;
insert into public.role_permissions (role, permission_key) values ('admin', 'catalogue.referentiels'), ('super_admin', 'catalogue.referentiels') on conflict do nothing;
