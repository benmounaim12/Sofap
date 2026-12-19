-- Module RH : personnel (bureau, encadrement, mensuels) avec pointage de présence, ouvriers déclarés à la CNSS,
-- paie mensuelle marocaine (CNSS, AMO, IR). La charge compte à la VALIDATION de la paie :
--   • personnel affecté à un chantier → coût total dans le budget du chantier (main-d'œuvre) ; sinon frais généraux ;
--   • ouvriers déclarés → le brut est déjà compté au pointage ; s'y ajoutent les charges patronales, réparties
--     sur les chantiers où ils ont été pointés. Leurs retenues (CNSS, AMO, IR) sont déduites à la paie de chantier suivante.

CREATE TABLE paie_parametres (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  valeurs jsonb NOT NULL DEFAULT '{}'::jsonb,
  modifie_par uuid REFERENCES utilisateurs(id),
  modifie_le timestamptz
);
INSERT INTO paie_parametres (id) VALUES (1);

CREATE TABLE personnel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matricule text, nom text NOT NULL, prenom text, cin text, num_cnss text, fonction text, telephone text,
  type_contrat text NOT NULL DEFAULT 'cdi' CHECK (type_contrat IN ('cdi', 'cdd', 'anapec', 'autre')),
  date_embauche date NOT NULL, date_sortie date,
  situation text NOT NULL DEFAULT 'celibataire' CHECK (situation IN ('celibataire', 'marie', 'divorce', 'veuf')),
  nb_charges smallint NOT NULL DEFAULT 0 CHECK (nb_charges BETWEEN 0 AND 12),
  salaire_base numeric(12,2) NOT NULL CHECK (salaire_base >= 0),
  taux_cimr numeric(5,2) NOT NULL DEFAULT 0 CHECK (taux_cimr BETWEEN 0 AND 20),
  mutuelle numeric(10,2) NOT NULL DEFAULT 0 CHECK (mutuelle >= 0),
  primes_fixes jsonb NOT NULL DEFAULT '[]'::jsonb,
  chantier_id uuid REFERENCES chantiers(id) ON DELETE SET NULL,   -- affectation : son coût va dans le budget de ce chantier
  mode_paiement text NOT NULL DEFAULT 'virement' CHECK (mode_paiement IN ('especes', 'cheque', 'virement')),
  remarque text,
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);

-- Pointage de présence du personnel (une ligne par jour saisi ; un jour non saisi compte comme présent)
CREATE TABLE presences (
  personnel_id uuid NOT NULL REFERENCES personnel(id) ON DELETE CASCADE,
  jour date NOT NULL,
  etat text NOT NULL CHECK (etat IN ('present', 'demi', 'absent', 'conge', 'maladie', 'ferie')),
  note text,
  auteur_id uuid REFERENCES utilisateurs(id),
  modifie_le timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (personnel_id, jour)
);

-- Ouvriers déclarés à la CNSS : fiche complétée
ALTER TABLE ouvriers ADD COLUMN declare_cnss boolean NOT NULL DEFAULT false;
ALTER TABLE ouvriers ADD COLUMN num_cnss text;
ALTER TABLE ouvriers ADD COLUMN date_embauche date;
ALTER TABLE ouvriers ADD COLUMN situation text NOT NULL DEFAULT 'celibataire' CHECK (situation IN ('celibataire', 'marie', 'divorce', 'veuf'));
ALTER TABLE ouvriers ADD COLUMN nb_charges smallint NOT NULL DEFAULT 0 CHECK (nb_charges BETWEEN 0 AND 12);

CREATE TABLE rh_paies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periode date NOT NULL UNIQUE CHECK (extract(day FROM periode) = 1),
  statut text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon', 'validee')),
  parametres jsonb NOT NULL DEFAULT '{}'::jsonb,
  auteur_id uuid REFERENCES utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  valide_par uuid REFERENCES utilisateurs(id),
  valide_le timestamptz
);

CREATE TABLE rh_bulletins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paie_id uuid NOT NULL REFERENCES rh_paies(id) ON DELETE CASCADE,
  personnel_id uuid REFERENCES personnel(id),
  ouvrier_id uuid REFERENCES ouvriers(id),
  employe jsonb NOT NULL,
  saisie jsonb NOT NULL DEFAULT '{}'::jsonb,
  calcul jsonb NOT NULL DEFAULT '{}'::jsonb,
  pointage jsonb NOT NULL DEFAULT '{}'::jsonb,      -- jours pointés / présences du mois, gains par chantier
  brut numeric(14,2) NOT NULL DEFAULT 0,
  net numeric(14,2) NOT NULL DEFAULT 0,
  a_verser numeric(14,2) NOT NULL DEFAULT 0,        -- net versé par cette paie (0 pour un ouvrier, payé aux paies de chantier)
  du_cnss numeric(14,2) NOT NULL DEFAULT 0,
  du_ir numeric(14,2) NOT NULL DEFAULT 0,
  du_cimr numeric(14,2) NOT NULL DEFAULT 0,
  charges_patronales numeric(14,2) NOT NULL DEFAULT 0,
  cout_total numeric(14,2) NOT NULL DEFAULT 0,
  charge numeric(14,2) NOT NULL DEFAULT 0,          -- charge nouvelle : coût total (personnel) ; charges patronales + primes hors pointage (ouvrier)
  a_retenir numeric(14,2) NOT NULL DEFAULT 0,       -- ouvrier : retenues à déduire de sa prochaine paie de chantier
  avance_id uuid REFERENCES avances(id) ON DELETE SET NULL,   -- ouvrier : retenues reportées sur sa prochaine paie de chantier
  CHECK ((personnel_id IS NULL) <> (ouvrier_id IS NULL)),
  UNIQUE (paie_id, personnel_id), UNIQUE (paie_id, ouvrier_id)
);

-- Charges imputées aux chantiers à la validation (supprimées si la paie est remise en préparation)
CREATE TABLE rh_charges (
  bulletin_id uuid NOT NULL REFERENCES rh_bulletins(id) ON DELETE CASCADE,
  chantier_id uuid NOT NULL REFERENCES chantiers(id) ON DELETE CASCADE,
  jour date NOT NULL,
  montant numeric(14,2) NOT NULL,
  PRIMARY KEY (bulletin_id, chantier_id)
);

-- Règlements depuis le registre de caisse
ALTER TABLE caisse_ecritures ADD COLUMN rh_paie_id uuid REFERENCES rh_paies(id);
ALTER TABLE caisse_ecritures ADD COLUMN rh_poste text CHECK (rh_poste IN ('salaires', 'cnss', 'ir', 'cimr'));
ALTER TABLE caisse_ecritures ADD COLUMN rh_bulletin_id uuid REFERENCES rh_bulletins(id);
ALTER TABLE caisse_ecritures ADD CONSTRAINT chk_rh CHECK (rh_paie_id IS NULL OR (sens = 'depense' AND rh_poste IS NOT NULL));

CREATE VIEW v_rh_paies_suivi AS
SELECT p.id AS paie_id, p.periode, p.statut,
  count(b.id)::int AS nb_bulletins,
  count(b.personnel_id)::int AS nb_personnel, count(b.ouvrier_id)::int AS nb_ouvriers,
  COALESCE(sum(b.brut), 0) AS total_brut, COALESCE(sum(b.a_verser), 0) AS total_net,
  COALESCE(sum(b.du_cnss), 0) AS total_cnss, COALESCE(sum(b.du_ir), 0) AS total_ir, COALESCE(sum(b.du_cimr), 0) AS total_cimr,
  COALESCE(sum(b.cout_total), 0) AS cout_total,
  -- charge nouvelle apportée par la paie : coût total du personnel + charges patronales des ouvriers (leur brut est déjà compté au pointage)
  COALESCE(sum(b.charge), 0) AS charge,
  COALESCE((SELECT sum(c.montant) FROM rh_charges c JOIN rh_bulletins bb ON bb.id = c.bulletin_id WHERE bb.paie_id = p.id), 0) AS charge_chantiers,
  COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_paie_id = p.id AND e.rh_poste = 'salaires'), 0) AS regle_salaires,
  COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_paie_id = p.id AND e.rh_poste = 'cnss'), 0) AS regle_cnss,
  COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_paie_id = p.id AND e.rh_poste = 'ir'), 0) AS regle_ir,
  COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_paie_id = p.id AND e.rh_poste = 'cimr'), 0) AS regle_cimr
FROM rh_paies p LEFT JOIN rh_bulletins b ON b.paie_id = p.id GROUP BY p.id;

-- Budget des chantiers : charges de paie imputées. Les règlements de paie passés en caisse ne sont pas recomptés
-- (ils soldent une dette déjà comptée à la validation).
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
    FROM caisse_ecritures e LEFT JOIN postes_budget pb ON pb.id = e.poste_id WHERE e.sens = 'depense' AND e.chantier_id IS NOT NULL AND e.rh_paie_id IS NULL
  UNION ALL
  SELECT c.chantier_id, 'main_oeuvre', c.jour, c.montant FROM rh_charges c;

INSERT INTO caisse_categories (sens, libelle, ordre) VALUES ('depense', 'Salaires du personnel et charges sociales', 5) ON CONFLICT DO NOTHING;

INSERT INTO permissions (module, action) SELECT 'rh', a FROM unnest(ARRAY['voir', 'ajouter', 'modifier', 'valider', 'montants', 'supprimer']) a ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE p.module = 'rh' AND r.code IN ('directeur', 'co_gerant')
ON CONFLICT DO NOTHING;
