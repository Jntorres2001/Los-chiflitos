#!/usr/bin/env bash
# Vuelve a una copia guardada. Reemplaza TODOS los datos actuales, pero antes guarda una copia de ellos.
# Uso:  bash scripts/restaurar.sh backups/chiflitos-2026-12-22_0200.dump
set -euo pipefail
archivo=$(realpath "${1:?Escribe qué copia quieres usar. Están en la carpeta backups}")
cd "$(dirname "$0")/.."
docker compose exec -T db pg_restore --list < "$archivo" > /dev/null || { echo "Ese archivo no es una copia válida. No se cambió nada."; exit 1; }
echo "Se van a reemplazar los datos actuales con los de: $(basename "$archivo")"
read -rp "Escribe SI para continuar: " si
[ "$si" = SI ] || { echo "No se cambió nada."; exit 1; }
docker compose stop app
trap 'docker compose start app' EXIT
docker compose exec -T copias bash /copia-diaria.sh una
# Primero se carga todo en una base aparte. Solo si sale bien se cambia por la actual.
sql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U chiflitos -d postgres -c "$1"; }
sql 'DROP DATABASE IF EXISTS chiflitos_nueva'
sql 'CREATE DATABASE chiflitos_nueva'
docker compose exec -T db pg_restore --exit-on-error --no-owner -U chiflitos -d chiflitos_nueva < "$archivo"
sql 'DROP DATABASE chiflitos WITH (FORCE)'
sql 'ALTER DATABASE chiflitos_nueva RENAME TO chiflitos'
echo "Listo: se restauró la copia."
