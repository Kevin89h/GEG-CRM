-- PROD_16 : paramétrage du dépôt de Kankan (existence physique confirmée par GEG le 04/12/2026).
-- À exécuter en production UNIQUEMENT sur autorisation finale de GEG, APRÈS les migrations du chantier stock.
-- Idempotent : ne crée le dépôt que s'il n'existe pas. Aucun stock n'est créé : le stock réel de Kankan entrera
-- par réception d'achat, transfert depuis un autre dépôt ou inventaire d'ouverture validé (AR-3).
begin;
do $$
declare v uuid;
begin
  select id into v from geg_guinee.warehouses where lower(name) in ('depot kankan', 'dépôt kankan', 'kankan');
  if v is null then
    insert into geg_guinee.warehouses (name, city, kind, is_active) values ('Depot Kankan', 'Kankan', 'physical', true) returning id into v;
    raise notice 'Dépôt de Kankan créé : %', v;
  else
    update geg_guinee.warehouses set is_active = true, kind = 'physical' where id = v and (not is_active or kind <> 'physical');
    raise notice 'Dépôt de Kankan déjà présent : %', v;
  end if;
end $$;
select id, name, city, kind, is_active from geg_guinee.warehouses where name = 'Depot Kankan';
commit;
