-- =================================================================================================================
-- Chantier stock (décisions GEG du 03/12/2026) — 2/3 : opérations de stock, CUMP, système documentaire commun
-- =================================================================================================================
-- AR-3  : inventaire en sessions (comptage à l'aveugle, écarts, recomptage, justification, validation par un Admin
--         distinct de la personne qui a saisi, ajustement à la validation seulement, PV).
-- AR-4  : consommation interne (bon de sortie interne).
-- AR-5 / D-A : retour client (bon état → stock disponible ; endommagé → emplacement isolé), retour fournisseur,
--         mise au rebut ; validation Admin ; avoirs typés plafonnés (annulation ≤ reste à livrer, retour ≤ livré).
-- AR-6  : CUMP par produit et par société ; coût de chaque entrée conservé (devise, taux, provisoire/définitif) ;
--         sorties valorisées au CUMP ; historique pour la valorisation à une date ; aucun coût historique inventé.
-- AR-12 / AR-15 : registre commun des documents (numéro, validation, justificatif signé, clôture), sans effet stock.
-- Retour arrière : supabase/rollback/20261204130000_chantier_stock_operations_rollback.sql
-- =================================================================================================================

do $$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    -- ---------------------------------------------------------------- AR-15 / AR-12 : registre commun des documents
    execute format($t$
      create table if not exists %1$I.stock_documents (
        id uuid primary key default gen_random_uuid(),
        doc_type text not null check (doc_type in ('BC', 'BL', 'BR', 'BT', 'INV', 'BSI', 'BRC', 'BRF', 'PVR')),
        source_id uuid not null,
        number text,
        signature_required boolean not null default true,
        status text not null default 'a_signer' check (status in ('a_signer', 'cloture', 'sans_signature')),
        responsible_user uuid,
        validated_by uuid, validated_at timestamptz not null default now(),
        proof_expected_from timestamptz,          -- départ du délai J+1 (ex. : réception pour un transfert)
        proof_path text, proof_name text, proof_uploaded_by uuid, proof_uploaded_at timestamptz,
        last_reminder_at timestamptz,
        unique (doc_type, source_id))$t$, s);
    execute format('create index if not exists stock_documents_a_signer on %I.stock_documents(status, proof_expected_from) where status = ''a_signer''', s);

    -- ---------------------------------------------------------------- AR-3 : inventaires
    execute format($t$
      create table if not exists %1$I.inventory_sessions (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        warehouse_id uuid not null references %1$I.warehouses(id),
        kind text not null default 'mensuel' check (kind in ('mensuel', 'intermediaire')),
        period text,                                   -- AAAA-MM pour un inventaire mensuel
        scope text not null default 'complet' check (scope in ('complet', 'partiel')),
        status text not null default 'comptage' check (status in ('comptage', 'a_valider', 'valide', 'annule')),
        notes text,
        created_by uuid, created_at timestamptz not null default now(),
        submitted_by uuid, submitted_at timestamptz,
        validated_by uuid, validated_at timestamptz,
        cancelled_by uuid, cancelled_at timestamptz)$t$, s);
    execute format($t$
      create table if not exists %1$I.inventory_counts (
        id uuid primary key default gen_random_uuid(),
        session_id uuid not null references %1$I.inventory_sessions(id) on delete cascade,
        product_id uuid not null references %1$I.products(id),
        counted numeric check (counted is null or counted >= 0),
        recount numeric check (recount is null or recount >= 0),
        theoretical numeric,                           -- figé à la soumission (jamais montré avant le comptage)
        justification text,
        counted_by uuid, counted_at timestamptz,
        unique (session_id, product_id))$t$, s);

    -- ---------------------------------------------------------------- AR-4 : consommation interne
    execute format($t$
      create table if not exists %1$I.internal_consumptions (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        warehouse_id uuid not null references %1$I.warehouses(id),
        reason text not null,
        beneficiary_type text not null check (beneficiary_type in ('vehicule', 'equipement', 'service')),
        beneficiary text not null,
        responsible_user uuid not null,
        status text not null default 'brouillon' check (status in ('brouillon', 'valide', 'annule')),
        created_by uuid, created_at timestamptz not null default now(),
        validated_by uuid, validated_at timestamptz)$t$, s);
    execute format($t$
      create table if not exists %1$I.internal_consumption_lines (
        id uuid primary key default gen_random_uuid(),
        consumption_id uuid not null references %1$I.internal_consumptions(id) on delete cascade,
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        unit_cost numeric)$t$, s);

    -- ---------------------------------------------------------------- AR-5 / D-A : retours clients
    execute format($t$
      create table if not exists %1$I.customer_returns (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        invoice_id uuid not null references %1$I.invoices(id),
        warehouse_id uuid not null references %1$I.warehouses(id),
        reason text not null,
        credit_note_id uuid references %1$I.invoices(id),  -- avoir éventuel, jamais créé automatiquement
        status text not null default 'brouillon' check (status in ('brouillon', 'valide', 'annule')),
        created_by uuid, created_at timestamptz not null default now(),
        validated_by uuid, validated_at timestamptz)$t$, s);
    execute format($t$
      create table if not exists %1$I.customer_return_lines (
        id uuid primary key default gen_random_uuid(),
        return_id uuid not null references %1$I.customer_returns(id) on delete cascade,
        invoice_line_id uuid not null references %1$I.invoice_lines(id),
        delivery_note_line_id uuid not null references %1$I.delivery_note_lines(id),
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        condition text not null check (condition in ('bon', 'endommage')),
        notes text)$t$, s);

    -- ---------------------------------------------------------------- AR-5 : retours fournisseurs
    execute format($t$
      create table if not exists %1$I.supplier_returns (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        order_id uuid not null references %1$I.purchase_orders(id),
        warehouse_id uuid not null references %1$I.warehouses(id),
        reason text not null,
        status text not null default 'brouillon' check (status in ('brouillon', 'valide', 'annule')),
        credit_status text not null default 'attendu' check (credit_status in ('attendu', 'recu', 'sans_objet')),
        supplier_credit_ref text,
        created_by uuid, created_at timestamptz not null default now(),
        validated_by uuid, validated_at timestamptz)$t$, s);
    execute format($t$
      create table if not exists %1$I.supplier_return_lines (
        id uuid primary key default gen_random_uuid(),
        return_id uuid not null references %1$I.supplier_returns(id) on delete cascade,
        reception_line_id uuid not null references %1$I.purchase_reception_lines(id),
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        unit_cost numeric)$t$, s);

    -- ---------------------------------------------------------------- AR-5 : mise au rebut
    execute format($t$
      create table if not exists %1$I.stock_scraps (
        id uuid primary key default gen_random_uuid(),
        number text unique,
        warehouse_id uuid not null references %1$I.warehouses(id),
        reason text not null,
        justification text not null,
        attachments jsonb not null default '[]'::jsonb,
        status text not null default 'brouillon' check (status in ('brouillon', 'valide', 'annule')),
        created_by uuid, created_at timestamptz not null default now(),
        validated_by uuid, validated_at timestamptz)$t$, s);
    execute format($t$
      create table if not exists %1$I.stock_scrap_lines (
        id uuid primary key default gen_random_uuid(),
        scrap_id uuid not null references %1$I.stock_scraps(id) on delete cascade,
        product_id uuid not null references %1$I.products(id),
        quantity numeric not null check (quantity > 0),
        unit_cost numeric)$t$, s);

    -- ---------------------------------------------------------------- AR-6 : CUMP
    execute format('alter table %I.purchase_orders add column if not exists costs_final boolean not null default false', s);
    execute format('alter table %I.purchase_reception_lines add column if not exists cost_unit numeric', s);           -- devise de la société
    execute format('alter table %I.purchase_reception_lines add column if not exists cost_currency text', s);          -- devise d'origine
    execute format('alter table %I.purchase_reception_lines add column if not exists cost_unit_original numeric', s);
    execute format('alter table %I.purchase_reception_lines add column if not exists exchange_rate numeric', s);
    execute format('alter table %I.purchase_reception_lines add column if not exists cost_provisional boolean not null default true', s);
    execute format('alter table %I.stock_moves add column if not exists unit_cost numeric', s);
    execute format($t$
      create table if not exists %1$I.stock_valuation (
        product_id uuid primary key references %1$I.products(id),
        quantity numeric not null default 0,         -- quantité détenue par la société (dépôts, isolé, en transit)
        quantity_valued numeric not null default 0,  -- part dont le coût est connu
        unit_cost numeric,                           -- CUMP, devise de la société
        updated_at timestamptz not null default now())$t$, s);
    execute format($t$
      create table if not exists %1$I.stock_cost_history (
        id bigserial primary key,
        product_id uuid not null references %1$I.products(id),
        at timestamptz not null default now(),
        event text not null check (event in ('entree', 'sortie', 'correction', 'initialisation')),
        doc_type text, doc_id uuid, move_id uuid,
        quantity numeric not null default 0,
        unit_cost numeric,                       -- coût de l'entrée ou de la sortie (devise de la société)
        original_currency text, original_unit_cost numeric, exchange_rate numeric, provisional boolean,
        qty_before numeric, valued_before numeric, cump_before numeric,
        qty_after numeric, valued_after numeric, cump_after numeric,
        user_id uuid, note text)$t$, s);
    execute format('create index if not exists stock_cost_history_produit on %I.stock_cost_history(product_id, at)', s);

    -- AR-6 : l'écran de création d'achat enregistre l'assurance comme frais (type « assurance ») ; la contrainte le
    -- refusait (commande CIF créée sans ses frais). Le type est accepté ; il reste exclu du coût d'approche.
    execute format('alter table %I.purchase_costs drop constraint if exists purchase_costs_type_check', s);
    execute format($t$alter table %I.purchase_costs add constraint purchase_costs_type_check check (type = any (array['transport_maritime', 'transport_routier',
      'douane', 'tva_avance', 'transport_entrepot', 'dechargement', 'autre', 'assurance'])) not valid$t$, s);

    -- ---------------------------------------------------------------- AR-14 : seuils (colonnes ; règles en 3/3)
    execute format('alter table %I.products add column if not exists min_stock numeric', s);
    execute format('alter table %I.products add column if not exists min_stock_alert boolean not null default true', s);

    -- Droits d'accès : lecture et écriture par le serveur uniquement (l'API contrôle les permissions)
    foreach t in array array['stock_documents', 'inventory_sessions', 'inventory_counts', 'internal_consumptions', 'internal_consumption_lines',
                             'customer_returns', 'customer_return_lines', 'supplier_returns', 'supplier_return_lines', 'stock_scraps',
                             'stock_scrap_lines', 'stock_valuation', 'stock_cost_history'] loop
      execute format('alter table %I.%I enable row level security', s, t);
      execute format('revoke all on %I.%I from anon, authenticated', s, t);
      execute format('grant select, insert, update, delete on %I.%I to service_role', s, t);
    end loop;
    execute format('grant usage on sequence %I.stock_cost_history_id_seq to service_role', s);

    -- AR-6 : point de départ du CUMP = quantités détenues aujourd'hui (tous dépôts et emplacements), NON valorisées :
    -- aucun coût historique n'est inventé ; la valorisation initiale est saisie et justifiée par un Admin (cump_initialiser).
    execute format($q$insert into %1$I.stock_valuation (product_id, quantity, quantity_valued, unit_cost)
                      select product_id, sum(quantity), 0, null from %1$I.stock_levels where product_id is not null group by product_id
                      on conflict (product_id) do nothing$q$, s);
  end loop;
end $$;

-- -----------------------------------------------------------------------------------------------------------------
-- Fonctions (une copie par société)
-- -----------------------------------------------------------------------------------------------------------------
do $do$
declare s text; f text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop

    -- Emplacement « isolé » d'un dépôt (créé à la première marchandise endommagée)
    execute format($f$
      create or replace function %1$I.emplacement_isole(p_wh uuid) returns uuid
      language plpgsql set search_path = %1$I, public as $b$
      declare v uuid; v_name text;
      begin
        select id into v from warehouses where parent_id = p_wh and kind = 'isolated' limit 1;
        if v is null then
          select name into v_name from warehouses where id = p_wh;
          insert into warehouses (name, is_active, kind, parent_id) values (v_name || ' — marchandises isolées', true, 'isolated', p_wh) returning id into v;
        end if;
        return v;
      end $b$ $f$, s);

    -- AR-12 / AR-15 : inscription d'un document officiel au registre (après validation de l'opération)
    execute format($f$
      create or replace function %1$I.document_enregistrer(p_type text, p_source uuid, p_number text, p_user uuid, p_responsible uuid,
                                                          p_signature boolean default true, p_expected_from timestamptz default now()) returns uuid
      language plpgsql set search_path = %1$I, public as $b$
      declare v uuid;
      begin
        insert into stock_documents (doc_type, source_id, number, signature_required, status, responsible_user, validated_by, proof_expected_from)
        values (p_type, p_source, p_number, p_signature, case when p_signature then 'a_signer' else 'sans_signature' end,
                coalesce(p_responsible, p_user), p_user, p_expected_from)
        on conflict (doc_type, source_id) do update set number = coalesce(stock_documents.number, excluded.number)
        returning id into v;
        return v;
      end $b$ $f$, s);

    -- AR-12 : ajout du justificatif signé ; clôture documentaire ; aucun mouvement de stock
    execute format($f$
      create or replace function %1$I.justificatif_ajouter(p_doc uuid, p_path text, p_name text, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record;
      begin
        select * into v from stock_documents where id = p_doc for update;
        if not found then perform public.geg_refus('Document introuvable'); end if;
        if not v.signature_required then perform public.geg_refus('Ce document ne demande pas de justificatif signé'); end if;
        if v.status = 'cloture' then perform public.geg_refus('Justificatif déjà joint : document clôturé. Rien n''a été fait.', jsonb_build_object('code', 'deja_cloture')); end if;
        if btrim(coalesce(p_path, '')) = '' then perform public.geg_refus('Fichier manquant'); end if;
        update stock_documents set proof_path = p_path, proof_name = p_name, proof_uploaded_by = p_user, proof_uploaded_at = now(), status = 'cloture'
        where id = p_doc;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s);

    -- AR-6 : taux de change applicable (devise → devise de la société) à une date ; null si inconnu (jamais inventé)
    execute format($f$
      create or replace function %1$I.taux_vers_societe(p_currency text, p_date date) returns numeric
      language sql stable set search_path = %1$I, public as $b$
        select case when upper(coalesce(p_currency, '')) = upper(coalesce((select currency from public.companies where schema_name = %2$L), 'GNF')) then 1::numeric
          else (select r.rate from exchange_rates r
                where upper(r.from_currency) = upper(p_currency)
                  and upper(r.to_currency) = upper(coalesce((select currency from public.companies where schema_name = %2$L), 'GNF'))
                  and r.effective_date <= coalesce(p_date, current_date)
                order by r.effective_date desc limit 1) end
      $b$ $f$, s, s);

    -- AR-6 : coût d'approche unitaire d'une ligne de commande, même règle que l'écran d'achat existant :
    -- FOB remisé + frais de la commande (purchase_costs, où le fret est déjà enregistré) au prorata de la valeur FOB,
    -- ASSURANCE EXCLUE (position du comptable, compte 625500) et TVA avancée exclue (récupérable, pas un coût).
    -- Chaque frais est converti depuis sa propre devise ; un taux manquant rend le coût inconnu (jamais inventé).
    -- Retour : {company: coût unitaire devise société, original: coût unitaire devise commande, rate, currency}
    execute format($f$
      create or replace function %1$I.cout_approche(p_line uuid, p_date date) returns jsonb
      language plpgsql stable set search_path = %1$I, public as $b$
      declare l record; v_tot numeric; v_rate numeric; v_costs numeric := 0; c record; v_r numeric; v_unit numeric;
      begin
        select pl.quantity, pl.fob_unit_price, pl.order_id, o.global_discount_pct, o.currency into l
        from purchase_order_lines pl join purchase_orders o on o.id = pl.order_id where pl.id = p_line;
        if not found then return null; end if;
        select sum(quantity * fob_unit_price) into v_tot from purchase_order_lines where order_id = l.order_id;
        v_rate := taux_vers_societe(l.currency, p_date);
        for c in select amount, coalesce(currency, l.currency) cur from purchase_costs
                 where order_id = l.order_id and coalesce(type, '') not in ('assurance', 'tva_avance') loop
          v_r := taux_vers_societe(c.cur, p_date);
          if v_r is null then v_costs := null; exit; end if;
          v_costs := v_costs + c.amount * v_r;
        end loop;
        if v_rate is null or v_costs is null then
          return jsonb_build_object('company', null, 'original', null, 'rate', v_rate, 'currency', l.currency);
        end if;
        v_unit := l.fob_unit_price * (1 - coalesce(l.global_discount_pct, 0) / 100) * v_rate
                  + case when coalesce(v_tot, 0) > 0 then l.fob_unit_price * v_costs / v_tot else 0 end;
        return jsonb_build_object('company', v_unit, 'original', case when v_rate > 0 then v_unit / v_rate end, 'rate', v_rate, 'currency', l.currency);
      end $b$ $f$, s);

    -- AR-6 : CUMP — appliqué à chaque mouvement (déclencheur sur stock_moves)
    execute format($f$
      create or replace function %1$I.cump_appliquer(p_move uuid) returns void
      language plpgsql set search_path = %1$I, public as $b$
      declare m record; v record; v_sign int; v_cost numeric; v_q numeric; v_qv numeric; v_cump numeric; v_out_valued numeric;
              v_rl record; v_event text; v_rate numeric; v_orig numeric; v_cur text; v_prov boolean;
      begin
        select * into m from stock_moves where id = p_move;
        -- les transferts entre dépôts ne changent ni la quantité détenue ni sa valeur
        if m.type = 'transfer' then return; end if;
        v_sign := case when m.type in ('in') then 1 when m.type = 'adjustment' then case when m.direction = '-' then -1 else 1 end else -1 end;
        insert into stock_valuation (product_id) values (m.product_id) on conflict do nothing;
        select * into v from stock_valuation where product_id = m.product_id for update;
        v_q := v.quantity; v_qv := v.quantity_valued; v_cump := v.unit_cost;
        if v_sign > 0 then
          v_event := 'entree';
          -- coût de l'entrée : réception = coût d'approche converti ; autre entrée = CUMP courant (aucun coût inventé)
          if m.doc_type = 'reception' then
            select * into v_rl from purchase_reception_lines where id = m.doc_line_id;
            v_cost := v_rl.cost_unit; v_cur := v_rl.cost_currency; v_orig := v_rl.cost_unit_original; v_rate := v_rl.exchange_rate; v_prov := v_rl.cost_provisional;
          elsif m.doc_type in ('customer_return', 'inventory') then   -- entrée manuelle : non valorisée (valorisation initiale validée par un Admin)
            v_cost := v_cump;
          end if;
          if v_cost is not null then
            v_cump := case when v_qv + m.quantity > 0 then (coalesce(v_cump, 0) * v_qv + v_cost * m.quantity) / (v_qv + m.quantity) else v_cost end;
            v_qv := v_qv + m.quantity;
          end if;
          v_q := v_q + m.quantity;
        else
          v_event := 'sortie';
          v_cost := v_cump;
          v_out_valued := case when v_q > 0 then least(v_qv, m.quantity * v_qv / v_q) else 0 end;
          v_q := greatest(v_q - m.quantity, 0); v_qv := greatest(v_qv - v_out_valued, 0);
          if v_qv = 0 and v_q = 0 then null; end if;
        end if;
        update stock_moves set unit_cost = v_cost where id = m.id;
        insert into stock_cost_history (product_id, at, event, doc_type, doc_id, move_id, quantity, unit_cost, original_currency, original_unit_cost,
                                        exchange_rate, provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id)
        values (m.product_id, m.created_at, v_event, m.doc_type, m.doc_id, m.id, m.quantity * v_sign, v_cost, v_cur, v_orig, v_rate, v_prov,
                v.quantity, v.quantity_valued, v.unit_cost, v_q, v_qv, v_cump, m.user_id);
        update stock_valuation set quantity = v_q, quantity_valued = v_qv, unit_cost = v_cump, updated_at = now() where product_id = m.product_id;
      end $b$ $f$, s);

    -- AR-6 : sortie de valeur sans mouvement de dépôt (marchandise perdue en transit, écart validé par un Admin)
    execute format($f$
      create or replace function %1$I.cump_sortie_hors_depot(p_product uuid, p_qty numeric, p_doc_type text, p_doc_id uuid, p_user uuid, p_note text) returns void
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; v_out numeric; v_q numeric; v_qv numeric;
      begin
        if coalesce(p_qty, 0) <= 0 then return; end if;
        insert into stock_valuation (product_id) values (p_product) on conflict do nothing;
        select * into v from stock_valuation where product_id = p_product for update;
        v_out := case when v.quantity > 0 then least(v.quantity_valued, p_qty * v.quantity_valued / v.quantity) else 0 end;
        v_q := greatest(v.quantity - p_qty, 0); v_qv := greatest(v.quantity_valued - v_out, 0);
        insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
        values (p_product, 'sortie', p_doc_type, p_doc_id, -p_qty, v.unit_cost, v.quantity, v.quantity_valued, v.unit_cost, v_q, v_qv, v.unit_cost, p_user, p_note);
        update stock_valuation set quantity = v_q, quantity_valued = v_qv, updated_at = now() where product_id = p_product;
      end $b$ $f$, s);

    -- AR-6 : valorisation initiale validée (stock existant sans coût connu) — Admin, justification obligatoire
    execute format($f$
      create or replace function %1$I.cump_initialiser(p_product uuid, p_unit_cost numeric, p_note text, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; v_unval numeric; v_new numeric;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valeur_corriger', 'Seul un Admin ou un Super admin peut valider une valorisation');
        if p_unit_cost is null or p_unit_cost < 0 then perform public.geg_refus('Coût unitaire invalide'); end if;
        if btrim(coalesce(p_note, '')) = '' then perform public.geg_refus('Indiquez le justificatif de la valorisation initiale'); end if;
        insert into stock_valuation (product_id) values (p_product) on conflict do nothing;
        select * into v from stock_valuation where product_id = p_product for update;
        v_unval := v.quantity - v.quantity_valued;
        if v_unval <= 0 then perform public.geg_refus('Tout le stock de ce produit est déjà valorisé'); end if;
        v_new := (coalesce(v.unit_cost, 0) * v.quantity_valued + p_unit_cost * v_unval) / v.quantity;
        insert into stock_cost_history (product_id, event, quantity, unit_cost, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
        values (p_product, 'initialisation', v_unval, p_unit_cost, v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity, v_new, p_user, btrim(p_note));
        update stock_valuation set quantity_valued = quantity, unit_cost = v_new, updated_at = now() where product_id = p_product;
        return jsonb_build_object('ok', true, 'cump', v_new);
      end $b$ $f$, s, s);

    -- AR-6 : coûts définitifs d'une commande — correction tracée du CUMP pour la quantité encore détenue
    execute format($f$
      create or replace function %1$I.cump_couts_definitifs(p_order uuid, p_user uuid, p_note text) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare r record; v record; v_new_unit numeric; v_rate numeric; v_delta numeric; v_qty numeric; v_cump numeric; n int := 0; v_o record; v_c jsonb;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.valeur_corriger', 'Seul un Admin ou un Super admin peut rendre les coûts définitifs');
        select * into v_o from purchase_orders where id = p_order for update;
        if not found then perform public.geg_refus('Commande introuvable'); end if;
        if v_o.costs_final then perform public.geg_refus('Les coûts de cette commande sont déjà définitifs'); end if;
        for r in select rl.*, pr.received_at from purchase_reception_lines rl join purchase_receptions pr on pr.id = rl.reception_id
                 where pr.order_id = p_order and rl.product_id is not null order by rl.created_at loop
          v_c := cout_approche(r.order_line_id, r.received_at::date);
          v_rate := (v_c ->> 'rate')::numeric; v_new_unit := (v_c ->> 'company')::numeric;
          if v_new_unit is null then
            perform public.geg_refus('Taux de change manquant (devise de la commande ou d''un frais) : saisissez-le avant de rendre les coûts définitifs.');
          end if;
          if r.cost_unit is null then
            -- quantité reçue sans coût connu à la réception : elle est valorisée maintenant (si encore détenue)
            select * into v from stock_valuation where product_id = r.product_id for update;
            v_qty := least(r.quantity, greatest(v.quantity - v.quantity_valued, 0));
            if v_qty > 0 then
              v_cump := (coalesce(v.unit_cost, 0) * v.quantity_valued + v_new_unit * v_qty) / (v.quantity_valued + v_qty);
              insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate,
                                              provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
              values (r.product_id, 'correction', 'reception', r.reception_id, v_qty, v_new_unit, v_o.currency, (v_c ->> 'original')::numeric, v_rate,
                      false, v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued + v_qty, v_cump, p_user,
                      coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (coût inconnu à la réception)');
              update stock_valuation set quantity_valued = quantity_valued + v_qty, unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
              n := n + 1;
            end if;
          elsif v_new_unit <> r.cost_unit then
            select * into v from stock_valuation where product_id = r.product_id for update;
            v_qty := least(r.quantity, coalesce(v.quantity_valued, 0));
            v_delta := (v_new_unit - r.cost_unit) * v_qty;
            v_cump := case when coalesce(v.quantity_valued, 0) > 0 then (coalesce(v.unit_cost, 0) * v.quantity_valued + v_delta) / v.quantity_valued else v.unit_cost end;
            insert into stock_cost_history (product_id, event, doc_type, doc_id, quantity, unit_cost, original_currency, original_unit_cost, exchange_rate,
                                            provisional, qty_before, valued_before, cump_before, qty_after, valued_after, cump_after, user_id, note)
            values (r.product_id, 'correction', 'reception', r.reception_id, v_qty, v_new_unit, v_o.currency, (v_c ->> 'original')::numeric, v_rate,
                    false, v.quantity, v.quantity_valued, v.unit_cost, v.quantity, v.quantity_valued, v_cump, p_user,
                    coalesce(nullif(btrim(p_note), ''), 'Coûts définitifs') || ' (ancien coût ' || trim_scale(r.cost_unit) || ')');
            update stock_valuation set unit_cost = v_cump, updated_at = now() where product_id = r.product_id;
            n := n + 1;
          end if;
          update purchase_reception_lines set cost_unit = v_new_unit, cost_unit_original = (v_c ->> 'original')::numeric, exchange_rate = v_rate, cost_provisional = false where id = r.id;
        end loop;
        update purchase_orders set costs_final = true where id = p_order;
        return jsonb_build_object('ok', true, 'corrections', n);
      end $b$ $f$, s, s);

    -- AR-3 : ouverture d'une session d'inventaire (Manager et plus). Les lignes à compter sont proposées sans quantité.
    execute format($f$
      create or replace function %1$I.inventaire_ouvrir(p_wh uuid, p_kind text, p_scope text, p_products uuid[], p_user uuid, p_notes text default null) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v uuid; v_ok boolean; v_period text := to_char(current_date, 'YYYY-MM');
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.inventaire', 'Vos permissions ne permettent pas de saisir un inventaire');
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = p_wh;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        if p_kind not in ('mensuel', 'intermediaire') or p_scope not in ('complet', 'partiel') then perform public.geg_refus('Type d''inventaire invalide'); end if;
        if p_scope = 'partiel' and coalesce(array_length(p_products, 1), 0) = 0 then perform public.geg_refus('Choisissez les produits à compter'); end if;
        perform pg_advisory_xact_lock(hashtextextended(%2$L || ':inventaire:' || p_wh::text, 0));
        if exists (select 1 from inventory_sessions where warehouse_id = p_wh and status in ('comptage', 'a_valider')) then
          perform public.geg_refus('Un inventaire de ce dépôt est déjà en cours : terminez-le ou annulez-le d''abord.');
        end if;
        insert into inventory_sessions (warehouse_id, kind, period, scope, created_by, notes)
        values (p_wh, p_kind, case when p_kind = 'mensuel' then v_period end, p_scope, p_user, nullif(btrim(p_notes), '')) returning id into v;
        insert into inventory_counts (session_id, product_id)
        select v, p.id from products p
        where coalesce(p.product_type, 'storable') in ('storable', 'consumable') and coalesce(p.is_active, true)
          and (p_scope = 'complet' and (exists (select 1 from stock_levels sl where sl.product_id = p.id and sl.warehouse_id = p_wh and sl.quantity <> 0))
               or (p_scope = 'partiel' and p.id = any (p_products)));
        return jsonb_build_object('ok', true, 'session_id', v);
      end $b$ $f$, s, s);

    -- AR-3 : soumission du comptage (à l'aveugle) ; le théorique est figé à cet instant pour afficher les écarts
    execute format($f$
      create or replace function %1$I.inventaire_soumettre(p_session uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; n int;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.inventaire', 'Vos permissions ne permettent pas de saisir un inventaire');
        select * into v from inventory_sessions where id = p_session for update;
        if not found or v.status <> 'comptage' then perform public.geg_refus('Cet inventaire n''est pas en cours de comptage'); end if;
        select count(*) into n from inventory_counts where session_id = p_session and counted is null;
        if n > 0 then perform public.geg_refus(format('%%s produit(s) sans quantité comptée', n)); end if;
        update inventory_counts c set theoretical = coalesce((select quantity from stock_levels sl where sl.product_id = c.product_id and sl.warehouse_id = v.warehouse_id), 0)
        where session_id = p_session;
        update inventory_sessions set status = 'a_valider', submitted_by = p_user, submitted_at = now() where id = p_session;
        return jsonb_build_object('ok', true);
      end $b$ $f$, s, s);

    -- AR-3 : validation par un Admin DISTINCT de la personne qui a saisi ; ajustement seulement maintenant ; PV
    execute format($f$
      create or replace function %1$I.inventaire_valider_session(p_session uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; c record; v_cur numeric; v_final numeric; v_num text; n int := 0;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.inventaire_valider', 'Seul un Admin ou un Super admin peut valider un inventaire');
        select * into v from inventory_sessions where id = p_session for update;
        if not found or v.status <> 'a_valider' then perform public.geg_refus('Cet inventaire n''est pas à valider'); end if;
        if p_user = v.created_by or p_user = v.submitted_by or exists (select 1 from inventory_counts where session_id = p_session and counted_by = p_user) then
          perform public.geg_refus('La validation doit être faite par une autre personne que celle qui a saisi l''inventaire.');
        end if;
        if exists (select 1 from inventory_counts where session_id = p_session and coalesce(recount, counted) <> theoretical and btrim(coalesce(justification, '')) = '') then
          perform public.geg_refus('Justifiez chaque écart avant la validation (recomptage et motif).');
        end if;
        v_num := numero_suivant('INV');
        for c in select * from inventory_counts where session_id = p_session order by product_id loop
          v_cur := stock_verrouiller(c.product_id, v.warehouse_id);
          v_final := coalesce(c.recount, c.counted);
          if v_cur <> c.theoretical then
            perform public.geg_refus(format('Le stock de %%s a bougé depuis le comptage (%%s → %%s) : recomptez avant de valider.',
              geg_libelle_produit(c.product_id), geg_qte(c.theoretical), geg_qte(v_cur)), jsonb_build_object('code', 'inventaire_perime'));
          end if;
          if v_final <> v_cur then
            perform stock_fixer(c.product_id, v.warehouse_id, v_final);
            insert into stock_moves (type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
            values ('adjustment', c.product_id, case when v_final < v_cur then v.warehouse_id end, case when v_final > v_cur then v.warehouse_id end,
                    abs(v_final - v_cur), v_num, 'Inventaire : ' || geg_qte(v_cur) || ' → ' || geg_qte(v_final) || coalesce(' — ' || c.justification, ''),
                    p_user, 'inventory', p_session, c.id, 'inventaire', case when v_final > v_cur then '+' else '-' end);
            n := n + 1;
          end if;
        end loop;
        update inventory_sessions set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_session;
        perform document_enregistrer('INV', p_session, v_num, p_user, v.submitted_by);
        return jsonb_build_object('ok', true, 'number', v_num, 'ajustements', n);
      end $b$ $f$, s, s);

    -- AR-4 : validation d'une consommation interne (sortie, bon de sortie interne, valorisation au CUMP)
    execute format($f$
      create or replace function %1$I.consommation_valider(p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; l record; v_q numeric; v_num text; v_ok boolean; v_short jsonb := '[]'::jsonb; v_wh text;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.mouvement_manuel', 'Vos permissions ne permettent pas d''enregistrer une consommation interne');
        select * into v from internal_consumptions where id = p_id for update;
        if not found or v.status <> 'brouillon' then perform public.geg_refus('Cette consommation n''est plus en brouillon. Rien n''a été fait.', jsonb_build_object('code', 'deja_valide')); end if;
        if btrim(v.reason) = '' or btrim(v.beneficiary) = '' then perform public.geg_refus('Motif et bénéficiaire obligatoires'); end if;
        select name, coalesce(is_active, false) and kind = 'physical' into v_wh, v_ok from warehouses where id = v.warehouse_id;
        if not coalesce(v_ok, false) then perform public.geg_refus('Dépôt inactif ou non physique'); end if;
        if not exists (select 1 from internal_consumption_lines where consumption_id = p_id) then perform public.geg_refus('Aucun produit'); end if;
        for l in select product_id, sum(quantity) q from internal_consumption_lines where consumption_id = p_id group by 1 order by 1 loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          if v_q < l.q then v_short := v_short || jsonb_build_object('product', geg_libelle_produit(l.product_id), 'warehouse', v_wh, 'available', v_q, 'requested', l.q); end if;
        end loop;
        if jsonb_array_length(v_short) > 0 then perform public.geg_refus('Stock insuffisant : rien n''est sorti.', jsonb_build_object('shortages', v_short)); end if;
        v_num := numero_suivant('BSI');
        for l in select * from internal_consumption_lines where consumption_id = p_id order by product_id loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          perform stock_fixer(l.product_id, v.warehouse_id, v_q - l.quantity);
          insert into stock_moves (type, product_id, from_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('out', l.product_id, v.warehouse_id, l.quantity, v_num, 'Consommation interne : ' || v.beneficiary, p_user, 'internal_consumption', p_id, l.id, v.reason, '-');
          update internal_consumption_lines set unit_cost = (select unit_cost from stock_moves where doc_type = 'internal_consumption' and doc_line_id = l.id) where id = l.id;
        end loop;
        update internal_consumptions set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_id;
        perform document_enregistrer('BSI', p_id, v_num, p_user, v.responsible_user);
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);

    -- AR-5 / D-A : validation d'un retour client par un Admin (plafonné au livré, protégé contre les doubles retours)
    execute format($f$
      create or replace function %1$I.retour_client_valider(p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; l record; v_inv record; v_deliv numeric; v_done numeric; v_bl numeric; v_bl_done numeric; v_target uuid; v_q numeric; v_num text; v_ok boolean;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.retour_valider', 'Seul un Admin ou un Super admin peut valider un retour');
        select * into v from customer_returns where id = p_id for update;
        if not found or v.status <> 'brouillon' then perform public.geg_refus('Ce retour n''est plus en brouillon. Rien n''a été fait.', jsonb_build_object('code', 'deja_valide')); end if;
        select * into v_inv from invoices where id = v.invoice_id for update;   -- deux retours simultanés de la même facture : l'un attend l'autre
        if v_inv.status not in ('sent', 'partial', 'paid') then perform public.geg_refus('La facture d''origine doit être émise'); end if;
        select coalesce(is_active, false) and kind = 'physical' into v_ok from warehouses where id = v.warehouse_id;
        if not coalesce(v_ok, false) then perform public.geg_refus('Choisissez un dépôt physique actif'); end if;
        if not exists (select 1 from customer_return_lines where return_id = p_id) then perform public.geg_refus('Aucune ligne'); end if;
        for l in select * from customer_return_lines where return_id = p_id loop
          if (select invoice_id from invoice_lines where id = l.invoice_line_id) <> v.invoice_id then perform public.geg_refus('Ligne d''une autre facture'); end if;
          if (select product_id from delivery_note_lines where id = l.delivery_note_line_id) is distinct from l.product_id
             or (select product_id from invoice_lines where id = l.invoice_line_id) is distinct from l.product_id then
            perform public.geg_refus('Le produit retourné doit être celui de la ligne livrée et facturée');
          end if;
          if not exists (select 1 from delivery_note_lines dl join delivery_notes d on d.id = dl.delivery_note_id
                         where dl.id = l.delivery_note_line_id and d.status = 'delivered'
                           and (d.invoice_id = v.invoice_id or (d.invoice_id is null and d.order_id = v_inv.order_id))) then
            perform public.geg_refus('Le bon de livraison indiqué n''a pas livré cette facture');
          end if;
          select delivered into v_deliv from invoice_line_delivery where invoice_line_id = l.invoice_line_id;
          select coalesce(sum(rl.quantity), 0) into v_done from customer_return_lines rl join customer_returns r on r.id = rl.return_id
            where rl.invoice_line_id = l.invoice_line_id and r.status = 'valide';
          if v_done + (select sum(quantity) from customer_return_lines where return_id = p_id and invoice_line_id = l.invoice_line_id) > coalesce(v_deliv, 0) then
            perform public.geg_refus(format('%%s : retour supérieur à la quantité livrée (livré %%s, déjà retourné %%s).',
              geg_libelle_produit(l.product_id), geg_qte(v_deliv), geg_qte(v_done)));
          end if;
          select quantity into v_bl from delivery_note_lines where id = l.delivery_note_line_id;
          select coalesce(sum(rl.quantity), 0) into v_bl_done from customer_return_lines rl join customer_returns r on r.id = rl.return_id
            where rl.delivery_note_line_id = l.delivery_note_line_id and r.status = 'valide';
          if v_bl_done + (select sum(quantity) from customer_return_lines where return_id = p_id and delivery_note_line_id = l.delivery_note_line_id) > v_bl then
            perform public.geg_refus(format('%%s : retour supérieur à la quantité de ce bon de livraison.', geg_libelle_produit(l.product_id)));
          end if;
        end loop;
        v_num := numero_suivant('BRC');
        for l in select * from customer_return_lines where return_id = p_id order by product_id loop
          v_target := case when l.condition = 'bon' then v.warehouse_id else emplacement_isole(v.warehouse_id) end;
          v_q := stock_verrouiller(l.product_id, v_target);
          perform stock_fixer(l.product_id, v_target, v_q + l.quantity);
          insert into stock_moves (type, product_id, to_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('in', l.product_id, v_target, l.quantity, v_num, 'Retour client ' || coalesce(v_inv.number, '') || case when l.condition = 'endommage' then ' (endommagé, isolé)' else '' end,
                  p_user, 'customer_return', p_id, l.id, v.reason, '+');
        end loop;
        update customer_returns set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_id;
        perform document_enregistrer('BRC', p_id, v_num, p_user, v.created_by);
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);

    -- AR-5 : retour fournisseur (sortie au départ effectif = validation par un Admin), plafonné au reçu
    execute format($f$
      create or replace function %1$I.retour_fournisseur_valider(p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; l record; v_recv numeric; v_done numeric; v_q numeric; v_num text; v_short jsonb := '[]'::jsonb;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.retour_valider', 'Seul un Admin ou un Super admin peut valider un retour fournisseur');
        select * into v from supplier_returns where id = p_id for update;
        if not found or v.status <> 'brouillon' then perform public.geg_refus('Ce retour n''est plus en brouillon. Rien n''a été fait.', jsonb_build_object('code', 'deja_valide')); end if;
        perform 1 from purchase_orders where id = v.order_id for update;
        if not exists (select 1 from supplier_return_lines where return_id = p_id) then perform public.geg_refus('Aucune ligne'); end if;
        for l in select rl.*, prl.quantity as recv_q, prl.product_id as recv_p, pr.order_id as recv_order from supplier_return_lines rl
                 join purchase_reception_lines prl on prl.id = rl.reception_line_id join purchase_receptions pr on pr.id = prl.reception_id where rl.return_id = p_id loop
          if l.recv_order <> v.order_id or l.recv_p is distinct from l.product_id then perform public.geg_refus('La ligne retournée doit venir d''une réception de cette commande'); end if;
          select coalesce(sum(x.quantity), 0) into v_done from supplier_return_lines x join supplier_returns r on r.id = x.return_id
            where x.reception_line_id = l.reception_line_id and r.status = 'valide';
          if v_done + (select sum(quantity) from supplier_return_lines where return_id = p_id and reception_line_id = l.reception_line_id) > l.recv_q then
            perform public.geg_refus(format('%%s : retour supérieur à la quantité reçue (reçu %%s, déjà retourné %%s).', geg_libelle_produit(l.product_id), geg_qte(l.recv_q), geg_qte(v_done)));
          end if;
        end loop;
        for l in select product_id, sum(quantity) q from supplier_return_lines where return_id = p_id group by 1 order by 1 loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          if v_q < l.q then v_short := v_short || jsonb_build_object('product', geg_libelle_produit(l.product_id), 'available', v_q, 'requested', l.q); end if;
        end loop;
        if jsonb_array_length(v_short) > 0 then perform public.geg_refus('Stock insuffisant dans le dépôt choisi : rien n''est sorti.', jsonb_build_object('shortages', v_short)); end if;
        v_num := numero_suivant('BRF');
        for l in select * from supplier_return_lines where return_id = p_id order by product_id loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          perform stock_fixer(l.product_id, v.warehouse_id, v_q - l.quantity);
          insert into stock_moves (type, product_id, from_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('out', l.product_id, v.warehouse_id, l.quantity, v_num, 'Retour fournisseur', p_user, 'supplier_return', p_id, l.id, v.reason, '-');
          update supplier_return_lines set unit_cost = (select unit_cost from stock_moves where doc_type = 'supplier_return' and doc_line_id = l.id) where id = l.id;
        end loop;
        update supplier_returns set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_id;
        perform document_enregistrer('BRF', p_id, v_num, p_user, v.created_by);
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);

    -- AR-5 : mise au rebut (sortie définitive, PV) — Admin, motif et justificatifs obligatoires
    execute format($f$
      create or replace function %1$I.rebut_valider(p_id uuid, p_user uuid) returns jsonb
      language plpgsql set search_path = %1$I, public as $b$
      declare v record; l record; v_q numeric; v_num text; v_short jsonb := '[]'::jsonb;
      begin
        perform public.geg_exiger_droit(p_user, %2$L, 'stock.retour_valider', 'Seul un Admin ou un Super admin peut valider une mise au rebut');
        select * into v from stock_scraps where id = p_id for update;
        if not found or v.status <> 'brouillon' then perform public.geg_refus('Cette mise au rebut n''est plus en brouillon. Rien n''a été fait.', jsonb_build_object('code', 'deja_valide')); end if;
        if btrim(v.reason) = '' or btrim(v.justification) = '' then perform public.geg_refus('Motif et justification obligatoires'); end if;
        if jsonb_array_length(v.attachments) = 0 then perform public.geg_refus('Joignez au moins un justificatif (photo, constat)'); end if;
        for l in select product_id, sum(quantity) q from stock_scrap_lines where scrap_id = p_id group by 1 order by 1 loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          if v_q < l.q then v_short := v_short || jsonb_build_object('product', geg_libelle_produit(l.product_id), 'available', v_q, 'requested', l.q); end if;
        end loop;
        if jsonb_array_length(v_short) > 0 then perform public.geg_refus('Stock insuffisant : rien n''est sorti.', jsonb_build_object('shortages', v_short)); end if;
        if not exists (select 1 from stock_scrap_lines where scrap_id = p_id) then perform public.geg_refus('Aucun produit'); end if;
        v_num := numero_suivant('PVR');
        for l in select * from stock_scrap_lines where scrap_id = p_id order by product_id loop
          v_q := stock_verrouiller(l.product_id, v.warehouse_id);
          perform stock_fixer(l.product_id, v.warehouse_id, v_q - l.quantity);
          insert into stock_moves (type, product_id, from_warehouse_id, quantity, reference, notes, user_id, doc_type, doc_id, doc_line_id, reason, direction)
          values ('destroyed', l.product_id, v.warehouse_id, l.quantity, v_num, 'Mise au rebut', p_user, 'scrap', p_id, l.id, v.reason, '-');
          update stock_scrap_lines set unit_cost = (select unit_cost from stock_moves where doc_type = 'scrap' and doc_line_id = l.id) where id = l.id;
        end loop;
        update stock_scraps set status = 'valide', validated_by = p_user, validated_at = now(), number = v_num where id = p_id;
        perform document_enregistrer('PVR', p_id, v_num, p_user, v.created_by);
        return jsonb_build_object('ok', true, 'number', v_num);
      end $b$ $f$, s, s);

    foreach f in array array['emplacement_isole(uuid)', 'document_enregistrer(text,uuid,text,uuid,uuid,boolean,timestamptz)',
                              'justificatif_ajouter(uuid,text,text,uuid)', 'taux_vers_societe(text,date)', 'cout_approche(uuid,date)',
                              'cump_appliquer(uuid)', 'cump_sortie_hors_depot(uuid,numeric,text,uuid,uuid,text)','cump_initialiser(uuid,numeric,text,uuid)', 'cump_couts_definitifs(uuid,uuid,text)',
                              'inventaire_ouvrir(uuid,text,text,uuid[],uuid,text)', 'inventaire_soumettre(uuid,uuid)', 'inventaire_valider_session(uuid,uuid)',
                              'consommation_valider(uuid,uuid)', 'retour_client_valider(uuid,uuid)', 'retour_fournisseur_valider(uuid,uuid)', 'rebut_valider(uuid,uuid)'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated', s, f);
      execute format('grant execute on function %I.%s to service_role', s, f);
    end loop;
  end loop;
end $do$;

-- -----------------------------------------------------------------------------------------------------------------
-- Déclencheurs
-- -----------------------------------------------------------------------------------------------------------------
-- AR-6 : chaque mouvement met à jour le CUMP ; une réception reçoit d'abord son coût (devise, taux, provisoire)
create or replace function public.stock_cump_mouvement() returns trigger
language plpgsql as $$
begin
  execute format('select %I.cump_appliquer($1)', tg_table_schema) using new.id;
  return null;
end $$;

create or replace function public.stock_cout_reception() returns trigger
language plpgsql as $$
declare v_cur text; v_date date; v_c jsonb;
begin
  if new.order_line_id is null or new.cost_unit is not null then return new; end if;
  execute format('select o.currency, coalesce(pr.received_at, now())::date from %1$I.purchase_receptions pr join %1$I.purchase_orders o on o.id = pr.order_id where pr.id = $1', tg_table_schema)
    into v_cur, v_date using new.reception_id;
  execute format('select %I.cout_approche($1, $2)', tg_table_schema) into v_c using new.order_line_id, v_date;
  new.cost_currency := v_cur;
  new.cost_unit_original := (v_c ->> 'original')::numeric;
  new.exchange_rate := (v_c ->> 'rate')::numeric;
  new.cost_unit := (v_c ->> 'company')::numeric;  -- taux inconnu : non valorisé, jamais inventé
  new.cost_provisional := true;
  return new;
end $$;

-- D-A : avoirs typés et plafonnés ; facture émise d'origine obligatoire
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

-- AR-12 / AR-15 : un BL livré et une réception sont inscrits au registre des documents (justificatif signé attendu)
create or replace function public.stock_documents_auto() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'delivery_notes' then
    if new.status = 'delivered' and old.status is distinct from 'delivered' then
      execute format('select %I.document_enregistrer(''BL'', $1, $2, $3, $3)', tg_table_schema) using new.id, new.number, new.user_id;
    end if;
  elsif tg_table_name = 'purchase_receptions' then
    execute format('select %I.document_enregistrer(''BR'', $1, $2, $3, $3)', tg_table_schema) using new.id, new.number, new.user_id;
  elsif tg_table_name = 'stock_transfers' then
    -- bon de transfert : édité au départ, justificatif signé attendu à partir de la réception
    if new.status = 'in_transit' and old.status = 'draft' then
      execute format('select %I.document_enregistrer(''BT'', $1, $2, $3, $3, true, ''infinity''::timestamptz)', tg_table_schema) using new.id, new.number, new.sent_by;
    elsif new.status in ('received', 'gap_pending', 'partially_received') and old.status = 'in_transit' then
      execute format('update %I.stock_documents set proof_expected_from = now() where doc_type = ''BT'' and source_id = $1 and proof_expected_from = ''infinity''', tg_table_schema) using new.id;
    end if;
    -- AR-6 : l'écart validé (envoyé − reçu) sort de la valeur du stock de la société
    if new.status = 'closed' and old.status = 'gap_pending' then
      execute format($q$select %1$I.cump_sortie_hors_depot(l.product_id, coalesce(l.qty_sent, 0) - coalesce(l.qty_received, 0), 'transfer_gap', $1, $2, 'Écart de transfert validé')
                        from %1$I.stock_transfer_lines l where l.transfer_id = $1 and coalesce(l.qty_sent, 0) > coalesce(l.qty_received, 0)$q$, tg_table_schema)
        using new.id, new.gap_validated_by;
    end if;
  end if;
  return null;
end $$;

-- AR-15 : un document validé (opération) n'est plus modifiable ; les lignes non plus
create or replace function public.stock_operations_figees() returns trigger
language plpgsql as $$
declare v_status text; v_parent text; v_fk text;
begin
  if tg_table_name in ('internal_consumptions', 'customer_returns', 'supplier_returns', 'stock_scraps') then
    if tg_op = 'DELETE' then
      if old.status <> 'brouillon' then perform public.geg_refus('Document validé : il ne peut pas être supprimé (corriger par une opération tracée).'); end if;
      return old;
    end if;
    if old.status = 'valide' then
      -- seuls le suivi de l'avoir fournisseur et le lien vers l'avoir client restent modifiables
      if (to_jsonb(new) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') is distinct from (to_jsonb(old) - 'credit_status' - 'supplier_credit_ref' - 'credit_note_id') then
        perform public.geg_refus('Document validé : il n''est plus modifiable (corriger par une opération tracée).');
      end if;
    end if;
    return new;
  else
    v_parent := case tg_table_name when 'internal_consumption_lines' then 'internal_consumptions' when 'customer_return_lines' then 'customer_returns'
                                   when 'supplier_return_lines' then 'supplier_returns' when 'stock_scrap_lines' then 'stock_scraps' end;
    v_fk := case tg_table_name when 'internal_consumption_lines' then 'consumption_id' when 'customer_return_lines' then 'return_id'
                               when 'supplier_return_lines' then 'return_id' when 'stock_scrap_lines' then 'scrap_id' end;
    execute format('select status from %I.%I where id = $1::uuid', tg_table_schema, v_parent) into v_status
      using (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> v_fk;
    if v_status = 'valide' then
      -- le coût unitaire est renseigné par le moteur au moment même de la validation
      if tg_op = 'UPDATE' and (to_jsonb(new) - 'unit_cost') = (to_jsonb(old) - 'unit_cost') then return new; end if;
      perform public.geg_refus('Document validé : ses lignes ne sont plus modifiables.');
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
end $$;

do $$
declare s text; t text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    execute format('drop trigger if exists stock_cump_mouvement on %I.stock_moves', s);
    execute format('create trigger stock_cump_mouvement after insert on %I.stock_moves for each row execute function public.stock_cump_mouvement()', s);
    execute format('drop trigger if exists stock_cout_reception on %I.purchase_reception_lines', s);
    execute format('create trigger stock_cout_reception before insert on %I.purchase_reception_lines for each row execute function public.stock_cout_reception()', s);
    execute format('drop trigger if exists stock_regles_avoirs on %I.invoices', s);
    execute format('create trigger stock_regles_avoirs before update of status on %I.invoices for each row execute function public.stock_regles_avoirs()', s);
    execute format('drop trigger if exists stock_documents_auto on %I.delivery_notes', s);
    execute format('create trigger stock_documents_auto after update of status on %I.delivery_notes for each row execute function public.stock_documents_auto()', s);
    execute format('drop trigger if exists stock_documents_auto on %I.purchase_receptions', s);
    execute format('create trigger stock_documents_auto after insert on %I.purchase_receptions for each row execute function public.stock_documents_auto()', s);
    execute format('drop trigger if exists stock_documents_auto on %I.stock_transfers', s);
    execute format('create trigger stock_documents_auto after update of status on %I.stock_transfers for each row execute function public.stock_documents_auto()', s);
    foreach t in array array['internal_consumptions', 'customer_returns', 'supplier_returns', 'stock_scraps',
                             'internal_consumption_lines', 'customer_return_lines', 'supplier_return_lines', 'stock_scrap_lines'] loop
      execute format('drop trigger if exists stock_operations_figees on %I.%I', s, t);
      execute format('create trigger stock_operations_figees before update or delete on %I.%I for each row execute function public.stock_operations_figees()', s, t);
    end loop;
    -- lignes ajoutées à un document validé
    foreach t in array array['internal_consumption_lines', 'customer_return_lines', 'supplier_return_lines', 'stock_scrap_lines'] loop
      execute format('drop trigger if exists stock_operations_figees_ins on %I.%I', s, t);
      execute format('create trigger stock_operations_figees_ins before insert on %I.%I for each row execute function public.stock_operations_figees()', s, t);
    end loop;
  end loop;
end $$;

-- AR-3 : l'ancien inventaire direct (ajustement immédiat, sans valideur distinct) est fermé dans la base
do $do$
declare s text;
begin
  foreach s in array array['geg_guinee', 'geg_singapore'] loop
    if to_regprocedure(s || '.inventaire_valider(jsonb,uuid,text)') is not null then
      execute format('revoke execute on function %I.inventaire_valider(jsonb, uuid, text) from service_role, public', s);
    end if;
  end loop;
end $do$;

-- -----------------------------------------------------------------------------------------------------------------
-- AR-9 : permissions des nouvelles opérations (les validations sont réservées aux Admins et Super admins)
-- -----------------------------------------------------------------------------------------------------------------
insert into public.permission_catalog (key, module, label, sort, sensitive, customizable, grantable_to_sales_rep) values
  ('stock.inventaire_valider', 'Stock', 'Stock : valider un inventaire', 534, false, false, false),
  ('stock.retour_valider', 'Stock', 'Stock : valider un retour ou une mise au rebut', 535, false, false, false),
  ('stock.valeur_corriger', 'Stock', 'Stock : valider une valorisation (CUMP initial, coûts définitifs)', 536, true, false, false),
  ('stock.retour_saisir', 'Stock', 'Stock : préparer un retour ou une mise au rebut', 537, false, true, false)
on conflict (key) do update set module = excluded.module, label = excluded.label, sort = excluded.sort, customizable = excluded.customizable, grantable_to_sales_rep = excluded.grantable_to_sales_rep;
insert into public.role_permissions (role, permission_key) values
  ('admin', 'stock.inventaire_valider'), ('super_admin', 'stock.inventaire_valider'),
  ('admin', 'stock.retour_valider'), ('super_admin', 'stock.retour_valider'),
  ('admin', 'stock.valeur_corriger'), ('super_admin', 'stock.valeur_corriger'),
  ('manager', 'stock.retour_saisir'), ('admin', 'stock.retour_saisir'), ('super_admin', 'stock.retour_saisir')
on conflict do nothing;
