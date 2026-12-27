#!/bin/sh
# Jednorazowo: podpina adres aplikacji do Tailscale. Wypisuje link do zatwierdzenia i czeka
# w tle do 3 dni; po zatwierdzeniu samo uruchamia aplikację. Osobny kontener, bo zwykły
# `address` bez zatwierdzenia restartuje się co minutę i za każdym razem zmienia link.
set -eu
cd "$(dirname "$0")"
login=song-steward-login
ts() { docker exec "$login" tailscale --socket=/tmp/tailscaled.sock "$@"; }

if [ "${1:-}" = wait ]; then
  i=0
  until ts status --json 2> /dev/null | grep -q '"BackendState": "Running"'; do
    i=$((i + 1))
    [ "$i" -lt 25920 ] || { echo "$(date -Is) nikt nie zatwierdził adresu"; docker rm -f "$login"; exit 1; }
    sleep 10
  done
  echo "$(date -Is) zatwierdzono"
  sleep 2
  docker stop "$login" > /dev/null
  docker rm "$login" > /dev/null
  # `web` korzysta z sieci kontenera `address`, więc musi powstać razem z nim.
  docker compose up --detach --force-recreate address web
  echo "$(date -Is) uruchomiono"
  exit 0
fi

docker compose stop web address
docker rm -f "$login" > /dev/null 2>&1 || true
docker run --detach --name "$login" --volume song-steward_address:/var/lib/tailscale --entrypoint tailscaled \
  tailscale/tailscale:v1.104.7 --tun=userspace-networking --statedir=/var/lib/tailscale --socket=/tmp/tailscaled.sock > /dev/null
sleep 3
docker exec --detach "$login" tailscale --socket=/tmp/tailscaled.sock up --hostname=song-steward --accept-dns=false --timeout=0
sleep 5
ts status 2>&1 | grep -o 'https://login.tailscale.com/[^ ]*' || ts status || true
nohup "./$(basename "$0")" wait > connect-address.log 2>&1 < /dev/null &
