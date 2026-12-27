#!/bin/sh
# Kopia całej bazy (dane i użytkownicy) za każdy z ostatnich 30 dni. Cron uruchamia to w nocy;
# nocna kopia trafia też zaszyfrowana na Dysk Google.
#   ./backup.sh [dopisek-do-nazwy]
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p backups

file="backups/$(date +%F)${1:+-$(date +%H%M)-$1}.sql.gz"
docker compose exec -T database pg_dump --username songsteward --clean --if-exists songsteward | gzip > "$file.new"
# Pusta albo ucięta kopia nie może zastąpić dobrej.
gzip -t "$file.new"
[ "$(gzip -dc "$file.new" | tail -n 8 | grep -c 'dump complete')" -ge 1 ]
mv "$file.new" "$file"
find backups -name '*.sql.gz' -mtime +30 -delete

if [ -z "${1:-}" ]; then docker compose exec -T web node server/offsite.ts "$(date +%F)" < "$file"; fi
