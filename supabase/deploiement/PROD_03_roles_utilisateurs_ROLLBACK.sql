-- Retour arrière de PROD_03 : remet les 11 comptes dans l'état de l'audit du 11/11/2026 (vérifié identique en
-- production le 04/12/2026, lecture seule). À exécuter AVANT les retours arrière des migrations de permissions
-- (20261107 → 20261104), puisque le rôle « super_admin » et la colonne is_blocked disparaissent avec elles.
-- Aucun autre compte n'est touché (notamment les comptes créés après le 11/11).
begin;
update public.profiles p set role = v.role
from (values
  ('coline@globalenergy.group', 'admin'), ('kevin@globalenergy.group', 'admin'),
  ('nils@globalenergy.group', 'admin'), ('gnfinance@globalenergy.group', 'admin'),
  ('benjamin@globalenergy.group', 'sales_rep'), ('sales.gn@globalenergy.group', 'sales_rep'), ('h.dacorogna@globalenergy.group', 'sales_rep')
) v(email, role), auth.users u
where u.id = p.id and u.email = v.email and p.role is distinct from v.role;

update public.profiles p set company_access = (select array_agg(id) from public.companies where schema_name = 'geg_guinee')
from auth.users u where u.id = p.id and u.email = 'h.dacorogna@globalenergy.group';

update public.profiles p set is_blocked = false, blocked_at = null
from auth.users u where u.id = p.id and u.email in ('h.dacorogna@essore.com', 'alkaboua@gmail.com');

select u.email, p.role, (select string_agg(c.schema_name, '+' order by c.schema_name) from public.companies c where c.id = any (p.company_access)) societes, p.is_blocked
from public.profiles p join auth.users u on u.id = p.id order by p.role, u.email;
commit;
