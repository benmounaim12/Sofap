# Mise en service de SOFAP sur le serveur partagé (gestion.veridis.ma)

Le serveur héberge déjà la gestion (`~/gestion`) et JAYA Machines (`~/pieces`). Le Caddy de la gestion est l'unique point d'entrée (ports 80 et 443).
SOFAP s'installe dans `~/sofap`, avec sa propre base PostgreSQL et son propre volume pour les photos, vidéos et factures envoyées.

## 0. Mémoire du serveur
Trois applications tournent en parallèle : vérifier `free -h`. Avec 2 Go de RAM et 2 Go de swap, ça passe, mais **ne jamais construire deux applications en même temps**.
Si le serveur sature, passer à 4 Go chez l'hébergeur. Prévoir aussi la place disque : les vidéos de chantier pèsent vite (`df -h`).

## 1. DNS
Enregistrement `A` : nom choisi (ex. `sofap`) → même adresse IP que `gestion` (TTL 300). Vérifier avec `nslookup sofap.veridis.ma` avant l'étape 2.

## 2. Ajouter SOFAP au Caddy partagé (dans ~/gestion)
Dans `~/gestion/deploy/Caddyfile`, ajouter à la fin :
```
# SOFAP — suivi de chantiers (dépôt SOFAP_Chantiers, lancé dans ~/sofap, sur le réseau veridis_web)
{$SOFAP_DOMAIN} {
	encode gzip
	request_body {
		max_size 250MB
	}
	reverse_proxy sofap:3000
}
```
Dans `~/gestion/docker-compose.prod.yml`, service `caddy`, sous `environment:` ajouter `SOFAP_DOMAIN: ${SOFAP_DOMAIN:-sofap.veridis.ma}`.
Puis :
```
cd ~/gestion
echo 'SOFAP_DOMAIN=sofap.veridis.ma' >> .env
```
**Ne redémarrer Caddy qu'après l'étape 3** (sinon il ne trouve pas `sofap`).

## 3. Installer SOFAP — dans ~/sofap
```
cd ~ && git clone https://github.com/benmounaim12/SOFAP_Chantiers.git sofap && cd sofap
cp deploy/env.production.example .env && nano .env     # secrets : openssl rand -hex 24
chmod 600 .env
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f sofap     # attendre « API prête »
cd ~/gestion && docker compose -f docker-compose.prod.yml up -d caddy
```
Ouvrir https://sofap.veridis.ma et se connecter avec ADMIN_EMAIL / ADMIN_PASSWORD (compte du directeur).
Puis, dans l'application : **Équipe** → ajouter Bilal El Aoufi (co-gérant), Ahmed Chilah et Nourdine El Maedouri (chefs de chantier) ;
**Chantiers** → créer Jnane Azzahrae et Nawras Hills ; ouvrir à chaque chef son chantier.

Démonstration : mettre `SEED_DEMO=true` dans `.env` **sur une base vide** charge l'équipe, les deux chantiers et des montants fictifs (mot de passe de démonstration : `Sofap2026!`). Ne pas l'utiliser pour la mise en service réelle.

## 4. Lecture des factures
Par défaut, la lecture est faite sur le serveur (Tesseract en français, PDF avec Poppler) : gratuite, bonne sur une photo nette et droite.
Pour une lecture plus fiable (photos de travers, factures manuscrites, lignes de détail), renseigner `ANTHROPIC_API_KEY` dans `.env` puis `docker compose -f docker-compose.prod.yml up -d`.
Dans tous les cas, une personne vérifie les champs avant validation.

## 5. Sauvegardes
```
chmod +x deploy/backup.sh && ./deploy/backup.sh
(crontab -l 2>/dev/null; echo "15 3 * * * $HOME/sofap/deploy/backup.sh >> $HOME/sauvegardes-sofap.log 2>&1") | crontab -
```
Base chaque nuit ; fichiers envoyés : ceux des deux derniers jours chaque nuit, tout le dossier le dimanche. Conservation 14 jours.

## 6. Mises à jour
```
cd ~/sofap && git pull && docker compose -f docker-compose.prod.yml up -d --build
```

## Dépannage
- « network veridis_web not found » : la gestion doit tourner (elle crée ce réseau).
- Erreur 502 : `docker compose -f docker-compose.prod.yml ps` dans ~/sofap ; le service `sofap` doit être « Up ».
- Envoi de vidéo refusé (413) : vérifier le bloc `request_body` du Caddyfile ; taille maximale côté application : `UPLOAD_MAX_MO` (200 par défaut).
