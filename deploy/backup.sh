#!/usr/bin/env bash
# Sauvegarde quotidienne : base (pg_dump) et fichiers envoyés (photos, vidéos, factures), conservés 14 jours.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${BACKUP_DIR:-$HOME/sauvegardes-sofap}"
mkdir -p "$DEST"
QUAND=$(date +%Y-%m-%d_%H%M)
BASE="$DEST/sofap_$QUAND.sql.gz"
docker compose -f docker-compose.prod.yml exec -T sofap-db pg_dump -U sofap --no-owner sofap | gzip > "$BASE"
[ "$(stat -c%s "$BASE")" -gt 2000 ] || { echo "Sauvegarde suspecte : $BASE" >&2; exit 1; }
# fichiers : archive complète le dimanche, sinon seulement ceux des 2 derniers jours
ENVOIS="$DEST/envois_$QUAND.tar"
if [ "$(date +%u)" = "7" ]; then
  docker compose -f docker-compose.prod.yml exec -T sofap tar -cf - -C /app uploads > "$ENVOIS"
else
  docker compose -f docker-compose.prod.yml exec -T sofap sh -c 'cd /app && find uploads -type f -mtime -2 | tar -cf - -T -' > "$ENVOIS"
fi
find "$DEST" -name 'sofap_*.sql.gz' -mtime +14 -delete
find "$DEST" -name 'envois_*.tar' -mtime +14 -delete
if [ -n "${RCLONE_REMOTE:-}" ]; then rclone copy "$BASE" "$RCLONE_REMOTE"; rclone copy "$ENVOIS" "$RCLONE_REMOTE"; fi
echo "OK : $BASE et $ENVOIS"
