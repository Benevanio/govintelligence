#!/bin/sh
set -eu

DB_HOST="${DB_HOST:-db}"
DB_PORT="${DB_PORT:-5432}"
DB_WAIT_TIMEOUT="${DB_WAIT_TIMEOUT:-60}"
REDIS_HOST="${REDIS_HOST:-redis}"
REDIS_PORT="${REDIS_PORT:-6379}"
REDIS_WAIT_TIMEOUT="${REDIS_WAIT_TIMEOUT:-30}"
PRISMA_BIN="/app/node_modules/.bin/prisma"

log() {
  printf '[entrypoint] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

err() {
  printf '[entrypoint] %s ERRO: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

if [ -z "${DATABASE_URL:-}" ]; then
  err "DATABASE_URL nao definida."
  exit 1
fi

case "$DATABASE_URL" in
  *@localhost*|*@127.0.0.1*)
    err "DATABASE_URL aponta para localhost dentro do container. Use o host de servico 'db'."
    exit 1
    ;;
esac

wait_for_tcp() {
  host="$1"
  port="$2"
  label="$3"
  max="$4"
  i=0
  while [ "$i" -lt "$max" ]; do
    if nc -z -w 2 "$host" "$port" 2>/dev/null; then
      log "$label acessivel em $host:$port"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  err "$label nao respondeu em $host:$port apos ${max}s"
  return 1
}

wait_for_db_ready() {
  max="$1"
  i=0
  while [ "$i" -lt "$max" ]; do
    if printf 'SELECT 1;\n' | "$PRISMA_BIN" db execute --stdin --schema=/app/prisma/schema.prisma >/dev/null 2>&1; then
      log "PostgreSQL pronto para consultas"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  err "PostgreSQL nao ficou pronto para consultas apos ${max}s"
  return 1
}

if [ ! -x "$PRISMA_BIN" ]; then
  err "Binario do Prisma nao encontrado ou sem permissao de execucao em $PRISMA_BIN"
  exit 1
fi

wait_for_tcp "$DB_HOST" "$DB_PORT" "PostgreSQL" "$DB_WAIT_TIMEOUT"
wait_for_db_ready "$DB_WAIT_TIMEOUT"

if [ "${REDIS_ENABLED:-true}" = "true" ] || [ "${REDIS_ENABLED:-true}" = "1" ]; then
  wait_for_tcp "$REDIS_HOST" "$REDIS_PORT" "Redis" "$REDIS_WAIT_TIMEOUT" || \
    log "AVISO: Redis indisponivel em $REDIS_HOST:$REDIS_PORT; seguindo em modo degradado"
fi

if [ "${RUN_MIGRATIONS:-true}" = "true" ] || [ "${RUN_MIGRATIONS:-true}" = "1" ]; then
  log "Aplicando migrations (prisma migrate deploy)"
  if ! "$PRISMA_BIN" migrate deploy --schema=/app/prisma/schema.prisma; then
    err "prisma migrate deploy falhou. Nenhum fallback destrutivo sera executado."
    exit 1
  fi
  log "Migrations aplicadas com sucesso"
else
  log "Migrations ignoradas (RUN_MIGRATIONS=${RUN_MIGRATIONS:-false})"
fi

if [ "${RUN_SEED:-false}" = "true" ] || [ "${RUN_SEED:-false}" = "1" ]; then
  if [ -f /app/dist/database/seed.js ]; then
    log "Verificando dados iniciais"
    if ! node /app/dist/database/seed.js; then
      log "AVISO: seed falhou (nao critico)"
    fi
  else
    log "AVISO: /app/dist/database/seed.js nao encontrado; seed ignorado"
  fi
fi

if [ ! -w /app/uploads ]; then
  err "Diretorio /app/uploads sem permissao de escrita para usuario $(id -un)"
  exit 1
fi

log "Iniciando backend em ${HOST:-0.0.0.0}:${PORT:-3001} como $(id -un)"
exec "$@"
