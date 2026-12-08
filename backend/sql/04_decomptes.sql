-- Lot 4 : bordereau des prix du marché et décomptes (situations de travaux)

CREATE TABLE prix_marche (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  ordre int NOT NULL DEFAULT 0,
  numero text,                         -- n° du prix (1.1, 2.3…)
  chapitre text,                       -- lot ou chapitre (Terrassement, Gros œuvre…)
  designation text NOT NULL,
  unite text NOT NULL DEFAULT 'u',
  quantite_marche numeric(14,3) NOT NULL DEFAULT 0 CHECK (quantite_marche >= 0),
  prix_unitaire_ht numeric(14,2) NOT NULL DEFAULT 0 CHECK (prix_unitaire_ht >= 0)
);
CREATE INDEX ix_prix_chantier ON prix_marche (chantier_id, ordre);

CREATE TABLE decomptes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  numero int NOT NULL,
  date_situation date NOT NULL,
  statut text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon','envoye','paye')),
  retenue_garantie_pct numeric(5,2) NOT NULL,
  taux_tva numeric(5,2) NOT NULL DEFAULT 20,
  avance_remboursee numeric(14,2) NOT NULL DEFAULT 0 CHECK (avance_remboursee >= 0),   -- cumul remboursé à cette date
  travaux_cumules_ht numeric(14,2) NOT NULL DEFAULT 0,
  retenue numeric(14,2) NOT NULL DEFAULT 0,
  net_cumule_ht numeric(14,2) NOT NULL DEFAULT 0,
  deja_decompte_ht numeric(14,2) NOT NULL DEFAULT 0,
  ce_decompte_ht numeric(14,2) NOT NULL DEFAULT 0,
  tva numeric(14,2) NOT NULL DEFAULT 0,
  net_a_payer_ttc numeric(14,2) NOT NULL DEFAULT 0,
  envoye_le date,
  paye_le date,
  auteur_id uuid REFERENCES utilisateurs(id),
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  echeance_id uuid REFERENCES echeances(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chantier_id, numero)
);
-- un seul brouillon à la fois par chantier
CREATE UNIQUE INDEX uq_decompte_brouillon ON decomptes (chantier_id) WHERE statut = 'brouillon';

CREATE TABLE decompte_lignes (
  decompte_id uuid NOT NULL REFERENCES decomptes(id) ON DELETE CASCADE,
  prix_id uuid NOT NULL REFERENCES prix_marche(id),
  quantite_precedente numeric(14,3) NOT NULL DEFAULT 0,
  quantite_cumulee numeric(14,3) NOT NULL DEFAULT 0 CHECK (quantite_cumulee >= 0),
  prix_unitaire_ht numeric(14,2) NOT NULL,
  montant_cumule_ht numeric(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (decompte_id, prix_id)
);
