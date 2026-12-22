#!/usr/bin/env bash
# Guarda una copia al encender y luego una cada día a las 2 de la mañana. Borra las que pasan de DIAS_A_GUARDAR.
set -uo pipefail
umask 077
trap 'exit 0' TERM INT
copiar() {
  local destino="/copias/chiflitos-$(date +%Y-%m-%d_%H%M%S).dump" temporal=/copias/.en-proceso
  # Se escribe con otro nombre y se revisa: una copia a medias nunca parece buena.
  if pg_dump --format=custom --no-owner --file="$temporal" && pg_restore --list "$temporal" > /dev/null; then
    mv "$temporal" "$destino"
    echo "Copia guardada: $(basename "$destino")"
    find /copias -maxdepth 1 -name 'chiflitos-*.dump' -mtime "+${DIAS_A_GUARDAR:-30}" -delete
  else
    rm -f "$temporal"
    echo "ERROR: no se pudo guardar la copia. Las anteriores se conservan." >&2
    return 1
  fi
}
[ "${1:-}" = una ] && { copiar; exit; }
while true; do
  if copiar; then sleep $(( $(date -d 'tomorrow 02:00' +%s) - $(date +%s) )) & else sleep 600 & fi
  wait $!
done
