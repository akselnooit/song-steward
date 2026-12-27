#!/bin/sh
# Wpisuje na serwer sekret, którego nie wolno podawać na czacie. Nie pokazuje go na ekranie
# i nie zostawia w historii poleceń.
#   ./set-secret.sh telegram    token bota od @BotFather
#   ./set-secret.sh email       skrzynka Gmail, z której idą kody (hasło aplikacji)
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

case "${1:-}" in
  telegram)
    ask_secret 'Wklej token od @BotFather i naciśnij Enter'
    printf '%s' "$secret" | grep -Eq '^[0-9]{6,}:[A-Za-z0-9_-]{30,}$' || { echo 'To nie wygląda na token. Nic nie zmieniam.'; exit 1; }
    # Token idzie przez plik konfiguracji curla, żeby nie było go widać na liście procesów.
    bot=$(printf 'url = "https://api.telegram.org/bot%s/getMe"' "$secret" | curl -fsS -K - | sed -n 's/.*"username":"\([^"]*\)".*/\1/p') || true
    [ -n "$bot" ] || { echo 'Telegram nie zna tego tokenu. Nic nie zmieniam.'; exit 1; }
    save TELEGRAM_BOT_TOKEN "$secret"
    docker compose up --detach web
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
    docker compose up --detach web
    echo "Gotowe: kody będą przychodzić z $address. Zaloguj się kodem, żeby to sprawdzić."
    ;;
  supabase)
    ask_secret 'Wklej adres postgresql://backup_ro... i naciśnij Enter'
    printf '%s' "$secret" | grep -Eq "^postgres(ql)?://[^']+$" || { echo 'To nie wygląda na adres bazy. Nic nie zmieniam.'; exit 1; }
    printf '%s' "$secret" > .supabase-url
    echo 'Zapisane. Dane przenosi ./import.sh'
    ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
