-- Retour arrière de la double validation des fusions (20270104120000). Les fiches ne changent pas.
-- Refusé si une fusion a été validée par deux personnes : la preuve de la seconde validation serait perdue.
-- « Remises » redevient désactivée et « Autre » reprend les remises ; les deux sous-catégories reprennent leur nom.
create or replace function pg_temp.remettre(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(p_fn); i int;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    if position(p_pairs[i][1] in v) = 0 then raise exception '% : texte attendu introuvable (%)', p_fn, left(p_pairs[i][1], 80); end if;
    v := replace(v, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute v;
end $$;

do $do$
declare s text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('select count(*) from %I.product_merges where request_id is not null', s) into n;
    if n > 0 then raise exception '% : % fusion(s) validée(s) par deux Admins, retour arrière impossible', s, n; end if;
    perform pg_temp.remettre(format('%I.fiches_fusionner(uuid,uuid,uuid,text,boolean,text,boolean)', s)::regprocedure, array[
      ['insert into product_merges (id, number, keep_id, drop_id, reason, details, created_by, requested_by, request_id) values (v_id, v_num, p_keep, p_drop, btrim(p_reason), v_details, p_user, v_dem.created_by, v_dem.id);
        update product_merge_requests set status = ''validee'', decided_by = p_user, decided_at = now() where id = v_dem.id;',
       'insert into product_merges (id, number, keep_id, drop_id, reason, details, created_by) values (v_id, v_num, p_keep, p_drop, btrim(p_reason), v_details, p_user);'],
      ['v_num := v_dem.number;',
       'v_num := numero_suivant(''FUS'');'],
      ['''grade'', coalesce(d.grade, case when d.grade_na then ''Non applicable'' end), ''conditionnement''',
       '''grade'', d.grade, ''conditionnement'''],
      ['''grade'', coalesce(k.grade, case when k.grade_na then ''Non applicable'' end), ''conditionnement''',
       '''grade'', k.grade, ''conditionnement'''],
      ['then v_no := v_no || to_jsonb(format(''Marques différentes : %s et %s.'', k.brand, d.brand)); end if;
        if (k.category_id, k.subcategory_id) is distinct from (d.category_id, d.subcategory_id) then v_warn := v_warn || to_jsonb(''Les deux fiches ne sont pas classées dans la même catégorie ou sous-catégorie.''::text); end if;
        if nullif(k.reference, '''') is not null and nullif(d.reference, '''') is not null and k.reference <> d.reference then v_warn := v_warn || to_jsonb(format(''Références commerciales différentes : %s et %s.'', k.reference, d.reference)); end if;',
       'then v_warn := v_warn || to_jsonb(format(''Marques différentes : %s et %s.'', k.brand, d.brand)); end if;'],
      ['v_no := v_no || to_jsonb(format(''Grades différents : %s et %s.'', k.grade, d.grade)); end if;
        if (k.grade is not null and d.grade_na) or (d.grade is not null and k.grade_na) then v_no := v_no || to_jsonb(format(''Grades différents : %s sur une fiche, non applicable sur l''''autre.'', coalesce(k.grade, d.grade))); end if;',
       'v_no := v_no || to_jsonb(format(''Grades différents : %s et %s.'', k.grade, d.grade)); end if;'],
      ['          end if;   -- sinon : conditionnement à compléter, déjà signalé',
       '          else v_warn := v_warn || to_jsonb(format(''Conditionnement à vérifier : « %s » sur la fiche conservée, « %s » sur le doublon.'', coalesce(kc ->> ''libelle'', ''non renseigné''), coalesce(dc ->> ''libelle'', ''non renseigné''))); end if;'],
      ['kc := fiche_conditionnement(p_keep); dc := fiche_conditionnement(p_drop);
        v_miss := fiche_manques(p_keep); if cardinality(v_miss) > 0 then v_no := v_no || to_jsonb(format(''À compléter sur la fiche à conserver %s : %s.'', coalesce(k.product_code, ''''), array_to_string(v_miss, '', ''))); end if;
        v_miss := fiche_manques(p_drop); if cardinality(v_miss) > 0 then v_no := v_no || to_jsonb(format(''À compléter sur le doublon %s : %s.'', coalesce(d.product_code, ''''), array_to_string(v_miss, '', ''))); end if;',
       'kc := fiche_conditionnement(p_keep); dc := fiche_conditionnement(p_drop);'],
      ['if k.product_type is distinct from d.product_type then',
       'if v_goods <> (coalesce(d.product_type, ''storable'') in (''storable'', ''consumable'')) or (not v_goods and k.product_type <> d.product_type) then'],
      ['select * into v_dem from product_merge_requests where keep_id = p_keep and drop_id = p_drop and status = ''a_valider'';
        if v_dem.id is not null and v_dem.identite <> fiche_identite(p_keep) || fiche_identite(p_drop) then v_no := v_no || to_jsonb(format(''L''''identification d''''une des fiches a changé depuis la demande %s : la demande est à refaire.'', v_dem.number)); end if;
        if not coalesce(k.is_active, true) then',
       'if not coalesce(k.is_active, true) then'],
      ['select * into v_dem from product_merge_requests where keep_id = p_keep and drop_id = p_drop and status = ''a_valider'' for update;
          if v_dem.id is null then perform public.geg_refus(''Double validation : cette fusion doit d''''abord être demandée par un autre Admin.'', jsonb_build_object(''code'', ''demande_absente'')); end if;
          if v_dem.created_by = p_user then perform public.geg_refus(''Double validation : la personne qui demande une fusion ne peut pas la valider. Un autre Admin doit le faire.'', jsonb_build_object(''code'', ''meme_personne'')); end if;
          perform public.geg_exiger_droit(v_dem.created_by, '''||s||''', ''catalogue.fusion'', ''La personne qui a fait la demande n''''est plus Admin de cette société : refusez cette demande et refaites-la.'');
          p_reason := v_dem.reason;',
       'if length(btrim(coalesce(p_reason, ''''))) < 5 then perform public.geg_refus(''Indiquez la raison de la fusion.''); end if;'],
      ['v_details jsonb; n int; v_dem record; v_miss text[];',
       'v_details jsonb; n int;']
    ]);
    execute format('drop function if exists %1$I.fusion_demander(uuid, uuid, uuid, text, boolean, text), %1$I.fusion_decider(uuid, uuid, text, text, boolean, text), %1$I.fiche_manques(uuid), %1$I.fiche_identite(uuid)', s);
    execute format('alter table %I.product_merges drop constraint if exists fusion_deux_personnes, drop column if exists request_id, drop column if exists requested_by', s);
    execute format('drop table if exists %I.product_merge_requests', s);
  end loop;
end $do$;

select pg_temp.remettre('public.catalogue_fiche_referentiels()', array[
      ['elsif v_list is null then new.grade_na := false;
    elsif v_req and not (new.grade_na and v_exempt) then
      perform public.geg_refus(format(''Grade %sobligatoire pour cette famille de produits%s.'', public.geg_grade_prefixe(v_list), case when v_exempt then '', ou choisissez « Non applicable »'' else '''' end), jsonb_build_object(''code'', ''grade''));
    end if;',
       'elsif v_req then perform public.geg_refus(format(''Grade %sobligatoire pour cette famille de produits.'', public.geg_grade_prefixe(v_list)), jsonb_build_object(''code'', ''grade'')); end if;'],
      ['new.grade := public.geg_grade_prefixe(v_list) || b.name; new.grade_na := false;',
       'new.grade := public.geg_grade_prefixe(v_list) || b.name;'],
      ['v_list := sc.grade_list; v_req := sc.grade_required; v_exempt := sc.grade_exempt; end if;',
       'v_list := sc.grade_list; v_req := sc.grade_required; end if;'],
      ['v_list := c.grade_list; v_req := c.grade_required; v_exempt := c.grade_exempt;',
       'v_list := c.grade_list; v_req := c.grade_required;'],
      ['(new.category_id, new.subcategory_id, new.grade, new.grade_na, v_type) is distinct from (old.category_id, old.subcategory_id, old.grade, old.grade_na, coalesce(old.product_type, ''storable''))',
       '(new.category_id, new.subcategory_id, new.grade, v_type) is distinct from (old.category_id, old.subcategory_id, old.grade, coalesce(old.product_type, ''storable''))'],
      ['v_req boolean; v_exempt boolean; v_type text',
       'v_req boolean; v_type text']
    ]);
select pg_temp.remettre('public.catalogue_regles_categorie()', array[
      ['    if ''discount'' = any (new.product_types) and cardinality(new.product_types) > 1 and (tg_op = ''INSERT'' or new.product_types is distinct from old.product_types) then
      perform public.geg_refus(''Une catégorie de remises ne reçoit que des remises : elle reste sans gestion de stock.'');
    end if;
    if new.sub_required and (tg_op',
       '    if new.sub_required and (tg_op'],
      ['if new.grade_list is null then new.grade_required := false; end if;
  if not new.grade_required then new.grade_exempt := false; end if;',
       'if new.grade_list is null then new.grade_required := false; end if;']
    ]);

do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('update %I.product_categories set product_types = product_types || array[''discount''] where cle = public.geg_cle_libelle(''Autre'') and parent_id is null and merged_into is null and not ''discount'' = any (product_types)', s);
    execute format('update %I.product_categories set is_active = false where cle = public.geg_cle_libelle(''Remises'') and parent_id is null and merged_into is null', s);
    execute format('update %1$I.product_categories set grade_required = false where parent_id in (select id from %1$I.product_categories where cle = public.geg_cle_libelle(''Lubrifiants'') and parent_id is null)', s);
    execute format('update %I.product_categories set name = ''Huiles d''''engrenages'' where cle = public.geg_cle_libelle(''Huiles d''''engrenages industrielles'') and merged_into is null', s);
    execute format('update %I.product_categories set name = ''Huiles de transmission'' where cle = public.geg_cle_libelle(''Huiles de transmission automobile'') and merged_into is null', s);
    execute format('alter table %I.product_categories drop column if exists grade_exempt', s);
    execute format('alter table %I.products drop column if exists grade_na', s);
  end loop;
end $do$;
drop function if exists public.catalogue_demande_fusion_figee();
update public.permission_catalog set label = 'Catalogue : fusionner deux fiches en double' where key = 'catalogue.fusion';
notify pgrst, 'reload schema';
