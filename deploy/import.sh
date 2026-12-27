#!/bin/sh
# Przenosi dane z Supabase do bazy na tym serwerze. W Supabase tylko czyta.
# Można powtarzać: za każdym razem podmienia pieśni, tagi i nabożeństwa na świeżą kopię,
# a użytkowników, ich logowanie i połączenia z prowadzącymi zostawia.
set -eu
cd "$(dirname "$0")"
umask 077
export LC_ALL=C   # `sort` i `comm` muszą zgadzać się co do kolejności
[ -s .supabase-url ] || { echo 'Najpierw: ./set-secret.sh supabase'; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PGURL="$(cat .supabase-url)"
source_db() { docker run --rm -i --env PGURL postgres:18-alpine sh -c "$1"; }
target_db() { docker compose exec -T database psql -v ON_ERROR_STOP=1 -qAtX -U songsteward songsteward "$@"; }

tables='collections songs tag_categories tags song_tags locations service_categories worship_leaders services service_songs'
columns_sql="SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"

echo '1. Pełna kopia Supabase'
mkdir -p backups
dump="backups/supabase-$(date +%F-%H%M).sql.gz"
source_db 'pg_dump "$PGURL" --schema=public --no-owner --no-privileges --enable-row-security' | gzip > "$dump"
[ "$(gzip -dc "$dump" | tail -n 8 | grep -c 'dump complete')" -ge 1 ]
echo "   $dump"

echo '2. Porównanie kolumn'
source_db "psql \"\$PGURL\" -qAtX -c \"$columns_sql\"" | grep -v '^schema_migrations\.' | sort > "$work/source"
target_db -c "$columns_sql" | grep -v '^schema_migrations\.' | sort > "$work/target"
printf 'worship_leaders.email\n' > "$work/known"
if [ -n "$(comm -3 "$work/source" "$work/target" | tr -d '\t' | grep -vxF -f "$work/known")" ]; then
  echo '   Bazy mają różne kolumny, przerywam:'
  comm -3 "$work/source" "$work/target"
  exit 1
fi

echo '3. Pobieranie danych'
{
  echo 'BEGIN;'
  echo 'CREATE TEMP TABLE links AS SELECT id, auth_user_id FROM public.worship_leaders WHERE auth_user_id IS NOT NULL;'
  echo "TRUNCATE $(for t in $tables; do printf 'public.%s,' "$t"; done | sed 's/,$//');"
} > "$work/import.sql"
# psql wypisze z tego `\.`, czyli koniec danych COPY.
end="\\echo '\\\\.'"
# Jedna migawka na wszystkie tabele: zapis w trakcie nie rozjedzie powiązań.
{
  echo 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;'
  for t in $tables; do
    cols=$(grep "^$t\." "$work/target" | cut -d. -f2 | grep -vx auth_user_id | paste -sd,)
    printf '%s\n' "\\echo 'COPY public.$t ($cols) FROM stdin;'"
    echo "COPY (SELECT $cols FROM public.$t) TO STDOUT;"
    printf '%s\n' "$end"
  done
  printf '%s\n' "\\echo 'CREATE TEMP TABLE people (leader UUID, name TEXT, email TEXT);'" "\\echo 'COPY people FROM stdin;'"
  echo "COPY (SELECT id, name, lower(trim(email)) FROM public.worship_leaders WHERE email LIKE '%@%') TO STDOUT;"
  printf '%s\n' "$end"
  echo 'COMMIT;'
} > "$work/export.sql"
source_db 'psql "$PGURL" -v ON_ERROR_STOP=1 -qAtX -f -' < "$work/export.sql" >> "$work/import.sql"
cat >> "$work/import.sql" <<'SQL'
UPDATE public.worship_leaders l SET auth_user_id = k.auth_user_id FROM links k WHERE k.id = l.id;
-- Prowadzący z adresem e-mail miał konto, więc dostaje je i tutaj.
INSERT INTO auth.users (name, email)
  SELECT p.name, p.email FROM people p JOIN public.worship_leaders l ON l.id = p.leader
   WHERE l.auth_user_id IS NULL ON CONFLICT (email) DO NOTHING;
UPDATE public.worship_leaders l SET auth_user_id = u.id
  FROM people p JOIN auth.users u ON u.email = p.email
 WHERE p.leader = l.id AND l.auth_user_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.worship_leaders o WHERE o.auth_user_id = u.id);
COMMIT;
SQL

echo '4. Zapis (całość albo nic)'
./backup.sh przed-importem
target_db -f - < "$work/import.sql"

echo '5. Porównanie liczby wierszy i treści'
status=0
for t in $tables; do
  cols=$(grep "^$t\." "$work/target" | cut -d. -f2 | grep -vx auth_user_id | paste -sd,)
  sql="SELECT count(*) || ' ' || coalesce(md5(string_agg(h, '' ORDER BY h)), '-') FROM (SELECT md5(ROW($cols)::text) AS h FROM public.$t) x"
  a=$(source_db "psql \"\$PGURL\" -qAtX -c \"SET TIME ZONE 'UTC'\" -c \"$sql\"")
  b=$(target_db -c "SET TIME ZONE 'UTC'" -c "$sql")
  if [ "$a" = "$b" ]; then echo "   $t: ${a%% *}, zgodne"; else echo "   $t: RÓŻNICA (Supabase $a, tutaj $b)"; status=1; fi
done
exit $status
