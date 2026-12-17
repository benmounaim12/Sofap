-- Fiche ouvrier (prénom, CIN et sa copie), type de paie paramétrable, avances déduites à la paie

-- Types de paie : la direction peut en ajouter (Paramètres) ; chacun repose sur une base de calcul
CREATE TABLE types_paie (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  libelle text NOT NULL,
  base text NOT NULL CHECK (base IN ('jour','heure','mois','forfait')),
  ordre int NOT NULL DEFAULT 0,
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
INSERT INTO types_paie (libelle, base, ordre) VALUES
  ('Journalier', 'jour', 1), ('Mensuel', 'mois', 2), ('Horaire', 'heure', 3), ('À la tâche / forfait', 'forfait', 4);

ALTER TABLE ouvriers ADD COLUMN prenom text;
ALTER TABLE ouvriers ADD COLUMN cin text;
ALTER TABLE ouvriers ADD COLUMN type_paie_id uuid REFERENCES types_paie(id);
ALTER TABLE ouvriers ADD COLUMN salaire_mensuel numeric(12,2) NOT NULL DEFAULT 0 CHECK (salaire_mensuel >= 0);
ALTER TABLE ouvriers ADD COLUMN forfait numeric(12,2) NOT NULL DEFAULT 0 CHECK (forfait >= 0);
-- Ouvriers existants : horaire sur les chantiers pointés à l'heure, journalier ailleurs
UPDATE ouvriers o SET type_paie_id = (SELECT id FROM types_paie WHERE base = CASE WHEN c.regle_pointage = 'heure' THEN 'heure' ELSE 'jour' END ORDER BY ordre LIMIT 1)
  FROM chantiers c WHERE c.id = o.chantier_id;
UPDATE ouvriers SET type_paie_id = (SELECT id FROM types_paie WHERE base = 'jour' ORDER BY ordre LIMIT 1) WHERE type_paie_id IS NULL;

-- Copie de la CIN (recto, verso) : pièce jointe rattachée à l'ouvrier, hors fil de discussion
ALTER TABLE pieces_jointes ADD COLUMN ouvrier_id uuid REFERENCES ouvriers(id) ON DELETE CASCADE;
CREATE INDEX ix_pj_ouvrier ON pieces_jointes (ouvrier_id) WHERE ouvrier_id IS NOT NULL;

-- Avances versées aux ouvriers : déduites automatiquement à la paie suivante.
-- paie_id = paie qui l'a déduite ; si l'avance dépasse le montant gagné, le reste est reporté (report_de = cette paie).
CREATE TABLE avances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ouvrier_id uuid NOT NULL REFERENCES ouvriers(id) ON DELETE CASCADE,
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  date_avance date NOT NULL,
  montant numeric(12,2) NOT NULL CHECK (montant > 0),
  note text,
  auteur_id uuid REFERENCES utilisateurs(id),
  paie_id uuid REFERENCES paies(id) ON DELETE SET NULL,
  report_de uuid REFERENCES paies(id) ON DELETE CASCADE,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_avances_ouvrier ON avances (ouvrier_id) WHERE paie_id IS NULL;

ALTER TABLE paie_lignes ADD COLUMN type_paie text;
ALTER TABLE paie_lignes ADD COLUMN forfait numeric(12,2) NOT NULL DEFAULT 0;
