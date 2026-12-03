-- =================================================================================================================
-- Retour arrière de 20261204130000_chantier_stock_operations (chantier stock 2/3)
-- =================================================================================================================
-- À exécuter AVANT le retour arrière de 20261204120000 (1/3), après la sauvegarde complète de la base.
-- Principes : aucune donnée métier supprimée. Les documents déjà validés (inventaires, bons de sortie, retours,
-- PV de rebut, registre des justificatifs, historique des coûts) sont conservés ; seules les tables vides sont
-- supprimées. Les mouvements de stock déjà écrits restent dans l'historique (ils sont exacts).
-- Conservés volontairement : colonnes ajoutées (coût des réceptions, seuils), et le type de frais « assurance »
-- (correctif d'un refus d'enregistrement préexistant sur les commandes CIF).
-- =================================================================================================================
begin;

-- 1. Déclencheurs
do $do$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_cump_mouvement on %I.stock_moves', s);
    execute format('drop trigger if exists stock_cout_reception on %I.purchase_reception_lines', s);
    execute format('drop trigger if exists stock_regles_avoirs on %I.invoices', s);
    execute format('drop trigger if exists stock_documents_auto on %I.delivery_notes', s);
    execute format('drop trigger if exists stock_documents_auto on %I.purchase_receptions', s);
    if to_regclass(s || '.stock_transfers') is not null then
      execute format('drop trigger if exists stock_documents_auto on %I.stock_transfers', s);
    end if;
    foreach t in array array['internal_consumptions', 'customer_returns', 'supplier_returns', 'stock_scraps',
                             'internal_consumption_lines', 'customer_return_lines', 'supplier_return_lines', 'stock_scrap_lines'] loop
      if to_regclass(s || '.' || t) is not null then
        execute format('drop trigger if exists stock_operations_figees on %I.%I', s, t);
        execute format('drop trigger if exists stock_operations_figees_ins on %I.%I', s, t);
      end if;
    end loop;
  end loop;
end $do$;
drop function if exists public.stock_cump_mouvement();
drop function if exists public.stock_cout_reception();
drop function if exists public.stock_regles_avoirs();
drop function if exists public.stock_documents_auto();
drop function if exists public.stock_operations_figees();

-- 2. Fonctions par société
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach f in array array['emplacement_isole(uuid)', 'document_enregistrer(text,uuid,text,uuid,uuid,boolean,timestamptz)',
                              'justificatif_ajouter(uuid,text,text,uuid)', 'taux_vers_societe(text,date)', 'cout_approche(uuid,date)',
                              'cump_appliquer(uuid)', 'cump_sortie_hors_depot(uuid,numeric,text,uuid,uuid,text)',
                              'cump_initialiser(uuid,numeric,text,uuid)', 'cump_couts_definitifs(uuid,uuid,text)',
                              'inventaire_ouvrir(uuid,text,text,uuid[],uuid,text)', 'inventaire_soumettre(uuid,uuid)', 'inventaire_valider_session(uuid,uuid)',
                              'consommation_valider(uuid,uuid)', 'retour_client_valider(uuid,uuid)', 'retour_fournisseur_valider(uuid,uuid)', 'rebut_valider(uuid,uuid)'] loop
      execute format('drop function if exists %I.%s', s, f);
    end loop;
  end loop;
end $do$;

-- 3. Tables : supprimées seulement si vides (lignes avant en-têtes)
do $do$
declare s text; t text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    foreach t in array array['inventory_counts', 'inventory_sessions', 'internal_consumption_lines', 'internal_consumptions',
                             'customer_return_lines', 'customer_returns', 'supplier_return_lines', 'supplier_returns',
                             'stock_scrap_lines', 'stock_scraps', 'stock_documents', 'stock_cost_history', 'stock_valuation'] loop
      if to_regclass(s || '.' || t) is not null then
        execute format('select count(*) from %I.%I', s, t) into n;
        if n = 0 then execute format('drop table %I.%I', s, t);
        else raise notice '%.% : % ligne(s) conservée(s) pour l''historique', s, t, n; end if;
      end if;
    end loop;
  end loop;
end $do$;

-- 3 bis. Ancien inventaire direct : rouvert
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    if to_regprocedure(s || '.inventaire_valider(jsonb,uuid,text)') is not null then
      execute format('grant execute on function %I.inventaire_valider(jsonb, uuid, text) to service_role', s);
    end if;
  end loop;
end $do$;

-- 4. Permissions ajoutées
delete from public.user_permission_overrides where permission_key in ('stock.inventaire_valider', 'stock.retour_valider', 'stock.valeur_corriger', 'stock.retour_saisir');
delete from public.role_permissions where permission_key in ('stock.inventaire_valider', 'stock.retour_valider', 'stock.valeur_corriger', 'stock.retour_saisir');
delete from public.permission_catalog where key in ('stock.inventaire_valider', 'stock.retour_valider', 'stock.valeur_corriger', 'stock.retour_saisir');

notify pgrst, 'reload schema';
commit;
