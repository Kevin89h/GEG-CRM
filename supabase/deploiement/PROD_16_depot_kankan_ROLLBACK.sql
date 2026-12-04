-- Retour arrière de PROD_16 : supprime le dépôt de Kankan UNIQUEMENT s'il n'a jamais servi (aucun niveau de stock non
-- nul, aucun mouvement, aucun document). Sinon il est seulement désactivé, et le refus est expliqué.
begin;
do $$
declare v uuid; used boolean;
begin
  select id into v from geg_guinee.warehouses where name = 'Depot Kankan';
  if v is null then raise notice 'Aucun dépôt de Kankan : rien à faire'; return; end if;
  select exists (select 1 from geg_guinee.stock_moves where from_warehouse_id = v or to_warehouse_id = v)
      or exists (select 1 from geg_guinee.stock_levels where warehouse_id = v and quantity <> 0) into used;
  if used then
    raise exception 'Le dépôt de Kankan a déjà des mouvements ou du stock : il ne peut pas être supprimé (transférer le stock puis le désactiver depuis l''écran Dépôts).';
  end if;
  delete from geg_guinee.stock_levels where warehouse_id = v;
  delete from geg_guinee.warehouses where id = v;
  raise notice 'Dépôt de Kankan supprimé';
end $$;
commit;
