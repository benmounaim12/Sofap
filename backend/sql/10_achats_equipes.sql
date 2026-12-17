-- Achats faits par SOFAP pour une équipe sous-traitante (factures, sorties du dépôt, gasoil) : retenus sur ce qu'on lui doit

ALTER TABLE factures ADD COLUMN equipe_id uuid REFERENCES equipes(id);
ALTER TABLE demandes_materiel ADD COLUMN equipe_id uuid REFERENCES equipes(id);
ALTER TABLE mouvements_depot ADD COLUMN equipe_id uuid REFERENCES equipes(id);

-- Retenue : le total des achats est déduit d'une échéance de paiement du sous-traitant
CREATE TABLE retenues_equipe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipe_id uuid NOT NULL REFERENCES equipes(id),
  echeance_id uuid REFERENCES echeances(id) ON DELETE SET NULL,
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  annulee_le timestamptz
);
ALTER TABLE factures ADD COLUMN retenue_id uuid REFERENCES retenues_equipe(id) ON DELETE SET NULL;
ALTER TABLE mouvements_depot ADD COLUMN retenue_id uuid REFERENCES retenues_equipe(id) ON DELETE SET NULL;
ALTER TABLE bons_gasoil ADD COLUMN retenue_id uuid REFERENCES retenues_equipe(id) ON DELETE SET NULL;
