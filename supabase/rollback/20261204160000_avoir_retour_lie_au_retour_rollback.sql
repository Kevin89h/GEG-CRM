-- Retour arrière de 20261204160000 : remet la règle des avoirs de 20261204130000 (avoir de retour plafonné au livré seulement).
create or replace function public.stock_regles_avoirs() returns trigger
language plpgsql as $$
declare l record; v_orig record; v_rem numeric; v_deliv numeric; v_prev numeric; v_status text;
begin
  if coalesce(new.number, '') not like 'AVR-%' then return new; end if;
  if not (old.status = 'draft' and new.status in ('sent', 'partial', 'paid')) then return new; end if;
  if new.credit_kind is null or new.credit_of is null then
    perform public.geg_refus('Avoir : précisez son type (commercial, annulation de marchandise non livrée, retour) et la facture d''origine.');
  end if;
  execute format('select status from %I.invoices where id = $1 for update', tg_table_schema) into v_status using new.credit_of;
  if v_status not in ('sent', 'partial', 'paid') then perform public.geg_refus('Avoir : la facture d''origine doit être émise.'); end if;
  if new.credit_kind = 'commercial' then return new; end if;
  for l in execute format('select * from %I.invoice_lines where invoice_id = $1 and line_type <> ''comment''', tg_table_schema) using new.id loop
    if l.credit_of_line is null then perform public.geg_refus('Avoir : chaque ligne doit désigner la ligne de facture qu''elle corrige.'); end if;
    execute format('select invoice_id from %I.invoice_lines where id = $1', tg_table_schema) into v_orig using l.credit_of_line;
    if v_orig.invoice_id <> new.credit_of then perform public.geg_refus('Avoir : ligne d''une autre facture.'); end if;
    execute format('select remaining, delivered from %I.invoice_line_delivery where invoice_line_id = $1', tg_table_schema) into v_rem, v_deliv using l.credit_of_line;
    if new.credit_kind = 'annulation' and abs(l.quantity) > coalesce(v_rem, 0) then
      perform public.geg_refus(format('Avoir d''annulation : %s annulé(s) pour %s restant(s) à livrer. On ne peut annuler que ce qui n''a pas été livré.',
        trim_scale(abs(l.quantity)), trim_scale(coalesce(v_rem, 0))));
    end if;
    if new.credit_kind = 'retour' then
      execute format($q$select coalesce(sum(abs(cl.quantity)), 0) from %1$I.invoice_lines cl join %1$I.invoices c on c.id = cl.invoice_id
                        where cl.credit_of_line = $1 and c.credit_kind = 'retour' and c.status in ('sent', 'partial', 'paid') and c.id <> $2$q$, tg_table_schema)
        into v_prev using l.credit_of_line, new.id;
      if v_prev + abs(l.quantity) > coalesce(v_deliv, 0) then
        perform public.geg_refus(format('Avoir pour retour : %s au total pour %s livré(s). Pas d''avoir de retour au-delà du livré.',
          trim_scale(v_prev + abs(l.quantity)), trim_scale(coalesce(v_deliv, 0))));
      end if;
    end if;
  end loop;
  return new;
end $$;
