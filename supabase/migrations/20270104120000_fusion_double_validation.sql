-- Finalisation du catalogue (demande GEG du 31/12/2026, parcours 1, lot 3).
--  1. Grade obligatoire lorsqu'il s'applique : obligatoire sans exception (huiles moteur, hydrauliques, d'engrenages industrielles, graisses), ou
--     obligatoire avec un choix explicite « Non applicable » (huiles de transmission automobile, huiles industrielles). Jamais un oubli silencieux.
--  2. Catégorie dédiée « Remises », réservée aux remises, donc sans stock. « Autre » ne reçoit plus de remise.
--  3. Fusion de deux fiches : demandée par un Admin, validée par un AUTRE Admin. La base refuse toute fusion sans demande d'une autre personne.
--  4. Contrôles de compatibilité : type d'article, marque, grade et conditionnement identiques ; aucune information d'identification manquante.
-- Aucune fiche existante n'est modifiée. Les conditionnements à confirmer par l'équipe restent en place.
-- Retour arrière : supabase/rollback/20270104120000_fusion_double_validation_rollback.sql

-- Remplacement contrôlé dans une fonction existante : le texte attendu doit s'y trouver, sinon tout s'arrête.
create or replace function pg_temp.remplacer(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    continue when length(p_pairs[i][2]) > length(p_pairs[i][1]) and position(p_pairs[i][2] in v) > 0;   -- déjà fait
    continue when position(p_pairs[i][1] in v) = 0 and position(p_pairs[i][2] in v) > 0;
    if position(p_pairs[i][1] in v) = 0 then raise exception '% : texte attendu introuvable (%)', p_fn, left(p_pairs[i][1], 80); end if;
    v := replace(v, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute v;
end $$;

-- =============================================================================================== 1 et 2. règles des catégories et des fiches
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('alter table %I.product_categories add column if not exists grade_exempt boolean not null default false', s);
    execute format('alter table %I.products add column if not exists grade_na boolean not null default false', s);
    execute format('grant select (grade_na) on %I.products to authenticated', s);
  end loop;
end $do$;

select pg_temp.remplacer('public.catalogue_regles_categorie()', array[
  ['if new.grade_list is null then new.grade_required := false; end if;',
   'if new.grade_list is null then new.grade_required := false; end if;
  if not new.grade_required then new.grade_exempt := false; end if;'],
  ['    if new.sub_required and (tg_op',
   '    if ''discount'' = any (new.product_types) and cardinality(new.product_types) > 1 and (tg_op = ''INSERT'' or new.product_types is distinct from old.product_types) then
      perform public.geg_refus(''Une catégorie de remises ne reçoit que des remises : elle reste sans gestion de stock.'');
    end if;
    if new.sub_required and (tg_op']
]);

select pg_temp.remplacer('public.catalogue_fiche_referentiels()', array[
  ['v_req boolean; v_type text', 'v_req boolean; v_exempt boolean; v_type text'],
  ['(new.category_id, new.subcategory_id, new.grade, v_type) is distinct from (old.category_id, old.subcategory_id, old.grade, coalesce(old.product_type, ''storable''))',
   '(new.category_id, new.subcategory_id, new.grade, new.grade_na, v_type) is distinct from (old.category_id, old.subcategory_id, old.grade, old.grade_na, coalesce(old.product_type, ''storable''))'],
  ['v_list := c.grade_list; v_req := c.grade_required;', 'v_list := c.grade_list; v_req := c.grade_required; v_exempt := c.grade_exempt;'],
  ['v_list := sc.grade_list; v_req := sc.grade_required; end if;', 'v_list := sc.grade_list; v_req := sc.grade_required; v_exempt := sc.grade_exempt; end if;'],
  ['new.grade := public.geg_grade_prefixe(v_list) || b.name;', 'new.grade := public.geg_grade_prefixe(v_list) || b.name; new.grade_na := false;'],
  ['elsif v_req then perform public.geg_refus(format(''Grade %sobligatoire pour cette famille de produits.'', public.geg_grade_prefixe(v_list)), jsonb_build_object(''code'', ''grade'')); end if;',
   'elsif v_list is null then new.grade_na := false;
    elsif v_req and not (new.grade_na and v_exempt) then
      perform public.geg_refus(format(''Grade %sobligatoire pour cette famille de produits%s.'', public.geg_grade_prefixe(v_list), case when v_exempt then '', ou choisissez « Non applicable »'' else '''' end), jsonb_build_object(''code'', ''grade''));
    end if;']
]);

do $do$
declare s text; p record;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    -- les deux familles prennent le nom exact de la décision : une huile de boîte ne se classe pas dans les engrenages industriels
    for p in select * from (values ('Huiles d''engrenages', 'Huiles d''engrenages industrielles'), ('Huiles de transmission', 'Huiles de transmission automobile')) v(a, b) loop
      execute format('update %1$I.product_categories c set name = $2 where c.cle = public.geg_cle_libelle($1) and c.merged_into is null and c.parent_id in (select id from %1$I.product_categories where cle = public.geg_cle_libelle(''Lubrifiants'') and parent_id is null)
        and not exists (select 1 from %1$I.product_categories x where x.cle = public.geg_cle_libelle($2) and x.parent_id = c.parent_id)', s) using p.a, p.b;
    end loop;
    for p in select * from (values ('Huiles moteur', 'sae', false), ('Huiles hydrauliques', 'iso_vg', false), ('Huiles d''engrenages industrielles', 'iso_vg', false),
      ('Huiles de transmission automobile', 'sae_trans', true), ('Huiles industrielles', 'iso_vg', true)) v(name, list, exempt) loop
      execute format('update %1$I.product_categories set grade_list = $2, grade_required = true, grade_exempt = $3 where cle = public.geg_cle_libelle($1) and merged_into is null
        and parent_id in (select id from %1$I.product_categories where cle = public.geg_cle_libelle(''Lubrifiants'') and parent_id is null)', s) using p.name, p.list, p.exempt;
    end loop;
    execute format('update %I.product_categories set sub_required = true where cle in (public.geg_cle_libelle(''Lubrifiants''), public.geg_cle_libelle(''Fluides techniques'')) and merged_into is null and parent_id is null and is_active and not sub_required', s);
    -- remises
    execute format('update %I.product_categories set product_types = array_remove(product_types, ''discount'') where parent_id is null and merged_into is null and ''discount'' = any (product_types) and cardinality(product_types) > 1', s);
    execute format('update %I.product_categories set is_active = true, product_types = array[''discount''] where cle = public.geg_cle_libelle(''Remises'') and parent_id is null and merged_into is null', s);
    execute format('insert into %1$I.product_categories (name, color, product_types) select ''Remises'', ''gray'', array[''discount''] where not exists (select 1 from %1$I.product_categories where cle = public.geg_cle_libelle(''Remises'') and parent_id is null and merged_into is null)', s);
  end loop;
end $do$;

-- =============================================================================================== 3 et 4. fusion
-- Une demande ne change que de statut, une seule fois ; ce qui a été demandé reste écrit tel quel.
create or replace function public.catalogue_demande_fusion_figee() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then perform public.geg_refus('Une demande de fusion ne se supprime pas.'); end if;
  if old.status <> 'a_valider' then perform public.geg_refus(format('La demande %s est déjà traitée.', old.number), jsonb_build_object('code', 'demande_traitee')); end if;
  if (new.id, new.number, new.keep_id, new.drop_id, new.reason, new.details, new.identite, new.created_by, new.created_at) is distinct from (old.id, old.number, old.keep_id, old.drop_id, old.reason, old.details, old.identite, old.created_by, old.created_at) then
    perform public.geg_refus('Une demande de fusion ne se modifie pas : annulez-la et refaites-la.');
  end if;
  return new;
end $$;

do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format($f$ create table if not exists %1$I.product_merge_requests (
      id uuid primary key default gen_random_uuid(), number text not null unique, keep_id uuid not null references %1$I.products(id), drop_id uuid not null references %1$I.products(id),
      reason text not null, details jsonb not null, identite text not null, status text not null default 'a_valider' check (status in ('a_valider', 'validee', 'refusee', 'annulee')),
      created_by uuid not null, created_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz, decision_note text, check (keep_id <> drop_id),
      constraint demande_deux_personnes check (status not in ('validee', 'refusee') or (decided_by is not null and decided_by <> created_by))) $f$, s);
    execute format('create unique index if not exists product_merge_requests_une_par_doublon on %I.product_merge_requests (drop_id) where status = ''a_valider''', s);
    execute format('alter table %I.product_merge_requests enable row level security', s);
    execute format('revoke all on %I.product_merge_requests from anon, authenticated', s);
    execute format('grant select, insert, update on %I.product_merge_requests to service_role', s);
    execute format('drop trigger if exists catalogue_demande_fusion_figee on %I.product_merge_requests', s);
    execute format('create trigger catalogue_demande_fusion_figee before update or delete on %I.product_merge_requests for each row execute function public.catalogue_demande_fusion_figee()', s);
    execute format('drop trigger if exists audit_row on %I.product_merge_requests', s);
    execute format('create trigger audit_row after insert or update or delete on %I.product_merge_requests for each row execute function public.audit_row()', s);
    -- la fusion elle-même garde les deux personnes ; les fusions d'avant cette règle restent lisibles (contrainte non rétroactive)
    execute format('alter table %1$I.product_merges add column if not exists requested_by uuid, add column if not exists request_id uuid references %1$I.product_merge_requests(id), drop constraint if exists fusion_deux_personnes', s);
    execute format('alter table %I.product_merges add constraint fusion_deux_personnes check (requested_by is not null and request_id is not null and requested_by <> created_by) not valid', s);

    -- ce qui identifie une fiche : s'il change entre la demande et la validation, la demande est à refaire
    execute format($f$ create or replace function %1$I.fiche_identite(p uuid) returns text language sql stable set search_path = %1$I, public as
      $b$ select md5(concat_ws('|', id, name, product_type, coalesce(brand, '-'), coalesce(grade, '-'), grade_na, coalesce(category_id::text, '-'), coalesce(subcategory_id::text, '-'), coalesce(unit_id::text, '-'), coalesce(packaging, '-'), coalesce(packaging_other, '-'), coalesce(reference, '-'))) from products where id = p $b$ $f$, s);

    -- informations d'identification absentes d'une fiche, dans les mots du formulaire
    execute format($f$ create or replace function %1$I.fiche_manques(p uuid) returns text[] language plpgsql stable set search_path = %1$I, public as $b$
      declare x record; c record; sc record; v text[] := '{}'; v_list text; v_txt text;
      begin
        select * into x from products where id = p;
        if x.product_type is null then return array['type d''article']; end if;
        if x.product_type not in ('storable', 'consumable') then return v; end if;
        if nullif(btrim(x.brand), '') is null then v := v || 'marque'::text; end if;
        select * into c from product_categories where id = x.category_id; select * into sc from product_categories where id = x.subcategory_id;
        v_list := coalesce(sc.grade_list, c.grade_list);
        if c.id is null then v := v || 'catégorie'::text; elsif c.sub_required and sc.id is null then v := v || 'sous-catégorie'::text; end if;
        -- un grade écrit dans le nom mais pas sur la fiche est une information manquante, quelle que soit la catégorie
        v_txt := substring(x.name from '(?i)(\m\d{1,2}\s*w\s*-?\s*\d{2,3}\M|\miso\s*-?\s*vg\s*\d+|\mnlgi\s*\d+)');
        if x.grade is null and not x.grade_na and (v_list is not null or v_txt is not null) then v := v || (case when v_txt is not null then format('grade (le nom indique « %%s »)', v_txt) else 'grade' end); end if;
        if not (fiche_conditionnement(p) ->> 'valide')::boolean then v := v || 'conditionnement de la liste'::text; end if;
        return v;
      end $b$ $f$, s);

    perform pg_temp.remplacer(format('%I.fiches_fusionner(uuid,uuid,uuid,text,boolean,text,boolean)', s)::regprocedure, array[
      ['v_details jsonb; n int;', 'v_details jsonb; n int; v_dem record; v_miss text[];'],
      -- sans demande d'une AUTRE personne, aucune fusion : la règle est ici, pas seulement à l'écran
      ['if length(btrim(coalesce(p_reason, ''''))) < 5 then perform public.geg_refus(''Indiquez la raison de la fusion.''); end if;',
       'select * into v_dem from product_merge_requests where keep_id = p_keep and drop_id = p_drop and status = ''a_valider'' for update;
          if v_dem.id is null then perform public.geg_refus(''Double validation : cette fusion doit d''''abord être demandée par un autre Admin.'', jsonb_build_object(''code'', ''demande_absente'')); end if;
          if v_dem.created_by = p_user then perform public.geg_refus(''Double validation : la personne qui demande une fusion ne peut pas la valider. Un autre Admin doit le faire.'', jsonb_build_object(''code'', ''meme_personne'')); end if;
          perform public.geg_exiger_droit(v_dem.created_by, '''||s||''', ''catalogue.fusion'', ''La personne qui a fait la demande n''''est plus Admin de cette société : refusez cette demande et refaites-la.'');
          p_reason := v_dem.reason;'],
      ['if not coalesce(k.is_active, true) then',
       'select * into v_dem from product_merge_requests where keep_id = p_keep and drop_id = p_drop and status = ''a_valider'';
        if v_dem.id is not null and v_dem.identite <> fiche_identite(p_keep) || fiche_identite(p_drop) then v_no := v_no || to_jsonb(format(''L''''identification d''''une des fiches a changé depuis la demande %s : la demande est à refaire.'', v_dem.number)); end if;
        if not coalesce(k.is_active, true) then'],
      ['if v_goods <> (coalesce(d.product_type, ''storable'') in (''storable'', ''consumable'')) or (not v_goods and k.product_type <> d.product_type) then',
       'if k.product_type is distinct from d.product_type then'],
      ['kc := fiche_conditionnement(p_keep); dc := fiche_conditionnement(p_drop);',
       'kc := fiche_conditionnement(p_keep); dc := fiche_conditionnement(p_drop);
        v_miss := fiche_manques(p_keep); if cardinality(v_miss) > 0 then v_no := v_no || to_jsonb(format(''À compléter sur la fiche à conserver %s : %s.'', coalesce(k.product_code, ''''), array_to_string(v_miss, '', ''))); end if;
        v_miss := fiche_manques(p_drop); if cardinality(v_miss) > 0 then v_no := v_no || to_jsonb(format(''À compléter sur le doublon %s : %s.'', coalesce(d.product_code, ''''), array_to_string(v_miss, '', ''))); end if;'],
      ['          else v_warn := v_warn || to_jsonb(format(''Conditionnement à vérifier : « %s » sur la fiche conservée, « %s » sur le doublon.'', coalesce(kc ->> ''libelle'', ''non renseigné''), coalesce(dc ->> ''libelle'', ''non renseigné''))); end if;',
       '          end if;   -- sinon : conditionnement à compléter, déjà signalé'],
      ['v_no := v_no || to_jsonb(format(''Grades différents : %s et %s.'', k.grade, d.grade)); end if;',
       'v_no := v_no || to_jsonb(format(''Grades différents : %s et %s.'', k.grade, d.grade)); end if;
        if (k.grade is not null and d.grade_na) or (d.grade is not null and k.grade_na) then v_no := v_no || to_jsonb(format(''Grades différents : %s sur une fiche, non applicable sur l''''autre.'', coalesce(k.grade, d.grade))); end if;'],
      ['then v_warn := v_warn || to_jsonb(format(''Marques différentes : %s et %s.'', k.brand, d.brand)); end if;',
       'then v_no := v_no || to_jsonb(format(''Marques différentes : %s et %s.'', k.brand, d.brand)); end if;
        if (k.category_id, k.subcategory_id) is distinct from (d.category_id, d.subcategory_id) then v_warn := v_warn || to_jsonb(''Les deux fiches ne sont pas classées dans la même catégorie ou sous-catégorie.''::text); end if;
        if nullif(k.reference, '''') is not null and nullif(d.reference, '''') is not null and k.reference <> d.reference then v_warn := v_warn || to_jsonb(format(''Références commerciales différentes : %s et %s.'', k.reference, d.reference)); end if;'],
      ['''grade'', k.grade, ''conditionnement''', '''grade'', coalesce(k.grade, case when k.grade_na then ''Non applicable'' end), ''conditionnement'''],
      ['''grade'', d.grade, ''conditionnement''', '''grade'', coalesce(d.grade, case when d.grade_na then ''Non applicable'' end), ''conditionnement'''],
      ['v_num := numero_suivant(''FUS'');', 'v_num := v_dem.number;'],
      ['insert into product_merges (id, number, keep_id, drop_id, reason, details, created_by) values (v_id, v_num, p_keep, p_drop, btrim(p_reason), v_details, p_user);',
       'insert into product_merges (id, number, keep_id, drop_id, reason, details, created_by, requested_by, request_id) values (v_id, v_num, p_keep, p_drop, btrim(p_reason), v_details, p_user, v_dem.created_by, v_dem.id);
        update product_merge_requests set status = ''validee'', decided_by = p_user, decided_at = now() where id = v_dem.id;']
    ]);

    -- premier Admin : relit le récapitulatif, donne la raison, demande. Rien n'est fusionné.
    execute format($f$ create or replace function %1$I.fusion_demander(p_keep uuid, p_drop uuid, p_user uuid, p_reason text, p_confirm boolean, p_empreinte text) returns jsonb language plpgsql set search_path = %1$I, public as $b$
      declare v jsonb; o record; v_num text; v_id uuid;
      begin
        perform public.geg_exiger_droit(p_user, %1$L, 'catalogue.fusion', 'Seul un Admin ou un Super admin peut demander une fusion');
        if length(btrim(coalesce(p_reason, ''))) < 5 then perform public.geg_refus('Indiquez la raison de la fusion.'); end if;
        if p_keep is null or p_drop is null or p_keep = p_drop then perform public.geg_refus('Choisissez deux fiches différentes.'); end if;
        perform 1 from products where id in (p_keep, p_drop) order by id for update;
        select r.number into o from product_merge_requests r where r.status = 'a_valider' and (r.keep_id in (p_keep, p_drop) or r.drop_id in (p_keep, p_drop)) limit 1;
        if o.number is not null then perform public.geg_refus(format('Une de ces fiches est déjà dans la demande %%s, en attente de validation.', o.number), jsonb_build_object('code', 'demande_en_attente')); end if;
        v := fiches_fusionner(p_keep, p_drop, p_user, null, false, null, true);
        if not (v ->> 'possible')::boolean then perform public.geg_refus('Fusion impossible : ' || (select string_agg(x #>> '{}', ' ') from jsonb_array_elements(v -> 'blocages') x) || ' Aucune demande n''a été enregistrée.', jsonb_build_object('blocages', v -> 'blocages')); end if;
        if p_empreinte is distinct from v ->> 'empreinte' then perform public.geg_refus('Les données des fiches ont changé depuis le récapitulatif. Relisez-le avant de demander la fusion. Rien n''a été enregistré.', jsonb_build_object('code', 'recapitulatif_perime')); end if;
        if not coalesce(p_confirm, false) then perform public.geg_refus('Confirmez que les deux fiches désignent le même produit, dans le même conditionnement.', jsonb_build_object('code', 'confirmation')); end if;
        v_num := numero_suivant('FUS');
        insert into product_merge_requests (number, keep_id, drop_id, reason, details, identite, created_by) values (v_num, p_keep, p_drop, btrim(p_reason), v, fiche_identite(p_keep) || fiche_identite(p_drop), p_user) returning id into v_id;
        return jsonb_build_object('ok', true, 'id', v_id, 'number', v_num, 'demande', true);
      end $b$ $f$, s);

    -- second Admin : valide (la fusion se fait aussitôt) ou refuse avec un motif. Le demandeur peut seulement annuler sa demande.
    execute format($f$ create or replace function %1$I.fusion_decider(p_id uuid, p_user uuid, p_decision text, p_note text, p_confirm boolean, p_empreinte text) returns jsonb language plpgsql set search_path = %1$I, public as $b$
      declare r record;
      begin
        perform public.geg_exiger_droit(p_user, %1$L, 'catalogue.fusion', 'Seul un Admin ou un Super admin peut traiter une demande de fusion');
        select * into r from product_merge_requests where id = p_id for update;
        if r.id is null then perform public.geg_refus('Demande de fusion introuvable dans cette société.'); end if;
        if r.status <> 'a_valider' then perform public.geg_refus(format('La demande %%s est déjà traitée.', r.number), jsonb_build_object('code', 'demande_traitee')); end if;
        if p_decision = 'valider' then return fiches_fusionner(r.keep_id, r.drop_id, p_user, null, p_confirm, p_empreinte, false); end if;
        if p_decision = 'annuler' then
          if r.created_by <> p_user then perform public.geg_refus('Seule la personne qui a fait la demande peut l''annuler. Vous pouvez la refuser.'); end if;
          update product_merge_requests set status = 'annulee', decided_by = p_user, decided_at = now(), decision_note = nullif(btrim(p_note), '') where id = p_id;
        elsif p_decision = 'refuser' then
          if r.created_by = p_user then perform public.geg_refus('Vous avez fait cette demande : vous pouvez l''annuler, pas la refuser.', jsonb_build_object('code', 'meme_personne')); end if;
          if length(btrim(coalesce(p_note, ''))) < 5 then perform public.geg_refus('Indiquez le motif du refus.'); end if;
          update product_merge_requests set status = 'refusee', decided_by = p_user, decided_at = now(), decision_note = btrim(p_note) where id = p_id;
        else perform public.geg_refus('Décision inconnue.'); end if;
        return jsonb_build_object('ok', true, 'number', r.number, 'decision', p_decision);
      end $b$ $f$, s);

    foreach f in array array['fiche_identite(uuid)', 'fiche_manques(uuid)', 'fusion_demander(uuid, uuid, uuid, text, boolean, text)', 'fusion_decider(uuid, uuid, text, text, boolean, text)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;
end $do$;

revoke all on function public.catalogue_demande_fusion_figee() from public;
update public.permission_catalog set label = 'Catalogue : demander et valider la fusion de deux fiches (deux Admins)' where key = 'catalogue.fusion';
notify pgrst, 'reload schema';
