#!/bin/sh
# Pobiera najnowszą wersję aplikacji. Cron uruchamia to co dwie minuty; odzywa się tylko,
# gdy było coś nowego. Przed zmianą wersji robi kopię bazy, bo nowa wersja może ją przebudować.
set -eu
cd "$(dirname "$0")"

exec 9> .update.lock
flock -n 9 || exit 0

image=ghcr.io/akselnooit/song-steward:latest
running=$(docker compose ps --quiet web | xargs -r docker inspect --format '{{.Image}}')
docker compose pull --quiet web
newest=$(docker image inspect --format '{{.Id}}' "$image")
[ "$running" = "$newest" ] && exit 0

./backup.sh przed-aktualizacja
docker compose up --detach migrate rest web > .update.log 2>&1 || { cat .update.log; exit 1; }
echo "$(date -Is) zaktualizowano do $newest"
if [ -n "$running" ]; then docker image rm "$running" > /dev/null 2>&1 || true; fi
