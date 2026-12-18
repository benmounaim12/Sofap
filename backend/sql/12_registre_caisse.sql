-- Registre de caisse : journal libre des recettes et dépenses (comme dans la gestion du groupe),
-- avec catégories réglables, solde d'ouverture, solde courant et visa (validation) des opérations.
CREATE TABLE caisse_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  libelle text NOT NULL,
  sens text NOT NULL CHECK (sens IN ('recette', 'depense')),
  ordre int NOT NULL DEFAULT 0,
  actif boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX uq_caisse_categorie ON caisse_categories (sens, lower(libelle));
INSERT INTO caisse_categories (sens, libelle, ordre) SELECT 'recette', l, n FROM unnest(ARRAY['Encaissement client', 'Alimentation de la caisse (retrait banque)', 'Apport des associés', 'Remboursement',
  'Autre recette']) WITH ORDINALITY AS t(l, n);
INSERT INTO caisse_categories (sens, libelle, ordre) SELECT 'depense', l, n FROM unnest(ARRAY['Achat matériaux', 'Achat petit matériel et outillage', 'Carburant', 'Transport et livraison',
  'Salaires et avances ouvriers', 'Location de matériel', 'Repas', 'Fournitures de bureau', 'Téléphone et internet', 'Impôts, taxes et timbres', 'Versement en banque', 'Frais divers', 'Autre dépense']) WITH ORDINALITY AS t(l, n);

-- Solde de départ du registre (une seule ligne)
CREATE TABLE caisse_ouverture (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  solde numeric(14,2) NOT NULL DEFAULT 0,
  date_ouverture date NOT NULL DEFAULT current_date
);
INSERT INTO caisse_ouverture (id) VALUES (1);

CREATE TABLE caisse_ecritures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date_ecriture date NOT NULL,
  libelle text NOT NULL,
  sens text NOT NULL CHECK (sens IN ('recette', 'depense')),
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  mode text NOT NULL DEFAULT 'especes' CHECK (mode IN ('especes', 'cheque', 'virement', 'effet')),
  reference text,
  categorie_id uuid REFERENCES caisse_categories(id),
  tiers text,
  remarque text,
  -- Affectation : un chantier (et son poste de budget) ou les frais généraux (chantier vide)
  chantier_id uuid REFERENCES chantiers(id),
  poste_id uuid REFERENCES postes_budget(id) ON DELETE SET NULL,
  cree_par uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  modifie_par uuid REFERENCES utilisateurs(id),
  modifie_le timestamptz,
  valide_par uuid REFERENCES utilisateurs(id),
  valide_le timestamptz
);
CREATE INDEX ix_caisse_date ON caisse_ecritures (date_ecriture, cree_le);

CREATE INDEX ix_caisse_chantier ON caisse_ecritures (chantier_id) WHERE chantier_id IS NOT NULL;

INSERT INTO permissions (module, action) SELECT 'caisse', a FROM unnest(ARRAY['voir', 'ajouter', 'modifier', 'valider', 'supprimer']) a ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE p.module = 'caisse' AND r.code IN ('directeur', 'co_gerant')
ON CONFLICT DO NOTHING;

-- Dépenses de caisse affectées à un chantier : comptées dans son budget (poste choisi, sinon « Frais divers »)
DROP VIEW v_depenses_chantier;
CREATE VIEW v_depenses_chantier AS
  SELECT p.chantier_id, 'main_oeuvre'::text AS poste, p.jour, sum(l.montant) AS montant_ht
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id GROUP BY p.chantier_id, p.jour
  UNION ALL
  SELECT pa.chantier_id, 'main_oeuvre', pa.fin, sum(l.forfait)
    FROM paies pa JOIN paie_lignes l ON l.paie_id = pa.id WHERE l.forfait > 0 GROUP BY pa.chantier_id, pa.fin
  UNION ALL
  SELECT b.chantier_id, COALESCE(pb.code, 'gasoil'), b.jour, round(b.montant / 1.1, 2)
    FROM bons_gasoil b LEFT JOIN postes_budget pb ON pb.id = b.poste_id WHERE b.annule_le IS NULL
  UNION ALL
  SELECT f.chantier_id, COALESCE(pb.code, 'divers'), f.date_facture, f.montant_ht
    FROM factures f LEFT JOIN postes_budget pb ON pb.id = f.poste_id WHERE f.statut = 'validee' AND f.destination = 'chantier'
  UNION ALL
  SELECT m.chantier_id, COALESCE(pb.code, 'depot'), m.jour, round(-m.quantite * m.cout_unitaire, 2)
    FROM mouvements_depot m LEFT JOIN postes_budget pb ON pb.id = m.poste_id WHERE m.type = 'sortie' AND m.chantier_id IS NOT NULL
  UNION ALL
  SELECT e.chantier_id, COALESCE(pb.code, 'divers'), e.date_ecriture, e.montant
    FROM caisse_ecritures e LEFT JOIN postes_budget pb ON pb.id = e.poste_id WHERE e.sens = 'depense' AND e.chantier_id IS NOT NULL;
