#!/usr/bin/env bash
# Instala el sistema, o lo actualiza si ya estaba instalado (sin tocar los datos).
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose version > /dev/null 2>&1 || { echo "Falta Docker. Instálalo con:  curl -fsSL https://get.docker.com | sh"; exit 1; }
if [ ! -f .env ]; then
  read -rp "Dominio que apunta a este servidor (Enter = probar sin dominio): " dominio
  seguras=true
  [ -n "$dominio" ] || { dominio=":80"; seguras=false; }
  umask 077
  printf 'DIRECCION=%s\nSECURE_COOKIES=%s\nDB_PASSWORD=%s\nSETUP_CODE=%s\nDIAS_A_GUARDAR=30\n' \
    "$dominio" "$seguras" "$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')" "$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')" > .env
fi
docker compose up -d --build --wait
valor() { sed -n "s/^$1=//p" .env; }
echo
echo "¡Listo! El sistema está funcionando."
if [ "$(valor DIRECCION)" = ":80" ]; then echo "Entra a:  http://LA-IP-DE-ESTE-SERVIDOR"; else echo "Entra a:  https://$(valor DIRECCION)"; fi
echo "Código de instalación (solo se pide la primera vez):  $(valor SETUP_CODE)"
