#!/bin/sh
# Restore do PostgreSQL via Docker Compose (Fase 6). DESTRUTIVO: substitui
# os dados atuais do banco. Exige confirmação explícita.
# Uso: ./scripts/restore.sh backups/govintelligence-AAAAMMDD-HHMMSS.dump [arquivo-compose]
set -eu
DUMP="${1:?informe o arquivo .dump gerado pelo backup.sh}"
COMPOSE_FILE="${2:-docker-compose.prod.yml}"
[ -f "$DUMP" ] || { echo "Arquivo não encontrado: $DUMP" >&2; exit 1; }
if [ -f "$DUMP.sha256" ] && command -v sha256sum >/dev/null 2>&1; then
  echo "[restore] conferindo checksum"
  sha256sum -c "$DUMP.sha256"
fi
printf 'Isso SUBSTITUI os dados atuais do banco. Digite RESTAURAR para continuar: '
read -r CONFIRM
[ "$CONFIRM" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }
echo "[restore] parando backend (banco e redis seguem de pé)"
docker compose -f "$COMPOSE_FILE" stop backend || true
echo "[restore] pg_restore --clean --if-exists"
docker compose -f "$COMPOSE_FILE" exec -T db \
  pg_restore -U "${POSTGRES_USER:-observatorio}" -d "${POSTGRES_DB:-observatorio}" \
  --clean --if-exists --no-owner < "$DUMP"
echo "[restore] subindo backend (migrations reaplicadas no entrypoint)"
docker compose -f "$COMPOSE_FILE" up -d backend frontend
echo "[restore] ok. Confira: curl -fsS http://127.0.0.1/health/ready (ou o domínio)"
