-- Lot 6 : équipes (SOFAP et prestataires) et PV de réunion avec tâches suivies en photos

-- ---------------------------------------------------------------- Équipes
CREATE TABLE equipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nom text NOT NULL,
  interne boolean NOT NULL DEFAULT false,            -- l'équipe SOFAP elle-même
  responsable text,
  telephone text,
  ice text,
  couleur text NOT NULL DEFAULT '#64748B',
  fournisseur_id uuid REFERENCES fournisseurs(id),   -- pour ses situations, factures, échéances et règlements
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_equipe_nom ON equipes (lower(nom));
CREATE UNIQUE INDEX uq_equipe_interne ON equipes (interne) WHERE interne;

-- Équipes présentes sur un chantier
CREATE TABLE chantier_equipes (
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  equipe_id uuid NOT NULL REFERENCES equipes(id),
  depuis date NOT NULL DEFAULT current_date,
  PRIMARY KEY (chantier_id, equipe_id)
);

-- Matériel et engins d'une équipe
CREATE TABLE materiels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipe_id uuid NOT NULL REFERENCES equipes(id),
  chantier_id uuid REFERENCES chantiers(id) ON DELETE SET NULL,   -- chantier où il se trouve
  designation text NOT NULL,
  reference text,                                                 -- immatriculation, n° de série
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_materiels_equipe ON materiels (equipe_id) WHERE actif;

-- L'équipe SOFAP, puis les trois prestataires (chacun relié à une fiche fournisseur pour ses paiements)
INSERT INTO equipes (nom, interne, couleur) VALUES ('SOFAP', true, '#B8892B');
WITH ext(nom, couleur) AS (VALUES ('Cap Construction', '#2563EB'), ('Mesk Al Boughaz', '#0F766E'), ('Benaabid Construction', '#9333EA')),
f AS (INSERT INTO fournisseurs (nom) SELECT nom FROM ext WHERE NOT EXISTS (SELECT 1 FROM fournisseurs x WHERE lower(x.nom) = lower(ext.nom)) RETURNING id, nom)
INSERT INTO equipes (nom, couleur, fournisseur_id)
SELECT ext.nom, ext.couleur, COALESCE((SELECT id FROM f WHERE f.nom = ext.nom), (SELECT id FROM fournisseurs x WHERE lower(x.nom) = lower(ext.nom) LIMIT 1)) FROM ext;

-- L'équipe SOFAP est sur tous les chantiers existants
INSERT INTO chantier_equipes (chantier_id, equipe_id) SELECT c.id, e.id FROM chantiers c, equipes e WHERE e.interne;

-- Rattachement à une équipe : comptes (NULL = personnel SOFAP), ouvriers, pointages, gasoil, messages
ALTER TABLE utilisateurs ADD COLUMN equipe_id uuid REFERENCES equipes(id);
ALTER TABLE ouvriers ADD COLUMN equipe_id uuid REFERENCES equipes(id);
UPDATE ouvriers SET equipe_id = (SELECT id FROM equipes WHERE interne);
ALTER TABLE ouvriers ALTER COLUMN equipe_id SET NOT NULL;

ALTER TABLE pointages ADD COLUMN equipe_id uuid REFERENCES equipes(id);
UPDATE pointages SET equipe_id = (SELECT id FROM equipes WHERE interne);
ALTER TABLE pointages ALTER COLUMN equipe_id SET NOT NULL;
ALTER TABLE pointages DROP CONSTRAINT pointages_chantier_id_jour_key;
ALTER TABLE pointages ADD CONSTRAINT uq_pointage_jour_equipe UNIQUE (chantier_id, jour, equipe_id);

ALTER TABLE bons_gasoil ADD COLUMN equipe_id uuid REFERENCES equipes(id);
UPDATE bons_gasoil SET equipe_id = (SELECT id FROM equipes WHERE interne);
ALTER TABLE bons_gasoil ALTER COLUMN equipe_id SET NOT NULL;

-- Sans équipe précisée, un ouvrier, un pointage ou un bon de gasoil est à l'équipe SOFAP
CREATE OR REPLACE FUNCTION fn_equipe_par_defaut() RETURNS trigger AS $$
BEGIN
  IF NEW.equipe_id IS NULL THEN NEW.equipe_id := (SELECT id FROM equipes WHERE interne); END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER tg_ouvrier_equipe BEFORE INSERT ON ouvriers FOR EACH ROW EXECUTE FUNCTION fn_equipe_par_defaut();
CREATE TRIGGER tg_pointage_equipe BEFORE INSERT ON pointages FOR EACH ROW EXECUTE FUNCTION fn_equipe_par_defaut();
CREATE TRIGGER tg_gasoil_equipe BEFORE INSERT ON bons_gasoil FOR EACH ROW EXECUTE FUNCTION fn_equipe_par_defaut();

ALTER TABLE messages ADD COLUMN equipe_id uuid REFERENCES equipes(id);
CREATE INDEX ix_messages_equipe ON messages (chantier_id, equipe_id, cree_le DESC) WHERE equipe_id IS NOT NULL;
ALTER TABLE messages DROP CONSTRAINT messages_salon_check;
ALTER TABLE messages ADD CONSTRAINT messages_salon_check
  CHECK (salon IN ('pointage','echeances','gasoil','factures','travaux','plans','etudes','decomptes','budget','pv','equipe'));
-- Le salon d'une équipe porte toujours son équipe
ALTER TABLE messages ADD CONSTRAINT ck_salon_equipe CHECK (salon <> 'equipe' OR equipe_id IS NOT NULL);

-- ---------------------------------------------------------------- PV de réunion et tâches
CREATE TABLE reunions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  numero int NOT NULL,                                    -- PV n° 1, 2, 3… par chantier
  date_reunion date NOT NULL,
  heure text,
  lieu text,
  objet text,
  ordre_du_jour text,
  observations text,
  prochaine_reunion date,
  statut text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon','diffuse')),
  diffuse_le timestamptz,
  auteur_id uuid REFERENCES utilisateurs(id),
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chantier_id, numero)
);

CREATE TABLE reunion_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reunion_id uuid NOT NULL REFERENCES reunions(id) ON DELETE CASCADE,
  nom text NOT NULL,
  qualite text,                                          -- fonction ou organisme : maître d'ouvrage, BET, architecte…
  equipe_id uuid REFERENCES equipes(id),
  present boolean NOT NULL DEFAULT true,
  ordre int NOT NULL DEFAULT 0
);

CREATE TABLE taches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  reunion_id uuid REFERENCES reunions(id) ON DELETE SET NULL,   -- PV où la tâche a été décidée
  numero int NOT NULL,                                          -- T1, T2… par chantier
  titre text NOT NULL,
  description text,
  equipe_id uuid REFERENCES equipes(id),
  echeance date,
  statut text NOT NULL DEFAULT 'a_faire' CHECK (statut IN ('a_faire','en_cours','terminee','annulee')),
  avancement numeric(5,2) NOT NULL DEFAULT 0 CHECK (avancement BETWEEN 0 AND 100),
  terminee_le date,
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  maj_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chantier_id, numero)
);
CREATE INDEX ix_taches_ouvertes ON taches (chantier_id) WHERE statut IN ('a_faire','en_cours');

-- Suivi d'une tâche : avancement, commentaire ; les photos sont celles du message publié dans le fil
CREATE TABLE tache_suivis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tache_id uuid NOT NULL REFERENCES taches(id) ON DELETE CASCADE,
  avancement numeric(5,2) NOT NULL CHECK (avancement BETWEEN 0 AND 100),
  statut text NOT NULL,
  commentaire text,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_suivis_tache ON tache_suivis (tache_id, cree_le DESC);

-- Tâches reprises dans un PV (ouvertes au moment du PV) : état figé à la diffusion
CREATE TABLE reunion_reprises (
  reunion_id uuid NOT NULL REFERENCES reunions(id) ON DELETE CASCADE,
  tache_id uuid NOT NULL REFERENCES taches(id) ON DELETE CASCADE,
  avancement numeric(5,2),
  statut text,
  commentaire text,
  PRIMARY KEY (reunion_id, tache_id)
);

-- ---------------------------------------------------------------- Droits
INSERT INTO permissions (module, action)
SELECT 'pv', a FROM unnest(ARRAY['voir','ajouter','valider','montants','supprimer']) a ON CONFLICT DO NOTHING;
INSERT INTO permissions (module, action) VALUES ('equipes','voir'), ('equipes','ajouter'), ('equipes','modifier') ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module IN ('pv', 'equipes') WHERE r.code IN ('directeur', 'co_gerant') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON (p.module = 'pv' AND p.action IN ('voir','ajouter')) OR (p.module = 'equipes' AND p.action = 'voir')
WHERE r.code = 'chef_chantier' ON CONFLICT DO NOTHING;

-- Chef d'équipe d'un prestataire : ne voit que son équipe (salon, tâches, ouvriers, gasoil) sur les chantiers qu'on lui ouvre
INSERT INTO roles (code, libelle, description, predefini) VALUES
  ('chef_equipe', 'Chef d''équipe', 'Responsable d''une équipe prestataire : son salon, ses tâches, ses ouvriers et son gasoil, sur les chantiers qu''on lui ouvre.', true)
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON
  (p.module IN ('pv','pointage','gasoil','travaux') AND p.action IN ('voir','ajouter')) OR (p.module = 'plans' AND p.action = 'voir')
WHERE r.code = 'chef_equipe' ON CONFLICT DO NOTHING;

-- Tout nouveau chantier accueille l'équipe SOFAP
CREATE OR REPLACE FUNCTION fn_chantier_equipe_interne() RETURNS trigger AS $$
BEGIN
  INSERT INTO chantier_equipes (chantier_id, equipe_id) SELECT NEW.id, id FROM equipes WHERE interne ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER tg_chantier_equipe_interne AFTER INSERT ON chantiers FOR EACH ROW EXECUTE FUNCTION fn_chantier_equipe_interne();
