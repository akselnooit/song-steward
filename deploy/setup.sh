#!/bin/sh
# Pierwsze uruchomienie: losuje hasła do .env. Istniejącego pliku nie rusza.
#   ./setup.sh https://song-steward.<tailnet>.ts.net
set -eu
cd "$(dirname "$0")"
umask 077
[ -n "${1:-}" ] || { echo "Podaj adres aplikacji: ./setup.sh https://..."; exit 1; }
[ ! -e .env ] || { echo ".env już istnieje, nic nie zmieniam."; exit 0; }
{
  echo "PUBLIC_URL=$1"
  for name in POSTGRES_PASSWORD WEB_DB_PASSWORD REST_DB_PASSWORD JWT_SECRET; do
    echo "$name=$(openssl rand -hex 32)"
  done
} > .env
echo "Gotowe: .env utworzony."
