-- Retour arrière de la structure du catalogue (20270103120000). Les fiches, leurs marques, leurs codes et leurs conditionnements restent.
-- Refusé si une fusion a été faite : les documents émis dépendent alors du lien entre l'ancienne fiche et la fiche conservée.
-- Les sous-catégories sont désactivées (jamais supprimées) ; les listes contrôlées et le grade des fiches ne sont plus lus.
do $do$
declare s text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('select count(*) from %I.product_merges', s) into n;
    if n > 0 then raise exception '% : % fusion(s) de fiches enregistrée(s), retour arrière impossible', s, n; end if;
    execute format('update %I.units set is_active = false where unit_count is not null and is_active', s);
  end loop;
end $do$;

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
declare s text; t text; p record; v_old text; v_new text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach t in array array['stock_moves', 'sales_order_lines', 'invoice_lines', 'purchase_order_lines', 'stock_transfer_lines', 'inventory_counts', 'internal_consumption_lines', 'stock_scrap_lines', 'stock_exceptional_move_lines'] loop
      execute format('drop trigger if exists a_fiche_fusionnee on %I.%I', s, t);
    end loop;
    v_old := pg_get_viewdef(to_regclass(s || '.stock_engagements'));
    v_new := replace(replace(v_old, format('%I.fiche_active(sol.product_id) AS product_id', s), 'sol.product_id'), format('%I.fiche_active(x.product_id) AS product_id', s), 'x.product_id');
    execute format('create or replace view %I.stock_engagements with (security_invoker = true) as %s', s, v_new);
    for p in select * from (values
      ('stock_verrouiller', 'begin p_product := fiche_active(p_product);', 'begin'), ('stock_fixer', 'begin p_product := fiche_active(p_product);', 'begin'),
      ('disponibilite_verrouiller', 'select distinct fiche_active(x) x from unnest', 'select distinct x from unnest'),
      ('livraison_confirmer', 'product_id = fiche_active(v_l.product_id)', 'product_id = v_l.product_id'),
      ('controle_disponibilite', 'fiche_active(x.product_id) as product_id', 'x.product_id'), ('controle_disponibilite', 'fiche_active(sol.product_id)', 'sol.product_id'),
      ('controle_achat_vente', 'fiche_active(x.product_id) as product_id', 'x.product_id'), ('controle_achat_vente', 'fiche_active(x.product_id)', 'x.product_id'),
      ('cump_appliquer', ' if m.doc_type = ''fusion'' then return; end if;', ''), ('numero_suivant', '''MEX'', ''FUS'')', '''MEX'')')) v(fn, a, b) loop
      select pg_get_functiondef(o.oid) into v_old from pg_proc o join pg_namespace n on n.oid = o.pronamespace where n.nspname = s and o.proname = p.fn;
      execute replace(v_old, p.a, p.b);
    end loop;
    execute format('drop function if exists %1$I.fiches_fusionner(uuid, uuid, uuid, text, boolean, text, boolean), %1$I.fiche_conditionnement(uuid), %1$I.fiche_active(uuid)', s);
    execute format('drop trigger if exists catalogue_fiche_referentiels on %I.products', s);
    execute format('create trigger catalogue_fiche_referentiels before insert or update of category_id, unit_id, packaging, packaging_other, product_type on %I.products for each row execute function public.catalogue_fiche_referentiels()', s);
    execute format('alter table %I.products drop column if exists subcategory_id, drop column if exists grade, drop column if exists merged_into, drop column if exists merged_at', s);
    execute format('drop table if exists %I.product_merges', s);
    execute format('alter table %I.stock_moves drop column if exists source_product_id', s);
    execute format('alter table %I.stock_cost_history drop constraint if exists stock_cost_history_event_check', s);
    execute format($f$ alter table %I.stock_cost_history add constraint stock_cost_history_event_check check (event in ('entree', 'sortie', 'correction', 'initialisation')) $f$, s);
    -- sous-catégories : désactivées et renommées « Catégorie : sous-catégorie », pour rester uniques dans une liste à un seul niveau
    execute format('alter table %I.product_categories disable trigger catalogue_regles_categorie', s);
    execute format($f$ update %1$I.product_categories c set is_active = false, name = p.name || ' : ' || c.name, cle = public.geg_cle_libelle(p.name || ' : ' || c.name) from %1$I.product_categories p where p.id = c.parent_id $f$, s);
    execute format('alter table %I.product_categories enable trigger catalogue_regles_categorie', s);
    execute format('drop index if exists %I.product_categories_unique', s);
    execute format('alter table %I.product_categories drop column if exists parent_id, drop column if exists product_types, drop column if exists grade_list, drop column if exists grade_required, drop column if exists sub_required', s);
    execute format('create unique index product_categories_unique on %I.product_categories (cle) where merged_into is null', s);
    execute format('alter table %I.units drop column if exists unit_count, drop column if exists inner_kind', s);
    execute format('drop table if exists %I.catalog_values', s);
    execute format('delete from %I.document_counters where doc_type in (''PRD'', ''FUS'')', s);
  end loop;
  select pg_get_functiondef('public.stock_regles_lignes_devis'::regproc) into v_old;
  v_new := replace(v_old, 'execute format(''select %I.fiche_active($1)'', tg_table_schema) into v_keep using new.product_id;' || E'\n  ', '');
  execute replace(replace(v_new, '= v_keep;', '= new.product_id;'), 'v_goods boolean; v_keep uuid;', 'v_goods boolean;');
end $do$;
drop function if exists public.catalogue_regles_valeur(), public.catalogue_marque_renommee(), public.catalogue_ligne_fusionnee(), public.catalogue_fusion_figee(), public.geg_grade_nom(text, text), public.geg_grade_prefixe(text), public.geg_mesure_famille(text);
delete from public.role_permissions where permission_key = 'catalogue.fusion';
delete from public.permission_catalog where key = 'catalogue.fusion';
update public.permission_catalog set label = 'Catalogue : gérer les catégories et les conditionnements' where key = 'catalogue.referentiels';
notify pgrst, 'reload schema';
