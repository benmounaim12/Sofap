-- 1) Acomptes demandés par une équipe sous-traitante : accordés → échéance de versement ; une fois versés, retenus comme les achats
CREATE TABLE acomptes_equipe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipe_id uuid NOT NULL REFERENCES equipes(id),
  chantier_id uuid NOT NULL REFERENCES chantiers(id),
  montant numeric(14,2) NOT NULL CHECK (montant > 0),
  motif text,
  statut text NOT NULL DEFAULT 'demande' CHECK (statut IN ('demande','accorde','refuse','annule')),
  demande_par uuid REFERENCES utilisateurs(id),
  demande_le timestamptz NOT NULL DEFAULT now(),
  decide_par uuid REFERENCES utilisateurs(id),
  decide_le timestamptz,
  motif_refus text,
  echeance_id uuid REFERENCES echeances(id) ON DELETE SET NULL,
  retenue_id uuid REFERENCES retenues_equipe(id) ON DELETE SET NULL
);
CREATE INDEX ix_acomptes_equipe ON acomptes_equipe (equipe_id, statut);

-- 2) Catalogue prédéfini du matériel de construction (stock 0 : on peut le demander, l'acheter puis le livrer)
INSERT INTO articles (designation, unite, categorie) VALUES
 ('Ciment CPJ 45 (sac 50 kg)','sac','Liants'), ('Ciment CPJ 55 (sac 50 kg)','sac','Liants'), ('Ciment blanc (sac 25 kg)','sac','Liants'),
 ('Chaux (sac 25 kg)','sac','Liants'), ('Plâtre (sac 25 kg)','sac','Liants'), ('Colle carrelage (sac 25 kg)','sac','Liants'), ('Mortier prêt à l''emploi (sac 25 kg)','sac','Liants'),
 ('Sable de construction','m³','Granulats'), ('Sable fin (enduit)','m³','Granulats'), ('Gravette 8/15','m³','Granulats'), ('Gravette 15/25','m³','Granulats'),
 ('Tout-venant','m³','Granulats'), ('Gravier concassé','m³','Granulats'),
 ('Béton prêt à l''emploi B25','m³','Béton'), ('Béton prêt à l''emploi B30','m³','Béton'), ('Adjuvant hydrofuge (bidon)','u','Béton'), ('Décoffrant (bidon)','u','Béton'),
 ('Fer à béton HA 6','barre','Acier'), ('Fer à béton HA 8','barre','Acier'), ('Fer à béton HA 10','barre','Acier'), ('Fer à béton HA 12','barre','Acier'),
 ('Fer à béton HA 14','barre','Acier'), ('Fer à béton HA 16','barre','Acier'), ('Fer à béton HA 20','barre','Acier'), ('Fer à béton HA 25','barre','Acier'),
 ('Treillis soudé (panneau)','u','Acier'), ('Fil à ligaturer recuit','kg','Acier'), ('Cadres et étriers façonnés','kg','Acier'),
 ('Brique 8 trous','u','Maçonnerie'), ('Brique 12 trous','u','Maçonnerie'), ('Brique pleine','u','Maçonnerie'), ('Parpaing 10','u','Maçonnerie'),
 ('Parpaing 15','u','Maçonnerie'), ('Parpaing 20','u','Maçonnerie'), ('Hourdis 16','u','Maçonnerie'), ('Hourdis 20','u','Maçonnerie'), ('Hourdis 25','u','Maçonnerie'),
 ('Poutrelle précontrainte','ml','Maçonnerie'), ('Linteau préfabriqué','u','Maçonnerie'),
 ('Planche de coffrage','m²','Coffrage'), ('Contreplaqué coffrage','u','Coffrage'), ('Madrier','u','Coffrage'), ('Chevron','u','Coffrage'),
 ('Étai métallique','u','Coffrage'), ('Panneau de coffrage métallique','u','Coffrage'), ('Pointes (clous)','kg','Coffrage'),
 ('Membrane d''étanchéité bitumineuse (rouleau)','u','Étanchéité'), ('Primaire d''accrochage (bidon)','u','Étanchéité'), ('Polyane (rouleau)','u','Étanchéité'),
 ('Polystyrène isolant (plaque)','u','Isolation'), ('Laine de roche (rouleau)','u','Isolation'),
 ('Tube PVC évacuation Ø 100','ml','Plomberie'), ('Tube PVC évacuation Ø 125','ml','Plomberie'), ('Tube PPR eau Ø 20','ml','Plomberie'), ('Tube PPR eau Ø 25','ml','Plomberie'),
 ('Raccords PVC / PPR (lot)','u','Plomberie'), ('Regard béton','u','Plomberie'),
 ('Gaine ICTA Ø 20','ml','Électricité'), ('Câble électrique 1,5 mm²','ml','Électricité'), ('Câble électrique 2,5 mm²','ml','Électricité'),
 ('Boîte d''encastrement','u','Électricité'), ('Disjoncteur','u','Électricité'),
 ('Carrelage sol','m²','Revêtements'), ('Faïence murale','m²','Revêtements'), ('Plinthe','ml','Revêtements'), ('Marbre','m²','Revêtements'),
 ('Peinture vinylique (seau)','u','Peinture'), ('Peinture façade (seau)','u','Peinture'), ('Enduit de lissage (sac)','sac','Peinture'),
 ('Brouette','u','Outillage'), ('Pelle','u','Outillage'), ('Pioche','u','Outillage'), ('Truelle','u','Outillage'), ('Seau de maçon','u','Outillage'),
 ('Niveau à bulle','u','Outillage'), ('Disque à tronçonner','u','Outillage'), ('Échafaudage (élément)','u','Outillage'),
 ('Casque de chantier','u','Sécurité (EPI)'), ('Gants de travail (paire)','u','Sécurité (EPI)'), ('Chaussures de sécurité (paire)','u','Sécurité (EPI)'),
 ('Gilet haute visibilité','u','Sécurité (EPI)'), ('Harnais antichute','u','Sécurité (EPI)'), ('Lunettes de protection','u','Sécurité (EPI)')
ON CONFLICT DO NOTHING;

-- 3) Le chef d'équipe peut demander du matériel (imputé à son équipe) : dépôt voir + ajouter
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module = 'depot' AND p.action IN ('voir', 'ajouter') WHERE r.code = 'chef_equipe' ON CONFLICT DO NOTHING;
