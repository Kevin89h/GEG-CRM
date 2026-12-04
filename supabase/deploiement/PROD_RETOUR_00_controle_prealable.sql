-- CONTRÔLE PRÉALABLE AU RETOUR ARRIÈRE — LECTURE SEULE (aucune écriture). À exécuter AVANT toute décision de retour.
-- Il dit si le retour arrière peut être exécuté tout de suite, et sinon ce qu'il faut faire d'abord.
--  1. Transferts en cours de route : le retour arrière du chantier les REFUSE (l'ancienne version ne connaît pas le
--     transit). Il faut les réceptionner à l'arrivée physique (ou réceptionner le reçu et faire valider l'écart).
--     Un transfert parti ne peut pas être annulé : seule l'arrivée le termine.
--  2. Dépôt de Kankan : s'il a servi, il est conservé (PROD_16_ROLLBACK ne bloque plus).
--  3. Volume de documents créés depuis la mise en production : ils sont conservés par le retour arrière ; leur nombre
--     mesure ce qu'une restauration de la sauvegarde (dernier recours) ferait perdre.
begin transaction read only;
with t as (
  select 'geg_guinee' societe, number, status, created_at::date::text depuis from geg_guinee.stock_transfers where status in ('in_transit', 'partially_received', 'gap_pending')
  union all
  select 'geg_singapore', number, status, created_at::date::text from geg_singapore.stock_transfers where status in ('in_transit', 'partially_received', 'gap_pending')
)
select '1. Transferts en cours de route' controle, count(*)::text resultat,
       case when count(*) = 0 then 'OK' else 'À TERMINER AVANT LE RETOUR : ' || string_agg(societe || ' ' || coalesce(number, '?') || ' (' || status || ', depuis le ' || depuis || ')', ' ; ') end decision
from t
union all
select '2. Dépôt de Kankan', coalesce((select case when exists (select 1 from geg_guinee.stock_moves m where m.from_warehouse_id = w.id or m.to_warehouse_id = w.id)
                                       or exists (select 1 from geg_guinee.stock_levels l where l.warehouse_id = w.id and l.quantity <> 0)
                                     then 'utilisé' else 'jamais utilisé' end
                               from geg_guinee.warehouses w where w.name = 'Depot Kankan'), 'absent'),
       'OK (supprimé s''il n''a jamais servi, sinon conservé avec son stock)'
union all
select '3. Documents de stock depuis la mise en production', (select count(*)::text from geg_guinee.stock_documents) || ' Guinée / ' || (select count(*)::text from geg_singapore.stock_documents) || ' Singapour',
       'Conservés par le retour arrière ; perdus seulement en cas de restauration de la sauvegarde'
union all
select '4. Mouvements de stock depuis la mise en production', (select count(*)::text from geg_guinee.stock_moves where doc_type is not null) || ' Guinée',
       'Conservés (stock et historique inchangés par le retour arrière)';
rollback;
