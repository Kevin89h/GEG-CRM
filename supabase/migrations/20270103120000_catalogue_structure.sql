-- Structure du catalogue (demande GEG du 30/12/2026, parcours 1, lot 3).
--  1. Listes contrôlées dans une seule table par société (catalog_values) : marques, grades SAE moteur, SAE transmission, ISO VG et NLGI, contenants,
--     unités de mesure, contenances. Doublons refusés (majuscules, espaces, accents, écritures équivalentes). Rien ne se supprime.
--  2. Catégories sur deux niveaux ; chaque catégorie dit quels types d'article elle reçoit et quelle liste de grades s'applique.
--  3. Fiche produit : code PRD attribué par la base et non modifiable, catégorie obligatoire, marque et grade pris dans les listes.
--     Une ancienne fiche dont ces champs ne changent pas n'est JAMAIS bloquée ni modifiée.
--  4. Conditionnements multiples : contenant, nombre d'unités, contenance individuelle et son unité. Aucune conversion.
--  5. Fusion de deux fiches en double de la MÊME société : stock, valeur et réservations rejoignent la fiche conservée. Les documents
--     émis ne sont pas réécrits : ils citent toujours l'ancienne fiche, et le moteur de stock la résout vers la fiche conservée.
-- Listes de départ : fichier GEG_REFERENTIELS_CATALOGUE_A_VALIDER.xlsx du 30/12/2026, PROVISOIRES (à compléter et valider par les équipes GEG).
-- Un Admin les met à jour dans Paramètres, Listes du catalogue, sans nouveau développement. Aucune fiche existante n'est modifiée par ce fichier.
-- Retour arrière : supabase/rollback/20270103120000_catalogue_structure_rollback.sql

-- =============================================================================================== 1. listes contrôlées
create or replace function public.geg_mesure_famille(p text) returns text language sql immutable as $$
  select case when p in ('volume', 'poids', 'pcs') then p end $$;

-- Écriture unique d'un grade : « SAE 15w40 », « 15 W 40 » et « 15W-40 » sont la même valeur
create or replace function public.geg_grade_nom(p_list text, p_text text) returns text language plpgsql immutable as $$
declare t text := regexp_replace(upper(translate(btrim(coalesce(p_text, '')), chr(8211) || chr(8212) || '/', '---')), '\s+', '', 'g'); m text[];
begin
  if p_list in ('sae', 'sae_trans') then
    t := regexp_replace(t, '^SAE-?', '');
    m := regexp_match(t, '^(\d{1,3})W-?(\d{1,3})$'); if m is not null then return m[1]::int || 'W-' || m[2]::int; end if;
    m := regexp_match(t, '^(\d{1,3})(W?)$'); if m is not null and m[1]::int > 0 then return m[1]::int || m[2]; end if;
  elsif p_list = 'iso_vg' then
    m := regexp_match(t, '^(?:ISO)?-?(?:VG)?-?(\d{1,4})$'); if m is not null and m[1]::int > 0 then return m[1]::int::text; end if;
  elsif p_list = 'nlgi' then
    m := regexp_match(t, '^(?:NLGI)?-?(000|00|[0-6])$'); if m is not null then return m[1]; end if;
  end if;
  return null;
end $$;

create or replace function public.geg_grade_prefixe(p_list text) returns text language sql immutable as $$
  select case when p_list in ('sae', 'sae_trans') then 'SAE ' when p_list = 'iso_vg' then 'ISO VG ' when p_list = 'nlgi' then 'NLGI ' end $$;

create or replace function public.catalogue_regles_valeur() returns trigger language plpgsql as $$
declare v_other record; v_mes record; v_list text;
begin
  if tg_op = 'DELETE' then perform public.geg_refus('Une valeur de liste ne se supprime pas : désactivez-la, les fiches qui l''utilisent sont conservées.'); end if;
  if tg_op = 'UPDATE' then
    if new.list <> old.list or (new.capacity, new.measure, new.family, new.factor) is distinct from (old.capacity, old.measure, old.family, old.factor)
       or (new.list <> 'marque' and new.name <> old.name) then
      perform public.geg_refus('Cette valeur ne se modifie pas : désactivez-la et créez la bonne.');
    end if;
    if new.name = old.name then new.cle := old.cle; return new; end if;
  end if;
  new.name := regexp_replace(btrim(coalesce(new.name, '')), '\s+', ' ', 'g');
  v_list := case new.list when 'marque' then 'la marque' when 'contenant' then 'le contenant' when 'mesure' then 'l''unité' when 'contenance' then 'la contenance' else 'le grade' end;
  if new.list in ('sae', 'sae_trans', 'iso_vg', 'nlgi') then
    if public.geg_grade_nom(new.list, new.name) is null then
      perform public.geg_refus(case when new.list in ('sae', 'sae_trans') then 'Grade SAE non reconnu : écrivez par exemple 15W-40, 10W ou 50.'
        when new.list = 'iso_vg' then 'Grade ISO VG non reconnu : indiquez le nombre, par exemple 46.' else 'Grade NLGI non reconnu : 000, 00, 0, 1, 2, 3, 4, 5 ou 6.' end);
    end if;
    new.name := public.geg_grade_nom(new.list, new.name); new.cle := new.name;
  elsif new.list = 'contenance' then
    execute format('select name, family, factor, is_active from %I.catalog_values where list = ''mesure'' and name = $1', tg_table_schema) into v_mes using new.measure;
    if v_mes.name is null or not v_mes.is_active then perform public.geg_refus('Choisissez l''unité de mesure dans la liste.'); end if;
    if v_mes.family = 'pcs' then perform public.geg_refus('Une contenance se mesure en volume ou en poids. Le nombre d''unités se saisit sur le conditionnement.'); end if;
    if new.capacity is null or new.capacity = 'NaN'::numeric or new.capacity <= 0 or new.capacity > 1000000 then perform public.geg_refus('La contenance doit être un nombre positif.'); end if;
    new.capacity := trim_scale(new.capacity);
    new.name := replace(new.capacity::text, '.', ',') || ' ' || v_mes.name;
    new.cle := v_mes.family || ':' || trim_scale(new.capacity * v_mes.factor)::text;
  elsif new.list = 'mesure' then
    if new.family is null or public.geg_mesure_famille(new.family) is null or coalesce(new.factor, 0) <= 0 then
      perform public.geg_refus('Indiquez si l''unité mesure un volume, un poids ou des pièces, et sa valeur en mL ou en g.');
    end if;
    if new.name !~ '^[[:alpha:]]{1,6}$' then perform public.geg_refus('Écrivez l''abréviation de l''unité (1 à 6 lettres), par exemple cL.'); end if;
    new.cle := lower(new.name); new.label := coalesce(nullif(btrim(new.label), ''), new.name);
    execute format('select name, is_active from %I.catalog_values where list = ''mesure'' and family = $1 and factor = $2 and id <> $3', tg_table_schema) into v_other using new.family, new.factor, new.id;
    if v_other.name is not null then perform public.geg_refus(format('Doublon refusé : « %s » mesure déjà la même chose.', v_other.name), jsonb_build_object('code', 'doublon')); end if;
  else
    new.cle := public.geg_cle_libelle(new.name);
    if new.cle = '' then perform public.geg_refus('Indiquez le nom.'); end if;
    if length(new.name) > 40 then perform public.geg_refus('Nom trop long (40 caractères au plus).'); end if;
  end if;
  execute format('select name, is_active from %I.catalog_values where list = $1 and cle = $2 and id <> $3', tg_table_schema) into v_other using new.list, new.cle, new.id;
  if v_other.name is not null then
    perform public.geg_refus(format('Doublon refusé : %s « %s » existe déjà%s.', v_list, v_other.name, case when v_other.is_active then '' else ' (valeur désactivée : réactivez-la)' end), jsonb_build_object('code', 'doublon'));
  end if;
  return new;
end $$;

-- L'orthographe d'une marque corrigée dans la liste est corrigée sur les fiches qui portent cette marque
create or replace function public.catalogue_marque_renommee() returns trigger language plpgsql as $$
begin
  if new.list = 'marque' and new.name <> old.name then
    execute format('update %I.products set brand = $1 where public.geg_cle_libelle(brand) = $2 and brand <> $1 and merged_into is null', tg_table_schema) using new.name, old.cle;
  end if;
  return null;
end $$;

-- =============================================================================================== 2. conditionnements
create or replace function public.catalogue_regles_conditionnement() returns trigger language plpgsql as $$
declare v_other record; v_word text; v_mes record; v_cap record; v_qty text;
begin
  if tg_op = 'DELETE' then
    perform public.geg_refus('Un conditionnement ne se supprime pas : désactivez-le, son historique est conservé.');
  end if;
  if tg_op = 'UPDATE' then
    if (new.name, new.kind, new.capacity, new.measure, new.unit_count) is distinct from (old.name, old.kind, old.capacity, old.measure, old.unit_count) then
      perform public.geg_refus('Un conditionnement existant ne se modifie pas : désactivez-le et créez le bon.');
    end if;
    return new;
  end if;
  if new.kind is null then
    perform public.geg_refus('Un conditionnement se crée avec un type, une contenance et une unité de mesure (Paramètres, Listes du catalogue).');
  end if;
  execute format('select name from %I.catalog_values where list = ''contenant'' and cle = $1 and is_active', tg_table_schema) into v_word using new.kind;
  if v_word is null then perform public.geg_refus('Type de conditionnement inconnu : choisissez dans la liste.'); end if;
  if new.kind = 'piece' then new.capacity := null; new.unit_count := null; new.measure := 'pcs'; end if;
  if new.kind = 'vrac' then new.capacity := null; new.unit_count := null; end if;
  execute format('select name, family, factor from %I.catalog_values where list = ''mesure'' and name = $1 and is_active', tg_table_schema) into v_mes using new.measure;
  if v_mes.name is null then perform public.geg_refus('Choisissez l''unité de mesure dans la liste.'); end if;
  if new.kind = 'vrac' and v_mes.family = 'pcs' then perform public.geg_refus('Le vrac se mesure en volume ou en poids, pas en pièces.'); end if;
  if new.kind not in ('piece', 'vrac') then
    -- « Carton de 24 unités » : le nombre se lit dans le nombre d'unités, sans contenance
    if v_mes.family = 'pcs' then
      if new.capacity is not null and new.capacity <> trunc(new.capacity) then perform public.geg_refus('Un nombre de pièces est un nombre entier.'); end if;
      new.unit_count := coalesce(new.unit_count, 1) * coalesce(new.capacity, 1)::int; new.capacity := null;
    end if;
    if new.unit_count is not null and (new.unit_count < 1 or new.unit_count > 10000) then perform public.geg_refus('Le nombre d''unités doit être compris entre 1 et 10 000.'); end if;
    if new.unit_count = 1 then new.unit_count := null; end if;
    if v_mes.family = 'pcs' then
      if new.unit_count is null then perform public.geg_refus('Indiquez le nombre d''unités dans le contenant (2 ou plus).'); end if;
      v_qty := ' ' || new.unit_count || ' unités';
    else
      if new.capacity is null or new.capacity = 'NaN'::numeric or new.capacity <= 0 or new.capacity > 1000000 then perform public.geg_refus('La contenance doit être un nombre positif.'); end if;
      new.capacity := trim_scale(new.capacity);
      execute format('select name from %I.catalog_values where list = ''contenance'' and cle = $1 and is_active', tg_table_schema) into v_cap using v_mes.family || ':' || trim_scale(new.capacity * v_mes.factor)::text;
      if v_cap.name is null then
        perform public.geg_refus(format('La contenance « %s %s » n''est pas dans la liste des contenances : ajoutez-la d''abord.', replace(new.capacity::text, '.', ','), new.measure), jsonb_build_object('code', 'contenance'));
      end if;
      v_qty := ' ' || coalesce(new.unit_count || ' x ', '') || replace(new.capacity::text, '.', ',') || ' ' || new.measure;
    end if;
  end if;
  new.name := v_word || case new.kind when 'piece' then '' when 'vrac' then ' ' || new.measure else v_qty end;
  new.type := case v_mes.family when 'volume' then 'volume' when 'poids' then 'weight' else 'unit' end;
  -- le vrac au litre et le vrac au kilo sont deux façons de compter : l'unité fait partie de la clé
  new.base_key := new.kind || ':' || case when new.unit_count is not null then new.unit_count || 'x:' else '' end
    || case when new.kind = 'piece' then '' when new.kind = 'vrac' then new.measure when v_mes.family = 'pcs' then 'pcs' else v_mes.family || ':' || trim_scale(new.capacity * v_mes.factor)::text end;
  execute format('select name, is_active from %I.units where base_key = $1', tg_table_schema) into v_other using new.base_key;
  if v_other.name is not null then
    perform public.geg_refus(format('Doublon refusé : le conditionnement « %s » existe déjà%s.', v_other.name, case when v_other.is_active then '' else ' (désactivé : réactivez-le)' end), jsonb_build_object('code', 'doublon'));
  end if;
  return new;
end $$;

-- =============================================================================================== 3. catégories
create or replace function public.catalogue_regles_categorie() returns trigger language plpgsql as $$
declare v_other record; v_parent record; n int;
begin
  if tg_op = 'DELETE' then
    perform public.geg_refus('Une catégorie ne se supprime pas : désactivez-la, ses produits sont conservés.');
  end if;
  if tg_op = 'UPDATE' then
    if new.parent_id is distinct from old.parent_id then perform public.geg_refus('Une sous-catégorie ne change pas de catégorie : désactivez-la et créez la bonne.'); end if;
    if old.merged_into is not null and new.name is distinct from old.name then perform public.geg_refus('Cette catégorie a été fusionnée : elle ne se modifie plus.'); end if;
  end if;
  if new.grade_list is not null and new.grade_list not in ('sae', 'sae_trans', 'iso_vg', 'nlgi') then perform public.geg_refus('Liste de grades inconnue.'); end if;
  if new.grade_list is null then new.grade_required := false; end if;
  if new.parent_id is not null then
    execute format('select id, name, parent_id, merged_into, is_active from %I.product_categories where id = $1', tg_table_schema) into v_parent using new.parent_id;
    if v_parent.id is null or v_parent.parent_id is not null or v_parent.merged_into is not null then perform public.geg_refus('Choisissez une catégorie principale.'); end if;
    if tg_op = 'INSERT' and not v_parent.is_active then perform public.geg_refus(format('La catégorie « %s » est désactivée.', v_parent.name)); end if;
    new.product_types := null; new.sub_required := false;   -- la sous-catégorie suit les types d'article de sa catégorie
  else
    if new.product_types is null then new.product_types := array['storable', 'consumable']; end if;
    if cardinality(new.product_types) = 0 or not new.product_types <@ array['storable', 'consumable', 'service', 'discount'] then perform public.geg_refus('Choisissez au moins un type d''article pour cette catégorie.'); end if;
    if new.sub_required and (tg_op = 'INSERT' or not old.sub_required) then
      execute format('select count(*) from %I.product_categories where parent_id = $1 and is_active', tg_table_schema) into n using new.id;
      if n = 0 then perform public.geg_refus('Créez d''abord une sous-catégorie avant de la rendre obligatoire.'); end if;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if new.name is not distinct from old.name then return new; end if;
  end if;
  new.name := regexp_replace(btrim(coalesce(new.name, '')), '\s+', ' ', 'g');
  new.cle := public.geg_cle_libelle(new.name);
  if new.cle = '' then perform public.geg_refus('Indiquez le nom de la catégorie.'); end if;
  if length(new.name) > 60 then perform public.geg_refus('Nom de catégorie trop long (60 caractères au plus).'); end if;
  new.color := coalesce(new.color, 'gray');
  execute format('select name, is_active from %I.product_categories where cle = $1 and merged_into is null and id <> $2 and parent_id is not distinct from $3', tg_table_schema) into v_other using new.cle, new.id, new.parent_id;
  if v_other.name is not null then
    perform public.geg_refus(format('Doublon refusé : la %s « %s » existe déjà%s.', case when new.parent_id is null then 'catégorie' else 'sous-catégorie' end, v_other.name, case when v_other.is_active then '' else ' (désactivée : réactivez-la)' end), jsonb_build_object('code', 'doublon'));
  end if;
  return new;
end $$;

-- =============================================================================================== 4. fiche produit
create or replace function public.catalogue_fiche_referentiels() returns trigger language plpgsql as $$
declare c record; sc record; b record; u_name text; u_kind text; u_active boolean; v_goods text[] := array['storable', 'consumable']; v_n bigint; v_list text; v_req boolean; v_type text := coalesce(new.product_type, 'storable'); v_name text;
begin
  -- une fiche fusionnée est une archive : seule la fusion la modifie
  if tg_op = 'UPDATE' and coalesce(current_setting('geg.fusion', true), '') <> 'on' then
    if old.merged_into is not null then
      execute format('select coalesce(product_code || '' '', '''') || name from %I.products where id = $1', tg_table_schema) into v_name using old.merged_into;
      perform public.geg_refus(format('Cette fiche a été fusionnée dans « %s » : elle est conservée pour l''historique et ne se modifie plus.', v_name), jsonb_build_object('code', 'fiche_fusionnee', 'fiche', old.merged_into));
    end if;
    if new.merged_into is not null then perform public.geg_refus('Une fiche se fusionne avec l''outil de fusion du catalogue.'); end if;
  elsif tg_op = 'INSERT' and new.merged_into is not null then perform public.geg_refus('Une fiche se fusionne avec l''outil de fusion du catalogue.');
  end if;

  -- code interne : attribué par la base, jamais modifié, jamais réutilisé
  if tg_op = 'INSERT' then
    if new.product_code is null or current_user = 'authenticated' then
      perform pg_advisory_xact_lock(hashtextextended(tg_table_schema || ':numero:PRD', 0));
      execute format($q$ insert into %1$I.document_counters (doc_type, period, last_value)
        select 'PRD', 'catalogue', coalesce(max(substring(product_code from '^PRD-(\d+)$')::int), 0) + 1 from %1$I.products
        on conflict (doc_type, period) do update set last_value = greatest(document_counters.last_value + 1, excluded.last_value), updated_at = now() returning last_value $q$, tg_table_schema) into v_n;
      new.product_code := 'PRD-' || lpad(v_n::text, 5, '0');
    end if;
  elsif old.product_code is not null and new.product_code is distinct from old.product_code then
    perform public.geg_refus('Le code interne de la fiche est attribué par le CRM : il ne se modifie pas.');
  end if;

  -- marque : écriture de la liste
  if nullif(btrim(coalesce(new.brand, '')), '') is null then new.brand := null;
  elsif tg_op = 'INSERT' or new.brand is distinct from old.brand then
    execute format('select name, is_active from %I.catalog_values where list = ''marque'' and cle = public.geg_cle_libelle($1)', tg_table_schema) into b using new.brand;
    if b.name is null then perform public.geg_refus(format('La marque « %s » n''est pas dans la liste des marques. Un Admin l''ajoute dans les paramètres.', btrim(new.brand)), jsonb_build_object('code', 'marque')); end if;
    if not b.is_active then perform public.geg_refus(format('La marque « %s » est désactivée.', b.name)); end if;
    new.brand := b.name;
  end if;

  -- classement : contrôlé dès qu'un de ses champs change
  if new.category_id is not null and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) then
    execute format('select merged_into from %I.product_categories where id = $1', tg_table_schema) into c using new.category_id;
    if c.merged_into is not null then new.category_id := c.merged_into; end if;
  end if;
  new.grade := nullif(btrim(coalesce(new.grade, '')), '');
  if tg_op = 'INSERT' or (new.category_id, new.subcategory_id, new.grade, v_type) is distinct from (old.category_id, old.subcategory_id, old.grade, coalesce(old.product_type, 'storable')) then
    if new.category_id is null then perform public.geg_refus('Catégorie obligatoire : choisissez-la dans la liste.', jsonb_build_object('code', 'categorie')); end if;
    execute format('select * from %I.product_categories where id = $1', tg_table_schema) into c using new.category_id;
    if c.id is null or c.parent_id is not null then perform public.geg_refus('Catégorie inconnue.'); end if;
    if not c.is_active and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) then perform public.geg_refus(format('La catégorie « %s » est désactivée.', c.name)); end if;
    if not v_type = any (c.product_types) then
      perform public.geg_refus(format('La catégorie « %s » ne convient pas à ce type d''article (%s).', c.name,
        case v_type when 'service' then 'Service' when 'discount' then 'Remise' when 'consumable' then 'Consommable' else 'Marchandise' end), jsonb_build_object('code', 'categorie'));
    end if;
    v_list := c.grade_list; v_req := c.grade_required;
    if new.subcategory_id is not null then
      execute format('select * from %I.product_categories where id = $1', tg_table_schema) into sc using new.subcategory_id;
      if sc.id is null or sc.parent_id is distinct from new.category_id then perform public.geg_refus('La sous-catégorie ne correspond pas à la catégorie choisie.'); end if;
      if not sc.is_active and (tg_op = 'INSERT' or new.subcategory_id is distinct from old.subcategory_id) then perform public.geg_refus(format('La sous-catégorie « %s » est désactivée.', sc.name)); end if;
      if sc.grade_list is not null then v_list := sc.grade_list; v_req := sc.grade_required; end if;
    elsif c.sub_required then perform public.geg_refus(format('Sous-catégorie obligatoire pour « %s ».', c.name), jsonb_build_object('code', 'sous_categorie')); end if;
    if new.grade is not null then
      if v_list is null then perform public.geg_refus('Aucun grade de viscosité pour cette famille de produits.'); end if;
      execute format('select name, is_active from %I.catalog_values where list = $1 and cle = public.geg_grade_nom($1, $2)', tg_table_schema) into b using v_list, new.grade;
      if b.name is null then perform public.geg_refus(format('Le grade « %s » n''est pas dans la liste %s.', new.grade, btrim(public.geg_grade_prefixe(v_list))), jsonb_build_object('code', 'grade')); end if;
      if not b.is_active and (tg_op = 'INSERT' or new.grade is distinct from old.grade) then perform public.geg_refus(format('Le grade « %s » est désactivé.', b.name)); end if;
      new.grade := public.geg_grade_prefixe(v_list) || b.name;
    elsif v_req then perform public.geg_refus(format('Grade %sobligatoire pour cette famille de produits.', public.geg_grade_prefixe(v_list)), jsonb_build_object('code', 'grade')); end if;
  end if;

  -- conditionnement (règles du 30/12/2026, inchangées)
  if not v_type = any (v_goods) then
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

-- =============================================================================================== 5. fusion : règles communes
-- Une NOUVELLE ligne qui cite une fiche fusionnée prend la fiche conservée. Exceptions : avoir (copie de la facture d'origine), et les
-- lignes de livraison et de retour, qui citent la même fiche que la ligne facturée, livrée ou reçue.
create or replace function public.catalogue_ligne_fusionnee() returns trigger language plpgsql as $$
declare v_keep uuid; v_num text;
begin
  if new.product_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.product_id is not distinct from old.product_id then return new; end if;
  execute format('select merged_into from %I.products where id = $1', tg_table_schema) into v_keep using new.product_id;
  if v_keep is null then return new; end if;
  if tg_table_name = 'invoice_lines' then
    execute format('select number from %I.invoices where id = $1', tg_table_schema) into v_num using (to_jsonb(new) ->> 'invoice_id')::uuid;
    if coalesce(v_num, '') like 'AVR-%' then return new; end if;
  end if;
  if tg_table_name = 'stock_moves' then
    if to_jsonb(new) ->> 'doc_type' = 'fusion' then return new; end if;
    new := jsonb_populate_record(new, jsonb_build_object('source_product_id', new.product_id));   -- trace de l'ancienne fiche
  end if;
  new.product_id := v_keep;
  if to_jsonb(new) ? 'unit_id' then new := jsonb_populate_record(new, '{"unit_id": null}'::jsonb); end if;   -- unité de la fiche conservée
  return new;
end $$;

create or replace function public.catalogue_fusion_figee() returns trigger language plpgsql as $$
begin perform public.geg_refus('Une fusion enregistrée ne se modifie pas et ne se supprime pas.'); return null; end $$;

do $do$
declare s text; t text; p record; f text; v_old text; v_new text; v_cat uuid; v_goods text[] := array['storable', 'consumable'];
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- ------------------------------------------------------------------ listes
    execute format($f$ create table if not exists %I.catalog_values (
      id uuid primary key default gen_random_uuid(), list text not null check (list in ('marque', 'sae', 'sae_trans', 'iso_vg', 'nlgi', 'contenant', 'mesure', 'contenance')),
      label text, name text not null, cle text not null, capacity numeric, measure text, family text, factor numeric, is_active boolean not null default true,
      created_at timestamptz not null default now(), created_by uuid, unique (list, cle)) $f$, s);
    execute format('alter table %I.catalog_values add column if not exists label text, drop constraint if exists catalog_values_list_check', s);
    execute format($f$ alter table %I.catalog_values add constraint catalog_values_list_check check (list in ('marque', 'sae', 'sae_trans', 'iso_vg', 'nlgi', 'contenant', 'mesure', 'contenance')) $f$, s);
    execute format('drop trigger if exists catalogue_regles_valeur on %I.catalog_values', s);
    execute format('create trigger catalogue_regles_valeur before insert or update or delete on %I.catalog_values for each row execute function public.catalogue_regles_valeur()', s);
    execute format('drop trigger if exists catalogue_marque_renommee on %I.catalog_values', s);
    execute format('create trigger catalogue_marque_renommee after update of name on %I.catalog_values for each row execute function public.catalogue_marque_renommee()', s);
    for p in select * from (values
      ('contenant', 'Bouteille', null::numeric, null, null, null::numeric, null), ('contenant', 'Bidon', null, null, null, null, null), ('contenant', 'Seau', null, null, null, null, null),
      ('contenant', 'Fût', null, null, null, null, null), ('contenant', 'IBC', null, null, null, null, null), ('contenant', 'Carton', null, null, null, null, null),
      ('contenant', 'Cartouche', null, null, null, null, null), ('contenant', 'Sac', null, null, null, null, null), ('contenant', 'Vrac', null, null, null, null, null),
      ('contenant', 'Pièce', null, null, null, null, null), ('mesure', 'L', null, null, 'volume', 1000, 'Litre'), ('mesure', 'mL', null, null, 'volume', 1, 'Millilitre'),
      ('mesure', 'kg', null, null, 'poids', 1000, 'Kilogramme'), ('mesure', 'g', null, null, 'poids', 1, 'Gramme'), ('mesure', 't', null, null, 'poids', 1000000, 'Tonne'),
      ('mesure', 'pcs', null, null, 'pcs', 1, 'Unité'), ('contenance', '', 500, 'mL', null, null, null), ('contenance', '', 1, 'L', null, null, null), ('contenance', '', 4, 'L', null, null, null),
      ('contenance', '', 5, 'L', null, null, null), ('contenance', '', 10, 'L', null, null, null), ('contenance', '', 20, 'L', null, null, null), ('contenance', '', 170, 'L', null, null, null),
      ('contenance', '', 200, 'L', null, null, null), ('contenance', '', 205, 'L', null, null, null), ('contenance', '', 208, 'L', null, null, null), ('contenance', '', 210, 'L', null, null, null),
      ('contenance', '', 1000, 'L', null, null, null), ('contenance', '', 400, 'g', null, null, null), ('contenance', '', 500, 'g', null, null, null), ('contenance', '', 18, 'kg', null, null, null),
      ('contenance', '', 25, 'kg', null, null, null), ('contenance', '', 170, 'kg', null, null, null), ('contenance', '', 180, 'kg', null, null, null), ('sae', '0W-20', null, null, null, null, null),
      ('sae', '0W-30', null, null, null, null, null), ('sae', '0W-40', null, null, null, null, null), ('sae', '5W-20', null, null, null, null, null), ('sae', '5W-30', null, null, null, null, null),
      ('sae', '5W-40', null, null, null, null, null), ('sae', '10W-30', null, null, null, null, null), ('sae', '10W-40', null, null, null, null, null), ('sae', '15W-40', null, null, null, null, null),
      ('sae', '20W-50', null, null, null, null, null), ('sae', '30', null, null, null, null, null), ('sae', '40', null, null, null, null, null), ('sae', '50', null, null, null, null, null),
      ('sae_trans', '75W-80', null, null, null, null, null), ('sae_trans', '75W-90', null, null, null, null, null), ('sae_trans', '80W-90', null, null, null, null, null),
      ('sae_trans', '85W-90', null, null, null, null, null), ('sae_trans', '85W-140', null, null, null, null, null), ('sae_trans', '90', null, null, null, null, null),
      ('sae_trans', '140', null, null, null, null, null), ('iso_vg', '22', null, null, null, null, null), ('iso_vg', '32', null, null, null, null, null),
      ('iso_vg', '46', null, null, null, null, null), ('iso_vg', '68', null, null, null, null, null), ('iso_vg', '100', null, null, null, null, null), ('iso_vg', '150', null, null, null, null, null),
      ('iso_vg', '220', null, null, null, null, null), ('iso_vg', '320', null, null, null, null, null), ('iso_vg', '460', null, null, null, null, null),
      ('iso_vg', '680', null, null, null, null, null), ('nlgi', '000', null, null, null, null, null), ('nlgi', '00', null, null, null, null, null), ('nlgi', '0', null, null, null, null, null),
      ('nlgi', '1', null, null, null, null, null), ('nlgi', '2', null, null, null, null, null), ('nlgi', '3', null, null, null, null, null), ('marque', 'Ardeca', null, null, null, null, null),
      ('marque', 'Bridgestone', null, null, null, null, null), ('marque', 'Castrol', null, null, null, null, null), ('marque', 'Continental', null, null, null, null, null),
      ('marque', 'Double Road', null, null, null, null, null), ('marque', 'ENI', null, null, null, null, null), ('marque', 'EUROTEC', null, null, null, null, null),
      ('marque', 'Frideric', null, null, null, null, null), ('marque', 'FUCHS', null, null, null, null, null), ('marque', 'GEG', null, null, null, null, null),
      ('marque', 'GPN', null, null, null, null, null), ('marque', 'JOYROAD', null, null, null, null, null), ('marque', 'Kapsen', null, null, null, null, null),
      ('marque', 'Longmarche', null, null, null, null, null), ('marque', 'LUXXAN', null, null, null, null, null), ('marque', 'Michelin', null, null, null, null, null),
      ('marque', 'PETRONAS', null, null, null, null, null), ('marque', 'SHELL', null, null, null, null, null), ('marque', 'TOTAL', null, null, null, null, null),
      ('marque', 'Triangle', null, null, null, null, null), ('marque', 'Yokohama', null, null, null, null, null)
    ) v(list, name, capacity, measure, family, factor, label) loop
      if p.list in ('contenant', 'mesure') then
        execute format('insert into %I.catalog_values (list, name, family, factor, label) select $1, $2, $3, $4, $5 where not exists (select 1 from %1$I.catalog_values where list = $1 and name = $2)', s) using p.list, p.name, p.family, p.factor, p.label;
      elsif p.list = 'contenance' then
        execute format('insert into %1$I.catalog_values (list, name, capacity, measure) select $1, $2, $3, $4 where not exists (select 1 from %1$I.catalog_values where list = $1 and capacity = $3 and measure = $4)', s) using p.list, p.name, p.capacity, p.measure;
      elsif p.list = 'marque' then
        execute format('insert into %1$I.catalog_values (list, name) select $1, $2 where not exists (select 1 from %1$I.catalog_values where list = $1 and cle = public.geg_cle_libelle($2))', s) using p.list, p.name;
      else
        execute format('insert into %1$I.catalog_values (list, name) select $1, $2 where not exists (select 1 from %1$I.catalog_values where list = $1 and name = $2)', s) using p.list, p.name;
      end if;
    end loop;
    -- contenances déjà utilisées par un conditionnement, au-delà de la liste de départ
    execute format($f$ insert into %1$I.catalog_values (list, name, capacity, measure)
      select distinct on (m.family, u.capacity * m.factor) 'contenance', '', u.capacity, u.measure from %1$I.units u join %1$I.catalog_values m on m.list = 'mesure' and m.name = u.measure
      where u.capacity is not null and m.family <> 'pcs' and not exists (select 1 from %1$I.catalog_values v where v.list = 'contenance' and v.cle = m.family || ':' || trim_scale(u.capacity * m.factor)::text) $f$, s);
    execute format('alter table %I.catalog_values enable row level security', s);
    execute format('revoke all on %I.catalog_values from anon, authenticated', s);
    execute format('grant select, insert, update, delete on %I.catalog_values to service_role', s);
    execute format('drop trigger if exists audit_row on %I.catalog_values', s);
    execute format('create trigger audit_row after insert or update or delete on %I.catalog_values for each row execute function public.audit_row()', s);

    -- ------------------------------------------------------------------ conditionnements et catégories
    execute format('alter table %I.units add column if not exists unit_count int', s);
    execute format('alter table %1$I.product_categories add column if not exists parent_id uuid references %1$I.product_categories(id), add column if not exists product_types text[],
                    add column if not exists grade_list text, add column if not exists grade_required boolean not null default false, add column if not exists sub_required boolean not null default false', s);
    execute format('drop index if exists %I.product_categories_unique', s);
    execute format($f$ create unique index product_categories_unique on %I.product_categories (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), cle) where merged_into is null $f$, s);
    execute format('update %I.product_categories set product_types = $1 where product_types is null and parent_id is null', s) using v_goods;
    for p in select * from (values ('Lubrifiants', v_goods, null), ('Graisses', v_goods, 'nlgi'), ('Pneus', v_goods, null), ('Batteries', v_goods, null), ('Autre', v_goods || array['discount'], null),
      ('Fluides techniques', v_goods, null), ('Pièces détachées', v_goods, null), ('Services', array['service'], null)) v(name, types, grade) loop
      execute format('insert into %1$I.product_categories (name, color, product_types) select $1, ''gray'', $2 where not exists (select 1 from %1$I.product_categories where cle = public.geg_cle_libelle($1) and merged_into is null and parent_id is null)', s) using p.name, p.types;
      if p.grade is not null then execute format('update %I.product_categories set grade_list = $2, grade_required = true where cle = public.geg_cle_libelle($1) and merged_into is null and parent_id is null and grade_list is null', s) using p.name, p.grade; end if;
    end loop;
    -- une remise n'a pas de famille dans le fichier GEG : elle se classe dans « Autre »
    execute format('update %I.product_categories set product_types = $1 where cle = public.geg_cle_libelle(''Autre'') and merged_into is null and parent_id is null and product_types = $2', s) using v_goods || array['discount'], v_goods;
    for p in select * from (values ('Lubrifiants', 'Huiles moteur', 'sae'), ('Lubrifiants', 'Huiles hydrauliques', 'iso_vg'), ('Lubrifiants', 'Huiles de transmission', 'sae_trans'), ('Lubrifiants', 'Huiles d''engrenages', 'iso_vg'),
      ('Lubrifiants', 'Huiles industrielles', 'iso_vg'), ('Graisses', 'Graisses multifonctions', null), ('Graisses', 'Graisses spécifiques', null),
      ('Fluides techniques', 'Liquides de refroidissement', null), ('Fluides techniques', 'AdBlue', null), ('Fluides techniques', 'Liquides de frein', null),
      ('Pneus', 'Tourisme', null), ('Pneus', 'Utilitaires', null), ('Pneus', 'Poids lourds', null), ('Pneus', 'Engins industriels et miniers', null), ('Pneus', 'Pneus agricoles', null),
      ('Batteries', 'Batteries de démarrage', null), ('Batteries', 'Batteries industrielles', null), ('Batteries', 'Batteries de traction', null),
      ('Pièces détachées', 'Filtres', null), ('Pièces détachées', 'Pièces mécaniques', null), ('Pièces détachées', 'Pièces électriques', null), ('Pièces détachées', 'Pièces hydrauliques', null),
      ('Services', 'Transport', null), ('Services', 'Prestations techniques', null)) v(cat, name, grade) loop
      execute format('select id from %I.product_categories where cle = public.geg_cle_libelle($1) and merged_into is null and parent_id is null and is_active', s) into v_cat using p.cat;
      continue when v_cat is null;
      execute format('insert into %1$I.product_categories (name, color, parent_id, grade_list) select $1, ''gray'', $2, $3 where not exists (select 1 from %1$I.product_categories where cle = public.geg_cle_libelle($1) and parent_id = $2)', s) using p.name, v_cat, p.grade;
    end loop;
    execute format('update %I.product_categories set sub_required = true where cle in (public.geg_cle_libelle(''Lubrifiants''), public.geg_cle_libelle(''Fluides techniques'')) and merged_into is null and parent_id is null and is_active', s);
    -- conditionnements du fichier GEG (les 14 premiers existent déjà)
    for p in select * from (values ('bouteille', null::int, 500::numeric, 'mL'), ('bidon', null, 1, 'L'), ('bidon', null, 4, 'L'), ('bidon', null, 5, 'L'), ('bidon', null, 10, 'L'), ('bidon', null, 20, 'L'), ('seau', null, 18, 'kg'),
      ('fut', null, 170, 'L'), ('fut', null, 200, 'L'), ('fut', null, 205, 'L'), ('fut', null, 208, 'L'), ('fut', null, 180, 'kg'), ('ibc', null, 1000, 'L'), ('piece', null, null, 'pcs'), ('carton', 12, 1, 'L'), ('fut', null, 170, 'kg'),
      ('fut', null, 210, 'L'), ('cartouche', null, 400, 'g'), ('cartouche', null, 500, 'g'), ('sac', null, 25, 'kg'), ('vrac', null, null, 'L'), ('vrac', null, null, 'kg')) v(kind, n, capacity, measure) loop
      execute format('insert into %1$I.units (name, type, kind, unit_count, capacity, measure) select '''', ''unit'', $1, $2, $3, $4 where not exists (select 1 from %1$I.units where kind = $1 and unit_count is not distinct from $2 and capacity is not distinct from $3 and measure = $4)', s) using p.kind, p.n, p.capacity, p.measure;
    end loop;

    -- ------------------------------------------------------------------ fiches
    -- pas de clé étrangère sur la sous-catégorie : une catégorie ne se supprime jamais, et une seconde relation rendrait ambiguës les lectures existantes
    execute format('alter table %1$I.products add column if not exists subcategory_id uuid, add column if not exists grade text, add column if not exists merged_into uuid references %1$I.products(id),
                    add column if not exists merged_at timestamptz', s);
    execute format('create index if not exists products_merged_into on %I.products (merged_into) where merged_into is not null', s);
    execute format('grant select (subcategory_id, grade, merged_into, merged_at) on %I.products to authenticated', s);
    execute format('drop trigger if exists catalogue_fiche_referentiels on %I.products', s);
    execute format('create trigger catalogue_fiche_referentiels before insert or update on %I.products for each row execute function public.catalogue_fiche_referentiels()', s);

    -- ------------------------------------------------------------------ fusion : traces
    execute format($f$ create table if not exists %1$I.product_merges (
      id uuid primary key default gen_random_uuid(), number text not null unique, keep_id uuid not null references %1$I.products(id), drop_id uuid not null references %1$I.products(id),
      reason text not null, details jsonb not null, created_by uuid not null, created_at timestamptz not null default now(), check (keep_id <> drop_id)) $f$, s);
    execute format('alter table %I.product_merges enable row level security', s);
    execute format('revoke all on %I.product_merges from anon, authenticated', s);
    execute format('grant select, insert on %I.product_merges to service_role', s);
    execute format('drop trigger if exists catalogue_fusion_figee on %I.product_merges', s);
    execute format('create trigger catalogue_fusion_figee before update or delete on %I.product_merges for each row execute function public.catalogue_fusion_figee()', s);
    execute format('alter table %1$I.stock_moves add column if not exists source_product_id uuid', s);
    execute format('grant select (source_product_id) on %I.stock_moves to authenticated', s);
    execute format('alter table %I.stock_cost_history drop constraint if exists stock_cost_history_event_check', s);
    execute format($f$ alter table %I.stock_cost_history add constraint stock_cost_history_event_check check (event in ('entree', 'sortie', 'correction', 'initialisation', 'fusion')) $f$, s);
    foreach t in array array['stock_moves', 'sales_order_lines', 'invoice_lines', 'purchase_order_lines', 'stock_transfer_lines', 'inventory_counts', 'internal_consumption_lines', 'stock_scrap_lines', 'stock_exceptional_move_lines'] loop
      execute format('drop trigger if exists a_fiche_fusionnee on %I.%I', s, t);
      execute format('create trigger a_fiche_fusionnee before insert%s on %I.%I for each row execute function public.catalogue_ligne_fusionnee()', case when t = 'stock_moves' then '' else ' or update of product_id' end, s, t);
    end loop;

    -- fiche vers laquelle vont le stock et les réservations : elle-même, ou la fiche conservée après une fusion
    execute format($f$ create or replace function %1$I.fiche_active(p uuid) returns uuid language sql stable set search_path = %1$I, public as
      $b$ select coalesce((select merged_into from products where id = p), p) $b$ $f$, s);

    -- moteur de stock : les fonctions existantes résolvent la fiche fusionnée (aucune autre règle ne change)
    for p in select * from (values
      ('stock_verrouiller', E'\nbegin\n', E'\nbegin p_product := fiche_active(p_product);\n'), ('stock_fixer', E'\nbegin\n', E'\nbegin p_product := fiche_active(p_product);\n'),
      ('disponibilite_verrouiller', 'select distinct x from unnest', 'select distinct fiche_active(x) x from unnest'),
      ('livraison_confirmer', 'from stock_levels where product_id = v_l.product_id', 'from stock_levels where product_id = fiche_active(v_l.product_id)'),
      ('controle_disponibilite', 'select x.product_id, sum(x.remaining) as q', 'select fiche_active(x.product_id) as product_id, sum(x.remaining) as q'),
      ('controle_disponibilite', 'select sol.product_id, sum(greatest(', 'select fiche_active(sol.product_id), sum(greatest('),
      ('controle_achat_vente', 'select x.product_id, sum(x.quantity) as q', 'select fiche_active(x.product_id) as product_id, sum(x.quantity) as q'),
      ('controle_achat_vente', 'select x.product_id, sum(x.remaining) as o', 'select fiche_active(x.product_id) as product_id, sum(x.remaining) as o'),
      ('controle_achat_vente', 'and x.product_id in (select product_id from need)', 'and fiche_active(x.product_id) in (select product_id from need)'),
      ('cump_appliquer', 'if m.type = ''transfer'' then return; end if;', 'if m.type = ''transfer'' then return; end if; if m.doc_type = ''fusion'' then return; end if;'),
      ('numero_suivant', '''MEX'')', '''MEX'', ''FUS'')')) v(fn, a, b) loop
      select pg_get_functiondef(o.oid) into v_old from pg_proc o join pg_namespace n on n.oid = o.pronamespace where n.nspname = s and o.proname = p.fn;
      continue when position(p.b in v_old) > 0;
      v_new := case when p.a = E'\nbegin\n' then regexp_replace(v_old, '\mbegin\M', 'begin p_product := fiche_active(p_product);') else replace(v_old, p.a, p.b) end;
      if v_new = v_old then raise exception '%.% : texte attendu introuvable', s, p.fn; end if;
      if position('fiche_active(p_product);' in v_old) = 0 or p.a <> E'\nbegin\n' then execute v_new; end if;
    end loop;
    for p in select * from (values
      ('stock_engagements', '\msol\.product_id,\s+GREATEST', format('%I.fiche_active(sol.product_id) AS product_id, GREATEST', s)),
      ('stock_engagements', '\mx\.product_id,\s+x\.remaining AS quantite', format('%I.fiche_active(x.product_id) AS product_id, x.remaining AS quantite', s))) v(vw, a, b) loop
      v_old := pg_get_viewdef(to_regclass(s || '.' || p.vw));
      if v_old ~ p.a then execute format('create or replace view %I.%I with (security_invoker = true) as %s', s, p.vw, regexp_replace(v_old, p.a, p.b)); end if;
    end loop;
    if (select count(*) from regexp_matches(pg_get_viewdef(to_regclass(s || '.stock_engagements')), 'fiche_active', 'g')) <> 2 then raise exception '%.stock_engagements : texte attendu introuvable', s; end if;

    -- conditionnement comparable : clé du référentiel, sinon la contenance écrite sur l'ancienne fiche (jamais devinée)
    execute format($f$ create or replace function %1$I.fiche_conditionnement(p uuid) returns jsonb language plpgsql stable set search_path = %1$I, public as $b$
      declare u record; x record; m text[]; v_text text;
      begin
        select packaging, packaging_other, unit_id into x from products where id = p;
        select * into u from units where id = x.unit_id;
        if u.kind is not null then
          return jsonb_build_object('cle', u.base_key, 'contenance', case when u.unit_count is not null then u.unit_count || 'x:' else '' end || coalesce((select v.family || ':' || trim_scale(u.capacity * v.factor)::text from catalog_values v where v.list = 'mesure' and v.name = u.measure), u.measure), 'libelle', u.name, 'valide', true);
        end if;
        v_text := coalesce(nullif(case when x.packaging = 'Autre' then x.packaging_other else x.packaging end, ''), u.name);
        m := regexp_match(lower(coalesce(v_text, '')), '(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(ml|kg|l|g|t)\M');
        return jsonb_build_object('cle', null, 'contenance', case when m is not null then case when m[1] is not null then m[1]::int || 'x:' else '' end || case when m[3] in ('ml', 'l') then 'volume:' else 'poids:' end
            || trim_scale(replace(m[2], ',', '.')::numeric * case m[3] when 'l' then 1000 when 'kg' then 1000 when 't' then 1000000 else 1 end)::text end, 'libelle', v_text, 'valide', false);
      end $b$ $f$, s);

    execute format($f$ create or replace function %1$I.fiches_fusionner(p_keep uuid, p_drop uuid, p_user uuid, p_reason text, p_confirm boolean, p_empreinte text, p_preview boolean)
      returns jsonb language plpgsql set search_path = %1$I, public as $b$
      declare k record; d record; kc jsonb; dc jsonb; v_no jsonb := '[]'; v_warn jsonb := '[]'; v_dep jsonb; vk record; vd record; dk record; dd record; v_res jsonb; v_hist jsonb; v_draft jsonb; v_txt text;
              v_emp text; v_id uuid := gen_random_uuid(); v_num text; r record; v_q numeric; v_q2 numeric; nq numeric; nv numeric; nc numeric; v_before numeric; v_goods boolean; v_details jsonb; n int;
      begin
        perform public.geg_exiger_droit(p_user, %1$L, 'catalogue.fusion', 'Seul un Admin ou un Super admin peut fusionner deux fiches');
        if p_keep is null or p_drop is null or p_keep = p_drop then perform public.geg_refus('Choisissez deux fiches différentes.'); end if;
        if not coalesce(p_preview, false) then
          if length(btrim(coalesce(p_reason, ''))) < 5 then perform public.geg_refus('Indiquez la raison de la fusion.'); end if;
          perform disponibilite_verrouiller(array[p_keep, p_drop]);
          perform 1 from products where id in (p_keep, p_drop) order by id for update;
          perform stock_verrouiller(l.product_id, l.warehouse_id) from (select distinct x.p product_id, sl.warehouse_id from stock_levels sl cross join (values (p_keep), (p_drop)) x(p) where sl.product_id in (p_keep, p_drop) order by 2, 1) l;
        end if;
        select * into k from products where id = p_keep; select * into d from products where id = p_drop;
        -- la fonction ne voit que sa société : une fiche d'une autre société est introuvable ici
        if k.id is null or d.id is null then perform public.geg_refus('Fiche introuvable dans cette société : deux fiches de sociétés différentes ne se fusionnent pas.'); end if;
        if d.merged_into is not null then perform public.geg_refus('Cette fiche a déjà été fusionnée.', jsonb_build_object('code', 'fiche_fusionnee')); end if;
        if k.merged_into is not null then perform public.geg_refus('La fiche à conserver a elle-même été fusionnée : choisissez une fiche active.'); end if;
        if not coalesce(k.is_active, true) then v_no := v_no || to_jsonb('La fiche à conserver est désactivée : réactivez-la ou choisissez l''autre.'::text); end if;
        v_goods := coalesce(k.product_type, 'storable') in ('storable', 'consumable');
        if v_goods <> (coalesce(d.product_type, 'storable') in ('storable', 'consumable')) or (not v_goods and k.product_type <> d.product_type) then
          v_no := v_no || to_jsonb('Les deux fiches n''ont pas le même type d''article.'::text);
        end if;
        kc := fiche_conditionnement(p_keep); dc := fiche_conditionnement(p_drop);
        if v_goods then
          if (kc ->> 'valide')::boolean and (dc ->> 'valide')::boolean then
            if kc ->> 'cle' <> dc ->> 'cle' then v_no := v_no || to_jsonb(format('Conditionnements différents (%%s et %%s) : une fiche correspond à un seul conditionnement.', kc ->> 'libelle', dc ->> 'libelle')); end if;
          elsif kc ->> 'contenance' <> dc ->> 'contenance' then
            v_no := v_no || to_jsonb(format('Contenances différentes (%%s et %%s). Si l''une est une erreur de saisie, corrigez d''abord le conditionnement de la fiche.', kc ->> 'libelle', dc ->> 'libelle'));
          else v_warn := v_warn || to_jsonb(format('Conditionnement à vérifier : « %%s » sur la fiche conservée, « %%s » sur le doublon.', coalesce(kc ->> 'libelle', 'non renseigné'), coalesce(dc ->> 'libelle', 'non renseigné'))); end if;
        end if;
        if k.grade is not null and d.grade is not null and k.grade <> d.grade then v_no := v_no || to_jsonb(format('Grades différents : %%s et %%s.', k.grade, d.grade)); end if;
        if k.brand is not null and d.brand is not null and public.geg_cle_libelle(k.brand) <> public.geg_cle_libelle(d.brand) then v_warn := v_warn || to_jsonb(format('Marques différentes : %%s et %%s.', k.brand, d.brand)); end if;

        -- opérations à terminer d'abord sur la fiche en double (le stock et les réservations, eux, sont transférés)
        for r in select o ->> 'label' l, o ->> 'quantity' q from jsonb_array_elements(produit_operations_en_cours(p_drop)) o loop
          if r.l not like 'stock dans%%' and r.l not like 'réservé%%' and r.l not like 'brouillon(s) de commande%%' then v_no := v_no || to_jsonb(format('À terminer avant la fusion, sur le doublon : %%s (%%s).', r.l, trim_scale(r.q::numeric))); end if;
        end loop;
        if exists (select 1 from inventory_counts c join inventory_sessions i on i.id = c.session_id where c.product_id = p_keep and i.status in ('comptage', 'a_valider')) then
          v_no := v_no || to_jsonb('À terminer avant la fusion, sur la fiche conservée : inventaire ou ajustement en cours.'::text);
        end if;
        if exists (select 1 from stock_levels where product_id in (p_keep, p_drop) and quantity < 0) then v_no := v_no || to_jsonb('Stock négatif sur une des fiches : régularisez-le d''abord.'::text); end if;
        -- coûts encore provisoires d'une marchandise en stock : ils doivent être rendus définitifs avant, sinon la correction n'atteindrait plus le coût moyen
        select string_agg(distinct o.number, ', ') into v_txt from (select cump_composition(p_drop) c) c
          cross join lateral (select key, value::numeric q from jsonb_each_text(c.c -> 'valorise') union all select key, value::numeric from jsonb_each_text(c.c -> 'non_valorise')) e
          join purchase_reception_lines rl on rl.id::text = e.key join purchase_receptions pr on pr.id = rl.reception_id join purchase_orders o on o.id = pr.order_id
          where e.q > 0 and not coalesce(o.costs_final, false);
        if v_txt is not null then v_no := v_no || to_jsonb(format('Coûts d''achat encore provisoires (%%s) : rendez-les définitifs avant la fusion pour garder un coût moyen juste.', v_txt)); end if;

        select coalesce(jsonb_agg(jsonb_build_object('depot', w.name, 'warehouse_id', w.id, 'conservee', q.k, 'doublon', q.d, 'apres', q.k + q.d) order by w.name), '[]') into v_dep
          from (select warehouse_id, coalesce(sum(quantity) filter (where product_id = p_keep), 0) k, coalesce(sum(quantity) filter (where product_id = p_drop), 0) d from stock_levels where product_id in (p_keep, p_drop) group by 1) q
          join warehouses w on w.id = q.warehouse_id where q.k <> 0 or q.d <> 0;
        select coalesce(max(quantity), 0) q, coalesce(max(quantity_valued), 0) qv, max(unit_cost) c into vk from stock_valuation where product_id = p_keep;
        select coalesce(max(quantity), 0) q, coalesce(max(quantity_valued), 0) qv, max(unit_cost) c into vd from stock_valuation where product_id = p_drop;
        nq := vk.q + vd.q; nv := vk.qv + vd.qv;
        nc := case when nv > 0 then (coalesce(vk.c, 0) * vk.qv + coalesce(vd.c, 0) * vd.qv) / nv else coalesce(vk.c, vd.c) end;
        select coalesce(max(physique), 0) physique, coalesce(max(isole), 0) isole, coalesce(max(en_transit), 0) en_transit, coalesce(max(achats_a_recevoir), 0) achats, coalesce(max(reserve), 0) reserve into dk from stock_disponibilite where product_id = p_keep;
        select coalesce(max(physique), 0) physique, coalesce(max(isole), 0) isole, coalesce(max(en_transit), 0) en_transit, coalesce(max(achats_a_recevoir), 0) achats, coalesce(max(reserve), 0) reserve into dd from stock_disponibilite where product_id = p_drop;
        select coalesce(jsonb_agg(jsonb_build_object('type', source, 'document', document, 'quantite', quantite) order by document), '[]') into v_res from stock_engagements where product_id = p_drop and quantite > 0;
        v_hist := produit_usages(p_drop);
        v_draft := jsonb_build_object(
          'devis', (select count(distinct o.id) from sales_order_lines l join sales_orders o on o.id = l.order_id where l.product_id = p_drop and o.status = 'draft'),
          'factures', (select count(distinct o.id) from invoice_lines l join invoices o on o.id = l.invoice_id where l.product_id = p_drop and o.status = 'draft' and coalesce(o.number, '') not like 'AVR-%%'),
          'commandes', (select count(distinct o.id) from purchase_order_lines l join purchase_orders o on o.id = l.order_id where l.product_id = p_drop and o.status in ('draft', 'sent')));
        v_emp := md5(concat_ws('|', to_jsonb(k)::text, to_jsonb(d)::text, v_dep::text, to_jsonb(vk)::text, to_jsonb(vd)::text, to_jsonb(dk)::text, to_jsonb(dd)::text, v_res::text, v_draft::text));
        v_details := jsonb_build_object(
          'conservee', jsonb_build_object('id', k.id, 'code', k.product_code, 'name', k.name, 'brand', k.brand, 'reference', k.reference, 'grade', k.grade, 'conditionnement', kc ->> 'libelle', 'type', k.product_type, 'actif', k.is_active),
          'doublon', jsonb_build_object('id', d.id, 'code', d.product_code, 'name', d.name, 'brand', d.brand, 'reference', d.reference, 'grade', d.grade, 'conditionnement', dc ->> 'libelle', 'type', d.product_type, 'actif', d.is_active),
          'depots', v_dep, 'disponibilite', jsonb_build_object('conservee', to_jsonb(dk), 'doublon', to_jsonb(dd)), 'reservations', v_res,
          'valorisation', jsonb_build_object('conservee', to_jsonb(vk), 'doublon', to_jsonb(vd), 'apres', jsonb_build_object('q', nq, 'qv', nv, 'c', nc)),
          'historique', v_hist, 'brouillons', v_draft, 'avertissements', v_warn);
        if coalesce(p_preview, false) then return v_details || jsonb_build_object('blocages', v_no, 'empreinte', v_emp, 'possible', jsonb_array_length(v_no) = 0); end if;

        if jsonb_array_length(v_no) > 0 then perform public.geg_refus('Fusion impossible : ' || (select string_agg(x #>> '{}', ' ') from jsonb_array_elements(v_no) x) || ' Rien n''a été enregistré.', jsonb_build_object('blocages', v_no)); end if;
        if p_empreinte is distinct from v_emp then perform public.geg_refus('Les données des fiches ont changé depuis le récapitulatif. Relisez-le avant de valider. Rien n''a été enregistré.', jsonb_build_object('code', 'recapitulatif_perime')); end if;
        if not coalesce(p_confirm, false) then perform public.geg_refus('Confirmez que les deux fiches désignent le même produit, dans le même conditionnement.', jsonb_build_object('code', 'confirmation')); end if;

        v_num := numero_suivant('FUS');
        select coalesce(sum(quantity), 0) into v_before from stock_levels where product_id in (p_keep, p_drop);
        for r in select warehouse_id, quantity from stock_levels where product_id = p_drop and quantity > 0 order by warehouse_id loop
          v_q := stock_verrouiller(p_keep, r.warehouse_id);
          perform stock_fixer(p_drop, r.warehouse_id, 0);
          perform stock_fixer(p_keep, r.warehouse_id, v_q + r.quantity);
          insert into stock_moves (type, product_id, from_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, reason, direction, unit_cost)
          values ('out', p_drop, r.warehouse_id, r.quantity, v_num, 'Fusion de fiches : vers ' || geg_libelle_produit(p_keep), p_user, 'fusion', v_id, btrim(p_reason), '-', vd.c);
          insert into stock_moves (type, product_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, reason, direction, unit_cost, source_product_id)
          values ('in', p_keep, r.warehouse_id, r.quantity, v_num, 'Fusion de fiches : depuis ' || geg_libelle_produit(p_drop), p_user, 'fusion', v_id, btrim(p_reason), '+', vd.c, p_drop);
        end loop;
        select coalesce(sum(quantity), 0) into v_q2 from stock_levels where product_id = p_keep;
        if v_q2 <> v_before then raise exception 'Fusion %% : stock avant %%, après %%', v_num, v_before, v_q2; end if;

        if vd.q <> 0 or vd.qv <> 0 then
          insert into stock_valuation (product_id) values (p_keep) on conflict do nothing;
          insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
          values (p_drop, 'fusion', 'fusion', v_id, -vd.q, vd.c, vd.q, vd.qv, vd.c, 0, 0, vd.c, p_user, 'Fusion ' || v_num || ' : valeur transférée à ' || geg_libelle_produit(p_keep)),
                 (p_keep, 'fusion', 'fusion', v_id, vd.q, vd.c, vk.q, vk.qv, vk.c, nq, nv, nc, p_user, 'Fusion ' || v_num || ' : valeur reçue de ' || geg_libelle_produit(p_drop));
          update stock_valuation set quantity = 0, quantity_valued = 0, updated_at = now() where product_id = p_drop;
          update stock_valuation set quantity = nq, quantity_valued = nv, unit_cost = nc, updated_at = now() where product_id = p_keep;
        end if;

        insert into product_merges (id, number, keep_id, drop_id, reason, details, created_by) values (v_id, v_num, p_keep, p_drop, btrim(p_reason), v_details, p_user);
        perform set_config('geg.fusion', 'on', true);
        update products set merged_into = p_keep where merged_into = p_drop;       -- une fiche déjà fusionnée dans le doublon suit
        update products set merged_into = p_keep, merged_at = now(), updated_at = now() where id = p_drop;
        -- brouillons : la ligne passe à la fiche conservée (texte et prix gardés) ; aucun document émis n'est touché
        update sales_order_lines l set product_id = p_keep from sales_orders o where o.id = l.order_id and o.status = 'draft' and l.product_id = p_drop;
        update invoice_lines l set product_id = p_keep from invoices o where o.id = l.invoice_id and o.status = 'draft' and coalesce(o.number, '') not like 'AVR-%%' and l.product_id = p_drop;
        update purchase_order_lines l set product_id = p_keep from purchase_orders o where o.id = l.order_id and o.status in ('draft', 'sent') and l.product_id = p_drop;
        update products set is_active = false where id = p_drop and is_active;
        perform set_config('geg.fusion', '', true);
        return jsonb_build_object('ok', true, 'id', v_id, 'number', v_num, 'keep', p_keep);
      end $b$ $f$, s);

    foreach f in array array['fiche_active(uuid)', 'fiche_conditionnement(uuid)', 'fiches_fusionner(uuid, uuid, uuid, text, boolean, text, boolean)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;

  -- une ligne de devis confirmé qui cite l'ancienne fiche est contrôlée sur le stock de la fiche conservée
  select pg_get_functiondef('public.stock_regles_lignes_devis'::regproc) into v_old;
  if position('fiche_active' in v_old) = 0 then
    v_new := replace(v_old, 'where (m ->> ''product_id'')::uuid = new.product_id;', 'where (m ->> ''product_id'')::uuid = v_keep;');
    v_new := replace(v_new, 'v_goods boolean;', 'v_goods boolean; v_keep uuid;');
    v_new := replace(v_new, 'execute format(''select %I.controle_disponibilite(''''devis'''', $1)''', 'execute format(''select %I.fiche_active($1)'', tg_table_schema) into v_keep using new.product_id;' || E'\n  ' || 'execute format(''select %I.controle_disponibilite(''''devis'''', $1)''');
    if position('fiche_active' in v_new) = 0 or position('= v_keep;' in v_new) = 0 or position('v_keep uuid' in v_new) = 0 then raise exception 'stock_regles_lignes_devis : texte attendu introuvable'; end if;
    execute v_new;
  end if;
end $do$;

revoke all on function public.catalogue_regles_valeur(), public.catalogue_marque_renommee(), public.catalogue_ligne_fusionnee(), public.catalogue_fusion_figee() from public;

update public.permission_catalog set label = 'Catalogue : gérer les listes (marques, catégories, grades, conditionnements)' where key = 'catalogue.referentiels';
insert into public.permission_catalog (key, module, label, sort, sensitive, customizable, grantable_to_sales_rep) values
  ('catalogue.fusion', 'Stock', 'Catalogue : fusionner deux fiches en double', 540, true, false, false)
on conflict (key) do update set module = excluded.module, label = excluded.label, sort = excluded.sort, sensitive = excluded.sensitive, customizable = excluded.customizable, grantable_to_sales_rep = excluded.grantable_to_sales_rep;
insert into public.role_permissions (role, permission_key) values ('admin', 'catalogue.fusion'), ('super_admin', 'catalogue.fusion') on conflict do nothing;
notify pgrst, 'reload schema';
