-- Lot 3 : fournisseurs, factures lues depuis une photo ou un PDF, budget par poste, dépôt central et demandes de matériel

CREATE TABLE fournisseurs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nom text NOT NULL,
  ice text,
  if_fiscal text,
  rc text,
  telephone text,
  adresse text,
  delai_paiement_jours int NOT NULL DEFAULT 60 CHECK (delai_paiement_jours BETWEEN 0 AND 365),
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_fournisseur_ice ON fournisseurs (ice) WHERE ice IS NOT NULL;
CREATE INDEX ix_fournisseur_nom ON fournisseurs (lower(nom));

-- Postes du budget d'un chantier
CREATE TABLE postes_budget (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  code text NOT NULL,              -- main_oeuvre, gasoil, materiaux, depot… ou libre
  libelle text NOT NULL,
  montant_ht numeric(14,2) NOT NULL DEFAULT 0 CHECK (montant_ht >= 0),
  ordre int NOT NULL DEFAULT 0,
  UNIQUE (chantier_id, code)
);
-- Postes par défaut pour chaque chantier (existants et à venir)
CREATE FUNCTION creer_postes_defaut(ch uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO postes_budget (chantier_id, code, libelle, ordre) VALUES
    (ch, 'materiaux', 'Matériaux (gros œuvre)', 1), (ch, 'second_oeuvre', 'Second œuvre', 2), (ch, 'main_oeuvre', 'Main-d''œuvre (pointage)', 3),
    (ch, 'gasoil', 'Gasoil et engins', 4), (ch, 'location', 'Location de matériel', 5), (ch, 'sous_traitance', 'Sous-traitance', 6),
    (ch, 'depot', 'Matériel sorti du dépôt', 7), (ch, 'divers', 'Frais divers', 8)
  ON CONFLICT DO NOTHING;
$$;
SELECT creer_postes_defaut(id) FROM chantiers;
CREATE FUNCTION t_postes_defaut() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM creer_postes_defaut(NEW.id); RETURN NEW; END $$;
CREATE TRIGGER tr_postes_defaut AFTER INSERT ON chantiers FOR EACH ROW EXECUTE FUNCTION t_postes_defaut();

-- Dépôt central : articles et mouvements (le stock est la somme des mouvements)
CREATE TABLE articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  designation text NOT NULL,
  unite text NOT NULL DEFAULT 'u',
  categorie text,
  seuil_alerte numeric(12,2) NOT NULL DEFAULT 0,
  cmup numeric(14,4) NOT NULL DEFAULT 0,      -- coût moyen pondéré HT
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_article_designation ON articles (lower(designation), unite);

CREATE TABLE factures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id),       -- chantier où la facture a été reçue (ou chantier de rattachement)
  destination text NOT NULL DEFAULT 'chantier' CHECK (destination IN ('chantier','depot')),
  fournisseur_id uuid REFERENCES fournisseurs(id),
  fournisseur_nom text,
  ice text,
  numero text,
  date_facture date,
  montant_ht numeric(14,2),
  tva numeric(14,2),
  taux_tva numeric(5,2),
  montant_ttc numeric(14,2),
  poste_id uuid REFERENCES postes_budget(id),
  date_paiement date,
  mode_paiement text,
  statut text NOT NULL DEFAULT 'a_verifier' CHECK (statut IN ('lecture','a_verifier','validee','rejetee')),
  motif_rejet text,
  lecture jsonb,            -- ce que l'application a lu (moteur, champs, texte brut abrégé)
  auteur_id uuid REFERENCES utilisateurs(id),
  valide_par uuid REFERENCES utilisateurs(id),
  valide_le timestamptz,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  echeance_id uuid REFERENCES echeances(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_factures_statut ON factures (statut, cree_le DESC);
CREATE INDEX ix_factures_chantier ON factures (chantier_id);
-- une même facture d'un même fournisseur ne peut être validée deux fois
CREATE UNIQUE INDEX uq_facture_fournisseur_numero ON factures (fournisseur_id, lower(numero)) WHERE statut = 'validee' AND numero IS NOT NULL;

CREATE TABLE facture_lignes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facture_id uuid NOT NULL REFERENCES factures(id) ON DELETE CASCADE,
  ordre int NOT NULL DEFAULT 0,
  designation text NOT NULL,
  quantite numeric(12,3),
  unite text,
  prix_unitaire numeric(14,4),
  montant_ht numeric(14,2),
  article_id uuid REFERENCES articles(id)
);

CREATE TABLE demandes_materiel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  statut text NOT NULL DEFAULT 'demandee' CHECK (statut IN ('demandee','livree','refusee')),
  note text,
  motif_refus text,
  auteur_id uuid REFERENCES utilisateurs(id),
  traite_par uuid REFERENCES utilisateurs(id),
  traite_le timestamptz,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE demande_lignes (
  demande_id uuid NOT NULL REFERENCES demandes_materiel(id) ON DELETE CASCADE,
  article_id uuid NOT NULL REFERENCES articles(id),
  quantite numeric(12,3) NOT NULL CHECK (quantite > 0),
  quantite_livree numeric(12,3),
  PRIMARY KEY (demande_id, article_id)
);

CREATE TABLE mouvements_depot (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES articles(id),
  type text NOT NULL CHECK (type IN ('entree','sortie','ajustement')),
  quantite numeric(12,3) NOT NULL,            -- positif en entrée, négatif en sortie
  cout_unitaire numeric(14,4) NOT NULL DEFAULT 0,
  chantier_id uuid REFERENCES chantiers(id),   -- destination d'une sortie
  facture_id uuid REFERENCES factures(id),
  demande_id uuid REFERENCES demandes_materiel(id),
  note text,
  auteur_id uuid REFERENCES utilisateurs(id),
  jour date NOT NULL DEFAULT current_date,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_mvt_article ON mouvements_depot (article_id);
CREATE INDEX ix_mvt_chantier ON mouvements_depot (chantier_id) WHERE chantier_id IS NOT NULL;

-- Dépenses HT par chantier et par poste
DROP VIEW v_depenses_chantier;
CREATE VIEW v_depenses_chantier AS
  SELECT p.chantier_id, 'main_oeuvre'::text AS poste, p.jour, sum(l.montant) AS montant_ht
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id GROUP BY p.chantier_id, p.jour
  UNION ALL
  SELECT chantier_id, 'gasoil', jour, round(montant / 1.1, 2) FROM bons_gasoil WHERE annule_le IS NULL
  UNION ALL
  SELECT f.chantier_id, COALESCE(pb.code, 'divers'), f.date_facture, f.montant_ht
    FROM factures f LEFT JOIN postes_budget pb ON pb.id = f.poste_id WHERE f.statut = 'validee' AND f.destination = 'chantier'
  UNION ALL
  SELECT chantier_id, 'depot', jour, round(-quantite * cout_unitaire, 2) FROM mouvements_depot WHERE type = 'sortie' AND chantier_id IS NOT NULL;

-- Le chef de chantier peut voir le budget de son chantier sans les montants : rien à ajouter.
