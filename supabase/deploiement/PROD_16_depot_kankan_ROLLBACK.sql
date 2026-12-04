-- Retour arrière de PROD_16 : PREMIER script de la chaîne de retour arrière.
-- 1. Il refuse d'emblée s'il reste un transfert en cours de route (l'ancienne version ne connaît pas le transit), pour
--    qu'aucun retour arrière ne s'arrête à mi-chemin : réceptionner d'abord (voir PROD_RETOUR_00_controle_prealable).
-- 2. Il supprime le dépôt de Kankan UNIQUEMENT s'il n'a jamais servi (aucun niveau de stock non nul, aucun mouvement).
--    S'il a servi, il est CONSERVÉ tel quel, actif, avec son stock et son historique : c'est un dépôt physique réel, que
--    l'ancienne version du CRM sait afficher. Ce cas ne bloque pas la suite du retour arrière.
begin;
do $$
declare v uuid; used boolean; n int; s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    if to_regclass(s || '.stock_transfers') is not null then
      execute format($q$select count(*) from %I.stock_transfers where status in ('in_transit', 'partially_received', 'gap_pending')$q$, s) into n;
      if n > 0 then
        raise exception '% : % transfert(s) en cours de route. Réceptionnez-les ou validez leurs écarts avant le retour arrière (rien n''a été modifié).', s, n;
      end if;
    end if;
  end loop;

  select id into v from geg_guinee.warehouses where name = 'Depot Kankan';
  if v is null then raise notice 'Aucun dépôt de Kankan : rien à faire'; return; end if;
  select exists (select 1 from geg_guinee.stock_moves where from_warehouse_id = v or to_warehouse_id = v)
      or exists (select 1 from geg_guinee.stock_levels where warehouse_id = v and quantity <> 0) into used;
  if used then
    raise notice 'Dépôt de Kankan CONSERVÉ (il a déjà du stock ou des mouvements) : actif, stock et historique inchangés.';
    return;
  end if;
  delete from geg_guinee.stock_levels where warehouse_id = v;
  delete from geg_guinee.warehouses where id = v;
  raise notice 'Dépôt de Kankan supprimé (jamais utilisé)';
end $$;
commit;
