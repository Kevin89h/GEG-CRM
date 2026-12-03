-- =================================================================================================================
-- Retour arrière de 20261204140000_chantier_stock_alertes (chantier stock 3/3)
-- =================================================================================================================
-- À exécuter EN PREMIER (avant 2/3 puis 1/3), après la sauvegarde complète de la base.
-- Les alertes de doublon déjà tracées sont conservées si la table n'est pas vide. Les notifications envoyées restent.
-- =================================================================================================================
begin;

do $do$
declare s text; f text; n int;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_regles_doublons on %I.invoices', s);
    execute format('drop trigger if exists stock_regles_doublons on %I.sales_orders', s);
    execute format('drop view if exists %I.stock_alertes_seuil', s);
    foreach f in array array['doublons_detecter(text,uuid)', 'doublon_signaler(text,uuid,uuid)', 'doublon_approuver(text,uuid,uuid,text)',
                              'geg_destinataires(text[])', 'seuils_notifier()', 'justificatifs_relancer()', 'fiche_stock(uuid,uuid,date,date)'] loop
      execute format('drop function if exists %I.%s', s, f);
    end loop;
    if to_regclass(s || '.duplicate_alerts') is not null then
      execute format('select count(*) from %I.duplicate_alerts', s) into n;
      if n = 0 then execute format('drop table %I.duplicate_alerts', s);
      else raise notice '%.duplicate_alerts : % alerte(s) conservée(s) pour l''historique', s, n; end if;
    end if;
  end loop;
end $do$;
drop function if exists public.stock_regles_doublons();

delete from public.user_permission_overrides where permission_key in ('ventes.doublon_valider', 'stock.seuils');
delete from public.role_permissions where permission_key in ('ventes.doublon_valider', 'stock.seuils');
delete from public.permission_catalog where key in ('ventes.doublon_valider', 'stock.seuils');
-- état d'avant : ces deux droits pouvaient être accordés individuellement à un Commercial
update public.permission_catalog set grantable_to_sales_rep = true where key in ('stock.valeur', 'produits.prix_achat');

-- espace des justificatifs : supprimé seulement s'il est vide (les documents signés sont des pièces probantes)
delete from storage.buckets b where b.id = 'stock-justificatifs' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);

notify pgrst, 'reload schema';
commit;
