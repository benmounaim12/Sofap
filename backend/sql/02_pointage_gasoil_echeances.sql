-- Lot 2 : ouvriers et pointage (règle propre à chaque chantier), paie, bons de gasoil, échéances

CREATE TABLE ouvriers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nom text NOT NULL,
  telephone text,
  metier text,
  chantier_id uuid REFERENCES chantiers(id),        -- chantier d'affectation
  tarif_jour numeric(10,2) NOT NULL DEFAULT 0 CHECK (tarif_jour >= 0),
  tarif_heure numeric(10,2) NOT NULL DEFAULT 0 CHECK (tarif_heure >= 0),
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_ouvriers_chantier ON ouvriers (chantier_id) WHERE actif;

CREATE TABLE pointages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  jour date NOT NULL,
  regle text NOT NULL CHECK (regle IN ('journee','heure','tache')),   -- règle du chantier au moment du pointage
  auteur_id uuid REFERENCES utilisateurs(id),
  valide_par uuid REFERENCES utilisateurs(id),
  valide_le timestamptz,
  paie_id uuid,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now(),
  modifie_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chantier_id, jour)
);

CREATE TABLE pointage_lignes (
  pointage_id uuid NOT NULL REFERENCES pointages(id) ON DELETE CASCADE,
  ouvrier_id uuid NOT NULL REFERENCES ouvriers(id),
  etat text NOT NULL CHECK (etat IN ('present','demi','absent')),
  heures numeric(5,2),
  tarif numeric(10,2) NOT NULL DEFAULT 0,    -- tarif retenu (jour ou heure) le jour du pointage
  montant numeric(12,2) NOT NULL DEFAULT 0,
  note text,
  PRIMARY KEY (pointage_id, ouvrier_id)
);

-- Paie d'une période (semaine, quinzaine, mois) : photo figée des pointages de la période
CREATE TABLE paies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  debut date NOT NULL,
  fin date NOT NULL CHECK (fin >= debut),
  total numeric(14,2) NOT NULL DEFAULT 0,
  statut text NOT NULL DEFAULT 'a_payer' CHECK (statut IN ('a_payer','payee')),
  payee_le date,
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE paie_lignes (
  paie_id uuid NOT NULL REFERENCES paies(id) ON DELETE CASCADE,
  ouvrier_id uuid NOT NULL REFERENCES ouvriers(id),
  jours numeric(6,2) NOT NULL DEFAULT 0,
  heures numeric(8,2) NOT NULL DEFAULT 0,
  montant numeric(12,2) NOT NULL DEFAULT 0,
  avance numeric(12,2) NOT NULL DEFAULT 0,
  net numeric(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (paie_id, ouvrier_id)
);
ALTER TABLE pointages ADD CONSTRAINT fk_pointage_paie FOREIGN KEY (paie_id) REFERENCES paies(id) ON DELETE SET NULL;

CREATE TABLE bons_gasoil (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  jour date NOT NULL,
  engin text NOT NULL,
  litres numeric(10,2) NOT NULL CHECK (litres > 0),
  prix_litre numeric(8,3),
  montant numeric(12,2) NOT NULL DEFAULT 0 CHECK (montant >= 0),
  compteur text,
  station text,
  auteur_id uuid REFERENCES utilisateurs(id),
  valide_par uuid REFERENCES utilisateurs(id),
  valide_le timestamptz,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  annule_le timestamptz,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_gasoil_chantier ON bons_gasoil (chantier_id, jour DESC);

CREATE TABLE echeances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'fournisseur' CHECK (type IN ('fournisseur','paie','decompte','caution','impot','autre')),
  sens text NOT NULL DEFAULT 'payer' CHECK (sens IN ('payer','encaisser')),
  libelle text NOT NULL,
  beneficiaire text,
  montant numeric(14,2) NOT NULL CHECK (montant >= 0),
  date_echeance date NOT NULL,
  mode text,                         -- chèque, traite, virement, espèces
  reference text,                    -- n° de chèque ou de traite
  statut text NOT NULL DEFAULT 'a_venir' CHECK (statut IN ('a_venir','reglee','annulee')),
  reglee_le date,
  objet_type text, objet_id uuid,    -- paie, facture, décompte d'origine
  auteur_id uuid REFERENCES utilisateurs(id),
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_echeances_date ON echeances (statut, date_echeance);

-- Dépenses par chantier (HT) : main-d'œuvre pointée et gasoil ; complétée au lot 3 par les factures fournisseurs.
CREATE VIEW v_depenses_chantier AS
  SELECT p.chantier_id, 'main_oeuvre'::text AS poste, p.jour, sum(l.montant) AS montant_ht
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id GROUP BY p.chantier_id, p.jour
  UNION ALL
  SELECT chantier_id, 'gasoil', jour, round(montant / 1.1, 2) FROM bons_gasoil WHERE annule_le IS NULL;
