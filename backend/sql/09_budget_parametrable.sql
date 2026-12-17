-- Budget paramétrable : postes par défaut réglés en Paramètres, poste choisi à chaque saisie (gasoil, sortie de dépôt)

-- Modèle des postes proposés à chaque nouveau chantier
CREATE TABLE postes_modele (
  code text PRIMARY KEY,
  libelle text NOT NULL,
  ordre int NOT NULL DEFAULT 0,
  actif boolean NOT NULL DEFAULT true
);
INSERT INTO postes_modele (code, libelle, ordre) VALUES
  ('materiaux', 'Matériaux (gros œuvre)', 1), ('second_oeuvre', 'Second œuvre', 2), ('main_oeuvre', 'Main-d''œuvre (pointage)', 3),
  ('gasoil', 'Gasoil et engins', 4), ('location', 'Location de matériel', 5), ('sous_traitance', 'Sous-traitance', 6),
  ('depot', 'Matériel sorti du dépôt', 7), ('divers', 'Frais divers', 8);
CREATE OR REPLACE FUNCTION creer_postes_defaut(ch uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO postes_budget (chantier_id, code, libelle, ordre) SELECT ch, code, libelle, ordre FROM postes_modele WHERE actif ORDER BY ordre
  ON CONFLICT DO NOTHING;
$$;

-- Poste du budget à chaque saisie : par défaut « gasoil » pour un bon, « dépôt » pour une sortie
ALTER TABLE bons_gasoil ADD COLUMN poste_id uuid REFERENCES postes_budget(id) ON DELETE SET NULL;
ALTER TABLE demandes_materiel ADD COLUMN poste_id uuid REFERENCES postes_budget(id) ON DELETE SET NULL;
ALTER TABLE mouvements_depot ADD COLUMN poste_id uuid REFERENCES postes_budget(id) ON DELETE SET NULL;

-- Dépenses par poste : le poste choisi l'emporte ; les forfaits payés à la paie comptent en main-d'œuvre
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
    FROM mouvements_depot m LEFT JOIN postes_budget pb ON pb.id = m.poste_id WHERE m.type = 'sortie' AND m.chantier_id IS NOT NULL;
