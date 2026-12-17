-- Rôles des ouvriers sur chantier (liste déroulante de la fiche ouvrier), réglables en Paramètres
CREATE TABLE metiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  libelle text NOT NULL,
  ordre int NOT NULL DEFAULT 0,
  actif boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX uq_metier_libelle ON metiers (lower(libelle));
INSERT INTO metiers (libelle, ordre) SELECT l, n FROM unnest(ARRAY['Chef d''équipe', 'Maçon', 'Ferrailleur', 'Coffreur', 'Manœuvre', 'Conducteur d''engin', 'Grutier',
  'Électricien', 'Plombier', 'Carreleur', 'Plâtrier', 'Peintre', 'Menuisier', 'Soudeur', 'Gardien', 'Chauffeur']) WITH ORDINALITY AS t(l, n);
-- Rôles déjà saisis à la main sur des ouvriers : ajoutés à la liste
INSERT INTO metiers (libelle, ordre) SELECT DISTINCT ON (lower(trim(metier))) trim(metier), 100 FROM ouvriers
  WHERE metier IS NOT NULL AND trim(metier) <> '' ON CONFLICT DO NOTHING;
