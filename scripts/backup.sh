#!/bin/sh
# Backup do PostgreSQL via Docker Compose (Fase 6).
# Uso: ./scripts/backup.sh [arquivo-compose]
# Variáveis: BACKUP_DIR (padrão ./backups), BACKUP_RETENTION_DAYS (padrão 14),
# POSTGRES_USER/POSTGRES_DB (lidos do .env pelo Compose).
set -eu
COMPOSE_FILE="${1:-docker-compose.prod.yml}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/govintelligence-$STAMP.dump"
echo "[backup] gerando $OUT via $COMPOSE_FILE"
# Formato custom (-Fc): comprimido e restaurável seletivamente com pg_restore.
docker compose -f "$COMPOSE_FILE" exec -T db \
  pg_dump -U "${POSTGRES_USER:-observatorio}" -d "${POSTGRES_DB:-observatorio}" -Fc \
  > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
# Checksum p/ conferir integridade antes de restaurar.
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUT" > "$OUT.sha256"
fi
echo "[backup] ok: $OUT ($(du -h "$OUT" | cut -f1))"
# Retenção configurável: apaga dumps mais velhos que N dias.
if [ "$RETENTION_DAYS" -gt 0 ] 2>/dev/null; then
  find "$BACKUP_DIR" -name 'govintelligence-*.dump' -mtime +"$RETENTION_DAYS" -print -delete
  find "$BACKUP_DIR" -name 'govintelligence-*.dump.sha256' -mtime +"$RETENTION_DAYS" -delete
  echo "[backup] retenção: mantidos últimos $RETENTION_DAYS dias em $BACKUP_DIR"
fi
