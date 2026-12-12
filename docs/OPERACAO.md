# Operação — GovIntelligence em produção

Runbook para subir do zero, operar e recuperar o GovIntelligence
(antes `observatorio-gastos-publicos`). Sem atalhos escondidos: onde algo
depende de configuração externa, está dito.

## 1. Pré-requisitos

- Servidor Linux com Docker Engine + plugin Compose.
- Domínio apontando para o servidor (para HTTPS).
- Caddy **ou** Nginx + certbot no host (exemplos em `deploy/`).

## 2. Configurar o `.env`

```bash
git clone https://github.com/Benevanio/govintelligence.git
cd govintelligence
cp .env.example .env
```

Preencha no mínimo (sem valor padrão — o Compose falha sem eles):

| Variável | Como gerar / valor |
| --- | --- |
| `POSTGRES_PASSWORD` | senha forte, ex. `openssl rand -hex 24` |
| `REDIS_PASSWORD` | idem (obrigatória no compose de produção) |
| `AUTH_SECRET` | `openssl rand -hex 32` (≥32 caracteres) |
| `CORS_ORIGIN` | domínio público, ex. `https://govintelligence.exemplo.com` |

Opcionais importantes: `AI_API_KEY`/`AI_MODEL` (sem eles a IA responde
503 declarado), `ALERT_WEBHOOK_URL`/`ALERT_WEBHOOK_SECRET`,
`GOOGLE_CSE_API_KEY`/`GOOGLE_CSE_CX` (OSINT), limites de rate limit,
`DASHBOARD_CACHE_TTL_SECONDS` (padrão 60), `TRUST_PROXY_HOPS` (1 atrás
de um proxy reverso).

## 3. Subir

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

O entrypoint do backend espera banco/Redis e aplica as migrations
(`prisma migrate deploy`) antes de subir — inclusive a migration de
índices da Fase 6. Banco, Redis e backend **não** publicam portas no
host; o frontend escuta só em `127.0.0.1:8080`.

Conferir saúde:

```bash
curl -fsS http://127.0.0.1:8080/healthz
docker compose -f docker-compose.prod.yml exec backend wget -qO- http://127.0.0.1:3001/health/ready
```

`/health/live` = processo vivo; `/health/ready` = banco **e** Redis
(quando habilitado) respondendo; `/health` = visão completa.
Degradação de dependência gera `Alert` interno deduplicado
(`service_degradation:*`), resolvido na recuperação.

## 4. HTTPS (proxy reverso)

- **Caddy** (recomendado, certificado automático): copie
  `deploy/Caddyfile.example`, troque o domínio, `caddy run`.
- **Nginx**: copie `deploy/nginx-https.example.conf`, troque o domínio
  e emita o certificado com certbot.

O cookie de sessão é `Secure` em produção — **sem HTTPS o login não
persiste**. Não exponha a porta 8080 direto na internet.

## 5. Criar o primeiro admin

Não existe senha padrão. Com a stack de pé:

```bash
docker compose -f docker-compose.prod.yml exec backend node dist/scripts/create-admin.js
```

(Siga os prompts do script; ele pede e-mail, nome e senha.)
Leitura pública funciona sem login; login é só operação/admin.

## 6. Configurar apoio voluntário (Pix) e IA

- **Pix/apoio**: logado como admin, em **Admin → Configurações**
  (`/admin/settings`): chave Pix, payload/QR, link de apoio, meta
  mensal, textos de custo/infraestrutura, mostrar/ocultar o módulo.
  Arrecadado só aparece com integração confiável — nunca é estimado.
- **IA**: defina `AI_API_KEY`, `AI_MODEL` (e `AI_BASE_URL` se não for
  OpenAI) no `.env` e recrie o backend
  (`docker compose -f docker-compose.prod.yml up -d backend`).
  Sem chave, os endpoints de IA declaram indisponibilidade (503).

## 7. Primeira coleta — Porto da Folha via PNCP

1. (Opcional, recomendado) `RUN_SEED=true` na primeira subida para
   semear catálogo de APIs + municípios reais; depois volte a `false`.
   Seed de exemplo fictício nunca roda em produção.
2. Logado como admin/analyst, confira o município Porto da Folha/SE
   (código IBGE) em **Municípios**; crie se não existir.
3. Dispare a coleta do período desejado em **Coletas** (adapter PNCP
   para licitações/contratos nacionais; portal municipal quando
   configurado). Acompanhe progresso e logs da coleta — falha de fonte
   aparece no log, nunca é escondida nem preenchida com estimativa.
4. Confira o resultado no dashboard e na página do município, sempre
   com link de volta à fonte.

## 8. Agendamentos

Em **Agendamentos** (admin): crie coletas recorrentes por
município/fonte com frequência; o worker executa os vencidos e registra
histórico. Health checks do catálogo rodam pelo monitoramento de APIs;
alertas aparecem no dashboard (e no webhook, se configurado).

## 9. Backup e recuperação

```bash
npm run backup        # = scripts/backup.sh docker-compose.prod.yml
ls -lh backups/       # .dump (pg_dump -Fc) + .sha256
```

- Retenção: `BACKUP_RETENTION_DAYS` (padrão 14), diretório
  `BACKUP_DIR` (padrão `./backups`). Agende no cron do host, ex.:
  `15 3 * * * cd /opt/govintelligence && ./scripts/backup.sh docker-compose.prod.yml`
- Copie os dumps para fora do servidor (backup só local não é backup).

Restore (destrutivo, pede confirmação digitada):

```bash
./scripts/restore.sh backups/govintelligence-AAAAMMDD-HHMMSS.dump docker-compose.prod.yml
```

O script confere o checksum, para o backend, roda
`pg_restore --clean --if-exists` e sobe backend/frontend de novo
(migrations reaplicadas no entrypoint). **Teste o restore** num
ambiente descartável antes de precisar dele de verdade.

> Status honesto: backup/restore foram escritos e revisados, mas não
> executados no sandbox da Fase 6 (sem Docker). O primeiro teste real
> é item do checklist de subida.

## 10. Observabilidade

- **Logs**: JSON (pino) com `reqId` em toda linha; header
  `X-Request-Id` na resposta. `docker compose -f docker-compose.prod.yml logs -f backend`
- **Métricas**: `GET /metrics` (Prometheus), **só admin** — raspe com
  um token Bearer de admin ou via rede interna. Inclui requisições por
  rota, erros, 429s, uptime, `gov_dependency_up` e modo do rate
  limiter (`gov_rate_limit_redis`).
- **Rate limiting**: contador compartilhado no Redis; se o Redis cair,
  degrada para memória por processo e declara no header
  `X-RateLimit-Mode: memory`.

## 11. Troubleshooting

| Sintoma | Causa provável / ação |
| --- | --- |
| Compose falha com `defina ... no .env` | Variável obrigatória ausente — ver seção 2. |
| Backend não sobe, log de `AUTH_SECRET` | Segredo curto/placeholder em produção. Gere `openssl rand -hex 32`. |
| Login não persiste | Site sem HTTPS (cookie `Secure`) ou `CORS_ORIGIN` errado. |
| 403 `CSRF_TOKEN_INVALID` em escrita | Frontend antigo em cache ou cookie `gov_csrf` bloqueado; recarregue e relogue. |
| `/health/ready` 503 | Banco ou Redis fora — `docker compose ... ps` e logs; alerta de degradação foi gerado. |
| Coleta falha com `SSRF_BLOCKED` | URL da fonte resolve para IP privado/interno — é a proteção funcionando; confira a URL cadastrada. |
| IA responde 503 | `AI_API_KEY`/`AI_MODEL` não configurados (declarado, não é bug). |
| Dashboard desatualizado por até 1 min | Cache do overview (`DASHBOARD_CACHE_TTL_SECONDS=60`); headers `X-Cache*` mostram o modo. |

## 12. Atualizar

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

Migrations novas são aplicadas no entrypoint. Faça backup **antes**
de atualizar.
