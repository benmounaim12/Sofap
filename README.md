# SOFAP — suivi de chantiers

Application de suivi de chantiers pour **SOFAP (Société Fast & Perfect Construction)**. Elle remplace les communautés WhatsApp par chantier :
chaque chantier a son fil et ses salons (Pointage, Échéances, Gasoil, Factures, Travaux, Plans, Études techniques, Décomptes, Budget et stock).

## Fonctions
- **Chantiers** : mur des chantiers (avancement, budget consommé, pointage du jour, messages non lus, échéances), fiche chantier avec ses règles propres (pointage à la journée, à l'heure ou à la tâche ; paie à la semaine, à la quinzaine ou au mois ; retenue de garantie).
- **Accès** : rôles libres définis par la direction, salon par salon (voir, ajouter, valider, voir les montants, supprimer) ; chaque utilisateur ne voit que les chantiers qui lui sont ouverts.
- **Fil du chantier** : messages, photos, vidéos, PDF, plans ; pastilles « non lus » ; écran « terrain » à gros boutons pour le téléphone du chef de chantier.
- **Pointage et paie** : pointage du jour en quelques touches, validation, paie de la période avec avances, échéance de paie créée automatiquement.
- **Gasoil** : bons par engin avec photo du ticket, consommation du mois.
- **Factures fournisseurs** : photo ou PDF, lecture automatique (fournisseur, ICE, numéro, date, HT, TVA, TTC, lignes), vérification puis validation ; imputation au budget du chantier ou entrée au dépôt central ; échéance de paiement ; détection des doublons.
- **Budget** par poste et **dépôt central** (stock, coût moyen, demandes de matériel des chantiers, livraisons, inventaire).
- **Décomptes** : bordereau des prix (collage depuis Excel), situations mensuelles, retenue de garantie, avance, TVA, PDF, échéance d'encaissement, avancement du chantier mis à jour.
- **Échéances** de tous les chantiers (en retard, à payer, à encaisser) et **journal d'activité**.

## Technique
Vue 3 + Vite, Node.js 20+ / Express 5, PostgreSQL 16 (migrations SQL appliquées au démarrage), sessions JWT en cookie httpOnly, PDF par pdfmake,
lecture des factures par Tesseract / Poppler (ou Claude si `ANTHROPIC_API_KEY` est défini). Déploiement Docker : voir [DEPLOIEMENT.md](DEPLOIEMENT.md).

## Développement
```
cd backend && npm install && cd ../frontend && npm install
# base locale : DATABASE_URL=postgres://…/sofap
cd backend && SEED_DEMO=true COOKIE_SECURE=false npm start       # API + interface compilée (port 3000)
cd frontend && npm run dev                                       # interface en développement (proxy vers :3000)
cd backend && TEST_DATABASE_URL=postgres://…/sofap_test npm test  # 19 tests
```
Comptes de démonstration : `ibrahim@demo.sofap.ma` (directeur), `bilal@…` (co-gérant), `ahmed@…`, `nourdine@…` (chefs de chantier) — mot de passe `Sofap2026!`.
