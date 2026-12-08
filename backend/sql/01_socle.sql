-- SOFAP — suivi de chantiers : socle (utilisateurs, rôles libres, chantiers, accès, fil par salons)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE parametres_societe (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  raison_sociale text NOT NULL DEFAULT 'SOFAP — Société Fast & Perfect Construction',
  ice text, rc text, if_fiscal text, patente text, cnss text,
  adresse text, ville text DEFAULT 'Tanger', telephone text, email text
);
INSERT INTO parametres_societe (id) VALUES (1);

-- Rôles libres : la direction crée les rôles et leur donne des droits (module × action)
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  libelle text NOT NULL,
  description text,
  predefini boolean NOT NULL DEFAULT false,
  verrouille boolean NOT NULL DEFAULT false   -- le rôle directeur garde toujours tous les droits
);
CREATE UNIQUE INDEX uq_role_libelle ON roles (lower(libelle));

CREATE TABLE permissions (
  id serial PRIMARY KEY,
  module text NOT NULL,
  action text NOT NULL,
  UNIQUE (module, action)
);
CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id int NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- Salons d'un chantier (repris des groupes WhatsApp) : voir, ajouter, valider, voir les montants, supprimer
INSERT INTO permissions (module, action)
SELECT m, a FROM unnest(ARRAY['pointage','echeances','gasoil','factures','travaux','plans','etudes','decomptes','budget']) m,
               unnest(ARRAY['voir','ajouter','valider','montants','supprimer']) a;
-- Administration
INSERT INTO permissions (module, action) VALUES
  ('chantiers','tous'), ('chantiers','ajouter'), ('chantiers','modifier'), ('chantiers','supprimer'),
  ('depot','voir'), ('depot','ajouter'), ('depot','valider'), ('depot','montants'),
  ('fournisseurs','voir'), ('fournisseurs','ajouter'), ('fournisseurs','modifier'),
  ('utilisateurs','voir'), ('utilisateurs','ajouter'), ('utilisateurs','modifier'), ('utilisateurs','supprimer'),
  ('roles','voir'), ('roles','ajouter'), ('roles','modifier'), ('roles','supprimer'),
  ('journal','voir'), ('parametres','voir'), ('parametres','modifier');

INSERT INTO roles (code, libelle, description, predefini, verrouille) VALUES
  ('directeur', 'Directeur', 'Tous les droits, sur tous les chantiers.', true, true),
  ('co_gerant', 'Co-gérant', 'Mêmes droits que le directeur.', true, false),
  ('chef_chantier', 'Chef de chantier', 'Seulement les chantiers que la direction lui ouvre.', true, false);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p WHERE r.code IN ('directeur', 'co_gerant');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON
  (p.module IN ('pointage','gasoil','factures','travaux') AND p.action IN ('voir','ajouter'))
  OR (p.module IN ('gasoil','factures') AND p.action = 'montants')
  OR (p.module IN ('plans','etudes','echeances') AND p.action = 'voir')
  OR (p.module = 'depot' AND p.action IN ('voir','ajouter'))
WHERE r.code = 'chef_chantier';

CREATE TABLE utilisateurs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nom text NOT NULL,
  email text UNIQUE NOT NULL,
  telephone text,
  mot_de_passe text NOT NULL,
  role_id uuid NOT NULL REFERENCES roles(id),
  actif boolean NOT NULL DEFAULT true,
  derniere_connexion timestamptz,
  cree_le timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chantiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  nom text NOT NULL,
  maitre_ouvrage text,
  adresse text,
  ville text,
  type_marche text NOT NULL DEFAULT 'prive' CHECK (type_marche IN ('prive','public')),
  montant_marche_ht numeric(14,2),
  budget_ht numeric(14,2),
  date_debut date,
  date_fin_prevue date,
  statut text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_preparation','en_cours','suspendu','termine')),
  avancement numeric(5,2) NOT NULL DEFAULT 0 CHECK (avancement BETWEEN 0 AND 100),
  -- règles propres au chantier
  regle_pointage text NOT NULL DEFAULT 'journee' CHECK (regle_pointage IN ('journee','heure','tache')),
  periodicite_paie text NOT NULL DEFAULT 'quinzaine' CHECK (periodicite_paie IN ('semaine','quinzaine','mois')),
  retenue_garantie_pct numeric(5,2) NOT NULL DEFAULT 7,
  chef_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now()
);

-- Chantiers ouverts à un utilisateur (ceux qui n'ont pas « chantiers:tous »)
CREATE TABLE chantier_acces (
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  utilisateur_id uuid NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  PRIMARY KEY (chantier_id, utilisateur_id)
);

-- Le fil du chantier : chaque message est rangé dans un salon
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  salon text NOT NULL CHECK (salon IN ('pointage','echeances','gasoil','factures','travaux','plans','etudes','decomptes','budget')),
  auteur_id uuid REFERENCES utilisateurs(id),
  texte text,
  -- lien vers un enregistrement métier (pointage, bon gasoil, facture…) et résumé affichable
  objet_type text, objet_id uuid, resume jsonb,
  cree_le timestamptz NOT NULL DEFAULT now(),
  supprime_le timestamptz
);
CREATE INDEX ix_messages_fil ON messages (chantier_id, cree_le DESC);

CREATE TABLE pieces_jointes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  nom text NOT NULL,
  type_mime text NOT NULL,
  taille bigint NOT NULL,
  fichier text NOT NULL,          -- nom du fichier dans le dossier des envois
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_pj_message ON pieces_jointes (message_id);

-- Ce que chacun a déjà vu, salon par salon (pastilles « non lus »)
CREATE TABLE lectures (
  utilisateur_id uuid NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  salon text NOT NULL,
  lu_jusqua timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (utilisateur_id, chantier_id, salon)
);

CREATE TABLE journal_activite (
  id bigserial PRIMARY KEY,
  quand timestamptz NOT NULL DEFAULT now(),
  utilisateur_id uuid, utilisateur_nom text, utilisateur_trigramme text,
  action text NOT NULL, entite text NOT NULL, entite_id text, libelle text NOT NULL, details jsonb
);
CREATE INDEX ix_journal_quand ON journal_activite (quand DESC);
