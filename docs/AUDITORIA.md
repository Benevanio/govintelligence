# Auditoria — do Observatório ao GovIntelligence

Auditoria realizada em 2026-12-12 sobre o repositório
`observatorio-gastos-publicos` (branch `master`), antes da expansão para a
plataforma GovIntelligence. Método: leitura integral do backend e do
frontend, schema/migrations, Docker, dependências e rotas. Não há skills do
projeto no repositório (nenhum `SKILL.md`, `AGENTS.md` ou equivalente) —
registrado como achado de governança, não como bloqueio.

## Diagnóstico em uma frase

O sistema é um observatório municipal funcional e bem organizado para o
escopo original (coleta resiliente, análise com linguagem responsável,
dashboard por município), mas **não está pronto para exposição pública**:
não tem autenticação, o probe de portais era um SSRF aberto, o seed injeta
dados fictícios e o build da `master` estava quebrado por um módulo
faltante. A fundação de dados (adapters, proveniência, deduplicação) é boa
e deve ser preservada e estendida — não reescrita.

## Funcionalidades existentes (preservar)

- **Coleta assíncrona**: `CollectionWorker` com claim atômico
  `pending → running`, progresso, logs por coleta e correlação.
- **Cliente HTTP de portais** (`portalHttp`): timeout, retry com backoff e
  jitter, limite de concorrência por host, cache Redis opcional, teto de
  tamanho de resposta, erros classificados, log sem segredos. É a peça mais
  madura do backend e vira a base de todos os coletores futuros.
- **Diagnóstico de portal**: DNS/TCP/TLS/HTTP separados, com métricas.
- **Adapters**: Porto da Folha (scraping HTML de licitações), genérico
  (fallback honesto) e, a partir desta rodada, PNCP (API nacional).
- **Importação por planilha** XLSX/CSV com detecção de colunas.
- **Analyzer** com regras R01–R10 e linguagem "merece análise documental",
  nunca acusação — alinhado ao inegociável do GovIntelligence.
- **Exportações** XLSX/CSV/PDF, API REST por recurso, health checks.
- **Frontend** React+Vite+Tailwind+Recharts: dashboard, municípios,
  licitações, contratos/fornecedores/pagamentos, coletas, indicadores.
- **Infra**: Docker Compose com healthchecks em cadeia, volumes
  persistentes, migrations aplicadas na subida, entrypoint que falha alto
  em vez de esconder erro.

## Achados críticos

1. **Sem autenticação nem autorização (corrigido na rodada de fundação).**
   Auth com senha em hash scrypt (`node:crypto`, N=131072 — sem dependência
   nativa nova), JWT HS256 com sessão revogável no banco (`User`,
   `AuthSession`, `AuditLog`; só o hash do token é persistido), papéis
   `admin`/`analyst`/`viewer` aplicados por política central
   (`backend/src/modules/auth/rbac.ts`) em hook global: leitura pública só
   de dados coletados (municípios, licitações, contratos, fornecedores,
   pagamentos, achados, analytics GET, catálogo GET, health); escrita
   operacional exige analyst+, administração (municípios, exclusões, logs,
   diagnóstico) exige admin, exports exigem login. Produção sem
   `AUTH_SECRET` forte (≥32 caracteres) não sobe. Primeiro admin via CLI
   (`auth:create-admin`), sem senha padrão. Ações sensíveis vão para
   `audit_logs` sem senha/token/corpo. Frontend com login, guarda de rotas
   administrativas e papel visível.
2. **SSRF no probe de portais (corrigido nesta rodada).**
   `POST /api/diagnostics/portals/probe` aceitava qualquer URL e fazia
   DNS+TCP+TLS+HTTP nela — inclusive `localhost`, rede interna do Docker
   e metadata de nuvem. Agora passa pela guarda anti-SSRF
   (`backend/src/lib/security/ssrf-guard.ts`): só http/https, sem
   credenciais, hostname interno e IP privado/reservado bloqueados, DNS
   resolvido e validado. Débitos restantes: janela TOCTOU de DNS
   rebinding e redirects do cliente HTTP (health check já usa
   `maxRedirects: 0`; adapters de coleta ainda seguem até 5).
3. **Seed com dados fictícios em caminho de produção (corrigido).**
   `RUN_SEED` agora é `false` por padrão (Compose, entrypoint, Dockerfile,
   `.env.example`). O seed real insere só catálogo de APIs validado e
   municípios reais. Dados de exemplo só com `SEED_SAMPLE_DATA=true` **e**
   fora de produção, marcados com prefixo `[EXEMPLO]`/`SAMPLE-`.
4. **Build da master quebrado (corrigido nesta rodada).** `main.ts`
   importava `./modules/logs/logs.routes`, inexistente no repositório.
   Causa raiz: o `.gitignore` tinha a regra `logs/`, que engoliu o módulo
   inteiro. Criada a rota mínima de leitura do `SystemLog` no padrão das
   demais e adicionada exceção no `.gitignore`.
5. **Segredos padrão no Compose/.env.example (corrigido).** Sem senha
   padrão: Compose exige `POSTGRES_PASSWORD` e `AUTH_SECRET` via
   `${VAR:?}` e falha se ausentes. Postgres/Redis publicam só em
   `127.0.0.1`. `CORS_ORIGIN="*"` em produção agora é erro de boot (não só
   aviso). Headers de segurança básicos em toda resposta da API
   (`nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, CORP,
   Permissions-Policy).
6. **Sem rate limiting na API (corrigido).** Janela fixa configurável por
   env: leitura por IP, escrita por IP e por usuário, login bem mais
   estrito por IP; respostas 429 com `Retry-After` e headers
   `X-RateLimit-*`. Limitação conhecida: contador em memória por processo —
   com múltiplas réplicas, migrar para o Redis da stack.

## Problemas estruturais e débitos

- **Cobertura de dados estreita**: só licitações de um município via
  scraping; contratos/pagamentos do adapter municipal retornam vazio;
  não havia servidores/folha, órgãos, receitas, empenhos, diárias,
  convênios nem sanções. Endereçado parcialmente nesta rodada (PNCP,
  modelos de servidor/folha/órgão, catálogo) — ver
  `docs/ARQUITETURA-DADOS.md`.
- **`Source` era um registro solto** por município, sem definição da fonte.
  Decisão: `ApiCatalogEntry` é a definição (instituição, URL, auth, rate
  limit, status, validação) e `Source` vira a instância de uso/coleta,
  ligada ao catálogo por `apiCatalogEntryId` opcional. Nada foi quebrado:
  coletas antigas seguem válidas sem o vínculo.
- **Proveniência incompleta**: faltava `collectedAt` nas entidades e hash
  de conteúdo/método. Adicionados `collectedAt`, `contentHash` e
  `collectionMethod` em licitações/contratos/pagamentos; `rawData` e
  `sourceUrl` já existiam.
- **Worker monolítico**: `CollectionWorker` mistura fila, seleção de
  adapter, persistência e log. Para a Fase 2, extrair persistência por
  entidade e um registro de adapters/coletores por fonte do catálogo.
- **Fila caseira sobre polling** no Postgres + Bull instalado mas não usado
  como fila principal. Funciona no volume atual; documentar a decisão
  antes de escalar (Redis já está na stack).
- **Sem testes de integração/contrato/segurança**: só unitários do analyzer
  (e agora PNCP, SSRF, hash de schema, circuit breaker). Faltam testes de
  rota, de resiliência com fonte fora do ar e de deduplicação.
- **Frontend sem área de catálogo/monitoramento/alertas** (Fase 5). Login,
  guarda de rotas e papel visível foram entregues na rodada de fundação.
- **Dependências**: stack moderna (Fastify 4, Prisma 5.22, React 19,
  Vite 8); `bull` e `node-cron` subutilizados; sem `@fastify/helmet` nem
  `@fastify/rate-limit`. Nenhuma dependência paga.
- **Governança**: sem arquivo `LICENSE` (README diz MIT), sem skills/ADRs
  do projeto, migrations manuais sem `prisma migrate dev` no fluxo —
  funciona, mas exige disciplina para schema e SQL não divergirem.

## Arquitetura proposta (GovIntelligence)

```text
Fontes oficiais ──► Coletores (adapters por fonte, portalHttp, anti-SSRF)
                         │  bronze: rawData + sourceUrl + collectedAt + hash
                         ▼
Catálogo de APIs ──► Monitoramento (health checks, incidentes, alertas)
(Institution,            │
 ApiCatalogEntry)        ▼
                    Silver normalizado (Postgres): municípios, órgãos,
                    licitações, contratos, pagamentos, servidores, folha,
                    fornecedores, fiscal agregado
                         │
                         ▼
                    Correlação + indicadores (gold) ──► API interna
                         │                                 │
                    IA com citações (Fase 4)          Dashboard (Fase 5)
                    OSINT público (Fase 3)            Auth/RBAC (Fase 1)
```

Decisões: manter Postgres+Redis (sem OpenSearch/object storage até haver
volume que justifique); workers assíncronos com agendamento por fonte;
histórico imutável de coletas e health checks; toda afirmação rastreável
até a fonte; anomalia nunca é rotulada como corrupção/fraude.

## Plano de execução por fases

1. **Fundação** — auditoria (este documento), catálogo de APIs +
   monitoramento + incidentes/alertas internos (implementado nesta
   rodada), anti-SSRF (implementado), **auth/RBAC e rate limiting
   (pendente, bloqueante para produção)**, seed sem dados fictícios por
   padrão (pendente).
2. **Integrações** — PNCP em produção de coleta (adapter pronto; validar
   contra a API real e promover status), folha de um município piloto via
   portal/TCE, SICONFI e IBGE como coletores, agendamento por fonte,
   histórico completo de coletas.
3. **Inteligência** — OSINT/Google Dorks só de conteúdo público, com
   robots/termos respeitados e biblioteca de consultas; indexação;
   comparação temporal; motor de correlação com grau de confiança.
4. **Análise** — IA com citações obrigatórias (fonte, URL, datas, trecho,
   confiança; fato ≠ inferência), anomalias, relatórios, alertas
   configuráveis com canais externos reais.
5. **Experiência** — dashboard nacional, mapa, busca global, telas de
   catálogo/monitoramento/alertas ligadas às rotas já criadas.
6. **Produção** — hardening, observabilidade, backup/recuperação testados,
   deploy documentado, revisão de licenças e LGPD.

## Riscos

- **Jurídico/LGPD**: folha de servidores é pública, CPF não — só mascarado,
  sem reconstrução. DATASUS e bases de saúde exigem avaliação própria.
- **Qualidade da fonte**: município pode não publicar, publicar atrasado
  ou em formato hostil; o sistema deve mostrar a falha, nunca preencher
  com estimativa disfarçada de dado.
- **Mudança de schema/versão das APIs**: mitigado por hash de schema,
  incidentes e `rawData` para reprocessamento.
- **Abuso da própria plataforma**: sem auth/rate limit, coleta e probe
  viram vetor de abuso — por isso são bloqueantes da Fase 1.
- **Escala de coleta**: 5.570 municípios exigem fila, checkpoint por
  janela e respeito a rate limits; não coletar tudo de uma vez.

## Critérios de aceite por módulo

- **Catálogo**: toda entrada tem instituição, URL oficial e status honesto;
  `operational` só com evidência de validação registrada; busca por
  texto/status/classificação/instituição funciona.
- **Monitoramento**: probe registra histórico mesmo em falha; mudança de
  schema gera incidente+alerta; circuit breaker pausa após falhas
  consecutivas; nenhum destino privado é sondado.
- **Coleta**: recoleta não duplica (chave `municipalityId+externalId`);
  todo registro tem `sourceUrl`, `collectedAt` e `rawData`; falha de fonte
  aparece no log da coleta, sem derrubar as demais fontes.
- **Transparência**: dashboard por município/órgão/período com caminho de
  volta à fonte; indicador nunca afirma irregularidade.
- **OSINT (Fase 3)**: só conteúdo público, robots/termos respeitados,
  origem e data registrados, nenhum dado pessoal sensível.
- **IA (Fase 4)**: nenhuma afirmação sem fonte/URL/data/trecho/confiança;
  conteúdo externo tratado como dado, nunca como instrução.
- **Segurança**: auth/RBAC por módulo, rate limiting, anti-SSRF, secrets
  fora do repositório, auditoria de ações de escrita.

## Status final por achado (Fase 6 — Produção, 2026-12-12)

Renomeação: o sistema passa a se chamar **GovIntelligence** (UI, título,
pacotes, docs, compose); `observatorio-gastos-publicos` é o nome
histórico de origem. Migrations e nomes internos de tabelas não foram
renomeados (sem benefício, com risco).

| # | Achado | Status final |
| --- | --- | --- |
| 1 | Sem autenticação/autorização | **Resolvido** (Fase 1) + Fase 6: sessão do frontend em cookie httpOnly + CSRF double-submit (HMAC da sessão); Bearer mantido p/ API; token fora do localStorage. |
| 2 | SSRF no probe / TOCTOU / redirects | **Resolvido**: lookup DNS pinado no momento da conexão (validar = conectar, Host/SNI preservados) no cliente de coleta, diagnóstico TCP/TLS e fetch OSINT; redirects seguidos manualmente e validados salto a salto; health check segue sem redirect. URLs de IA/webhook são configuração do operador (env), não entrada de usuário. |
| 3 | Seed fictício em produção | **Resolvido** (fundação); compose de produção força `SEED_SAMPLE_DATA=false`. |
| 4 | Build quebrado (módulo logs) | **Resolvido**; CI roda jest + tsc + build frontend + `prisma validate`. |
| 5 | Segredos padrão / CORS / headers | **Resolvido** + Fase 6: CSP (API fechada, SPA própria), HSTS sob HTTPS/produção, compose de produção sem portas internas e Redis com senha. |
| 6 | Sem rate limiting | **Resolvido**: contador compartilhado no Redis (Lua atômico), fallback memória declarado (`X-RateLimit-Mode`, `/metrics`). |
| — | Performance | Índices das consultas quentes (migration Fase 6), teto de paginação (200; exportação 10.000 declarada), cache do dashboard overview com TTL declarado (Redis/memória), rotas lazy no frontend. |
| — | Observabilidade | Logs JSON com request-id e redação de segredos, `GET /metrics` Prometheus só admin, readiness real banco/Redis, alerta de degradação reusando `Alert` (deduplicado, resolvido na recuperação). |
| — | Backup/recuperação | `scripts/backup.sh`/`restore.sh` via Compose (pg_dump -Fc, checksum, retenção configurável) + runbook. **Não executados no sandbox** (sem Docker) — testar restore é item de subida. |
| — | Deploy | `docker-compose.prod.yml` (sem portas internas, restart, healthchecks, volumes nomeados, backend/frontend não-root), `.env.example` completo, exemplos Caddy/Nginx HTTPS, CI sem segredos. |
| — | Governança/licença | `LICENSE` MIT criada; docs de operação (`docs/OPERACAO.md`). |
| — | Débitos restantes honestos | (1) Migration de índices e `prisma generate/validate` não executados no sandbox (rede/CDN) — rodam no entrypoint/CI. (2) Backup/restore e compose de produção não executados sem Docker. (3) Prints do README pendentes (Chromium headless bloqueado no sandbox; instruções em `docs/screenshots/`). (4) Fila de coleta segue polling no Postgres (funciona no volume atual; Bull não é a fila principal). (5) Extração de texto de PDF segue não implementada (hash/metadados apenas, declarado). (6) E-mail/Telegram de alertas seguem não configurados (webhook é o canal real). |
