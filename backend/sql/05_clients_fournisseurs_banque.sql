-- Lot 5 : clients → projets → chantiers, compte fournisseur, banque (comptes, opérations, virements, rapprochement)

-- ---------------------------------------------------------------- Clients et projets
CREATE TABLE clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,                       -- CL-01
  nom text NOT NULL,
  type text NOT NULL DEFAULT 'prive' CHECK (type IN ('prive', 'public', 'particulier')),
  ice text, if_fiscal text, rc text,
  contact text, telephone text, email text, adresse text, ville text,
  delai_paiement_jours int NOT NULL DEFAULT 60 CHECK (delai_paiement_jours BETWEEN 0 AND 365),
  notes text,
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_client_ice ON clients (ice) WHERE ice IS NOT NULL;
CREATE INDEX ix_client_nom ON clients (lower(nom));

CREATE TABLE projets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,                       -- PR-01
  client_id uuid NOT NULL REFERENCES clients(id),
  nom text NOT NULL,
  description text,
  ville text,
  statut text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_preparation', 'en_cours', 'suspendu', 'termine')),
  date_debut date,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_projet_client ON projets (client_id);

ALTER TABLE chantiers ADD COLUMN projet_id uuid REFERENCES projets(id);
CREATE INDEX ix_chantier_projet ON chantiers (projet_id);

-- Reprise de l'existant : un client par maître d'ouvrage, un projet par chantier
DO $$
DECLARE r record; cid uuid; pid uuid; n int := 0; m int := 0;
BEGIN
  FOR r IN SELECT DISTINCT COALESCE(NULLIF(trim(maitre_ouvrage), ''), 'Client à renseigner') AS nom FROM chantiers LOOP
    n := n + 1;
    INSERT INTO clients (code, nom) VALUES ('CL-' || lpad(n::text, 2, '0'), r.nom);
  END LOOP;
  FOR r IN SELECT c.id, c.nom, c.ville, c.statut, c.date_debut, cl.id AS client_id FROM chantiers c
           JOIN clients cl ON cl.nom = COALESCE(NULLIF(trim(c.maitre_ouvrage), ''), 'Client à renseigner') ORDER BY c.code LOOP
    m := m + 1;
    INSERT INTO projets (code, client_id, nom, ville, statut, date_debut) VALUES ('PR-' || lpad(m::text, 2, '0'), r.client_id, r.nom, r.ville, r.statut, r.date_debut) RETURNING id INTO pid;
    UPDATE chantiers SET projet_id = pid WHERE id = r.id;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- Fournisseurs : lien direct des échéances
ALTER TABLE fournisseurs ADD COLUMN email text, ADD COLUMN contact text, ADD COLUMN ville text, ADD COLUMN rib text, ADD COLUMN notes text;
ALTER TABLE echeances ADD COLUMN fournisseur_id uuid REFERENCES fournisseurs(id);
UPDATE echeances e SET fournisseur_id = f.fournisseur_id FROM factures f WHERE f.echeance_id = e.id AND f.fournisseur_id IS NOT NULL;
CREATE INDEX ix_echeance_fournisseur ON echeances (fournisseur_id);

-- ---------------------------------------------------------------- Banque
CREATE TABLE comptes_bancaires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'banque' CHECK (type IN ('banque', 'caisse')),
  nom text NOT NULL,                               -- ex. Attijariwafa — compte courant ; Caisse siège
  banque text, agence text,
  rib text CHECK (rib IS NULL OR rib ~ '^[0-9]{24}$'),
  solde_initial numeric(14,2) NOT NULL DEFAULT 0,
  date_solde_initial date NOT NULL DEFAULT current_date,
  principal boolean NOT NULL DEFAULT false,
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_compte_principal ON comptes_bancaires ((true)) WHERE principal;

CREATE TABLE operations_bancaires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  compte_id uuid NOT NULL REFERENCES comptes_bancaires(id),
  date_operation date NOT NULL,
  date_valeur date,
  sens text NOT NULL CHECK (sens IN ('credit', 'debit')),    -- crédit = entrée, débit = sortie
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  nature text NOT NULL CHECK (nature IN ('encaissement_client', 'reglement_fournisseur', 'paie', 'frais_bancaires', 'agios', 'virement_interne',
                                         'apport', 'emprunt', 'remboursement_emprunt', 'impots', 'cnss', 'caution', 'autre_entree', 'autre_sortie')),
  libelle text NOT NULL,
  mode text,                                       -- chèque, virement, traite, espèces, prélèvement…
  reference text,                                  -- n° de chèque, de traite, de virement
  tiers text,
  client_id uuid REFERENCES clients(id),
  fournisseur_id uuid REFERENCES fournisseurs(id),
  chantier_id uuid REFERENCES chantiers(id),
  echeance_id uuid REFERENCES echeances(id),
  virement_id uuid,                                -- les deux jambes d'un virement entre comptes
  rapproche boolean NOT NULL DEFAULT false,        -- vue sur le relevé de la banque
  rapproche_le date,
  releve text,                                     -- référence du relevé (ex. relevé n° 11/2026)
  annulee boolean NOT NULL DEFAULT false,
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_op_compte ON operations_bancaires (compte_id, date_operation);
CREATE INDEX ix_op_echeance ON operations_bancaires (echeance_id);
CREATE INDEX ix_op_client ON operations_bancaires (client_id);
CREATE INDEX ix_op_fournisseur ON operations_bancaires (fournisseur_id);
ALTER TABLE echeances ADD COLUMN compte_id uuid REFERENCES comptes_bancaires(id);

-- ---------------------------------------------------------------- Droits
INSERT INTO permissions (module, action) VALUES
  ('clients', 'voir'), ('clients', 'ajouter'), ('clients', 'modifier'), ('clients', 'montants'),
  ('fournisseurs', 'montants'),
  ('banque', 'voir'), ('banque', 'ajouter'), ('banque', 'valider'), ('banque', 'modifier'), ('banque', 'supprimer')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p WHERE r.code IN ('directeur', 'co_gerant') AND p.module IN ('clients', 'fournisseurs', 'banque')
ON CONFLICT DO NOTHING;
