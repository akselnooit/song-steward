#!/bin/sh
# Wpisuje na serwer sekret, którego nie wolno podawać na czacie. Nie pokazuje go na ekranie
# i nie zostawia w historii poleceń.
#   ./set-secret.sh telegram    token bota od @BotFather
#   ./set-secret.sh email       skrzynka Gmail, z której idą kody (hasło aplikacji)
#   ./set-secret.sh google      klient OAuth z Google Cloud (kopie na Dysku)
#   ./set-secret.sh supabase    adres bazy Supabase tylko do odczytu (do przeniesienia danych)
set -eu
cd "$(dirname "$0")"
umask 077

ask_secret() {
  printf '%s: ' "$1"
  stty -echo 2> /dev/null || true
  read -r secret
  stty echo 2> /dev/null || true
  echo
}
save() {
  grep -v "^$1=" .env > .env.new || true
  # Apostrofy: compose nie może interpretować znaków takich jak $ w haśle.
  printf "%s='%s'\n" "$1" "$2" >> .env.new
  mv .env.new .env
}

restart_web() {
  # Dopóki adres czeka na zatwierdzenie, uruchomienie strony popsułoby link; ruszy sama z nowym .env.
  if docker ps --format '{{.Names}}' | grep -qx song-steward-login; then
    echo 'Zapisane. Zadziała, gdy zatwierdzisz adres w Tailscale.'
    exit 0
  fi
  docker compose up --detach web
}

case "${1:-}" in
  telegram)
    ask_secret 'Wklej token od @BotFather i naciśnij Enter'
    printf '%s' "$secret" | grep -Eq '^[0-9]{6,}:[A-Za-z0-9_-]{30,}$' || { echo 'To nie wygląda na token. Nic nie zmieniam.'; exit 1; }
    # Token idzie przez plik konfiguracji curla, żeby nie było go widać na liście procesów.
    bot=$(printf 'url = "https://api.telegram.org/bot%s/getMe"' "$secret" | curl -fsS -K - | sed -n 's/.*"username":"\([^"]*\)".*/\1/p') || true
    [ -n "$bot" ] || { echo 'Telegram nie zna tego tokenu. Nic nie zmieniam.'; exit 1; }
    save TELEGRAM_BOT_TOKEN "$secret"
    restart_web
    echo "Gotowe: logowanie przez @$bot."
    ;;
  email)
    printf 'Adres Gmail, z którego mają iść kody: '
    read -r address
    ask_secret 'Hasło aplikacji (16 liter) i Enter'
    secret=$(printf '%s' "$secret" | tr -d ' ')
    printf '%s' "$address" | grep -Eq "^[^@ ']+@[^@ ']+$" || { echo 'To nie wygląda na adres. Nic nie zmieniam.'; exit 1; }
    printf '%s' "$secret" | grep -Eq '^[a-z]{16}$' || { echo 'Hasło aplikacji ma 16 liter. Nic nie zmieniam.'; exit 1; }
    save SMTP_HOST smtp.gmail.com
    save SMTP_PORT 465
    save SMTP_USER "$address"
    save SMTP_PASSWORD "$secret"
    restart_web
    echo "Gotowe: kody będą przychodzić z $address. Zaloguj się kodem, żeby to sprawdzić."
    ;;
  google)
    printf 'Identyfikator klienta (…apps.googleusercontent.com): '
    read -r client
    ask_secret 'Tajny klucz klienta i Enter'
    printf '%s' "$client" | grep -Eq '^[0-9a-z-]+\.apps\.googleusercontent\.com$' || { echo 'To nie wygląda na identyfikator klienta. Nic nie zmieniam.'; exit 1; }
    printf '%s' "$secret" | grep -Eq '^[A-Za-z0-9_-]{20,}$' || { echo 'To nie wygląda na tajny klucz. Nic nie zmieniam.'; exit 1; }
    save GOOGLE_CLIENT_ID "$client"
    save GOOGLE_CLIENT_SECRET "$secret"
    restart_web
    echo 'Gotowe. Teraz w aplikacji: Ustawienia, Kopie zapasowe, Połącz Dysk Google.'
    ;;
  supabase)
    ask_secret 'Wklej adres postgresql://backup_ro... i naciśnij Enter'
    printf '%s' "$secret" | grep -Eq "^postgres(ql)?://[^']+$" || { echo 'To nie wygląda na adres bazy. Nic nie zmieniam.'; exit 1; }
    # Panel Supabase podaje adres właściciela bazy; tu wystarcza rola tylko do odczytu.
    secret=$(printf '%s' "$secret" | sed 's#//postgres\.#//backup_ro.#')
    echo 'Sprawdzam połączenie...'
    if ! PGURL="$secret" docker run --rm --env PGURL postgres:18-alpine sh -c 'psql "$PGURL" -qAtc "SELECT 1"' > /dev/null 2>&1; then
      echo 'Supabase odrzuca ten adres albo hasło roli backup_ro. Nic nie zapisuję.'
      exit 1
    fi
    printf '%s' "$secret" > .supabase-url
    echo 'Zapisane, połączenie działa. Dane przenosi ./import.sh'
    ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
