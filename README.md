# Observatório de Gastos Públicos

Plataforma open source para consultar, analisar e acompanhar dados de gastos públicos municipais brasileiros. Coleta dados de Portais da Transparência, normaliza em um banco relacional e gera indicadores que apontam situações que **merecem análise documental** — nunca afirmações de irregularidade.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Fastify](https://img.shields.io/badge/Fastify-000000?style=for-the-badge&logo=fastify&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=for-the-badge&logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)

## Início rápido — um comando só

Pré-requisito: **Docker Desktop** (ou Docker Engine + plugin Compose) rodando. Nada mais — Node, npm, Postgres e Redis ficam todos dentro dos containers.

```bash
git clone https://github.com/Benevanio/observatorio-gastos-publicos.git
cd observatorio-gastos-publicos
cp .env.example .env   # apenas se .env não existir
# Edite o .env: defina POSTGRES_PASSWORD e AUTH_SECRET (openssl rand -hex 32).
# Não há valores padrão — o Compose falha sem eles, de propósito.
npm start
```

O `npm start` faz tudo:

1. Constrói a imagem do **backend** — `npm ci`, `prisma generate`, `tsc`.
2. Constrói a imagem do **frontend** — `npm ci`, `vite build`, empacota no nginx.
3. Sobe **PostgreSQL**, **Redis**, **backend** e **frontend** respeitando os healthchecks.
4. Aplica as **migrations** (`prisma migrate deploy`). O **seed** real (catálogo + municípios) só roda com `RUN_SEED=true`; dados de exemplo, nunca por padrão.
5. Imprime o status dos containers.

Depois disso:

| Serviço | URL |
| --- | --- |
| Frontend | http://localhost:3000 |
| API | http://localhost:3001 |
| Health | http://localhost:3001/health |
| PostgreSQL | `localhost:5433` |
| Redis | `localhost:6379` |

Depois da primeira subida, crie o admin (seção *Autenticação e papéis*) para acessar coletas, importações e logs. A leitura pública funciona sem login.

## Comandos

Todos rodam a partir da raiz do projeto.

### Ciclo de vida

| Comando | O que faz |
| --- | --- |
| `npm start` | Constrói tudo e sobe. **É o comando principal.** |
| `npm stop` | Para e remove os containers. **Os volumes são preservados.** |
| `npm run restart` | Reinicia só backend e frontend (não toca no banco). |
| `npm run rebuild` | Rebuild do zero (`--no-cache`) e recria os containers. |
| `npm run status` | Status e saúde dos 4 containers. |

### Logs

| Comando | O que faz |
| --- | --- |
| `npm run logs` | Logs de todos os serviços. |
| `npm run logs:backend` | Só o backend. |
| `npm run logs:frontend` | Só o nginx do frontend. |
| `npm run logs:db` | Só o PostgreSQL. |

### Diagnóstico

| Comando | O que faz |
| --- | --- |
| `npm run doctor` | Bateria completa: DNS + TCP para `db` e `redis`, `pg_isready`, `redis-cli ping`. |
| `npm run health` | `GET /health` de dentro do container. |
| `npm run shell:backend` | Shell dentro do backend. |
| `npm run shell:db` | `psql` conectado ao banco. |

### Banco

| Comando | O que faz |
| --- | --- |
| `npm run db:migrate` | Aplica migrations pendentes. |
| `npm run db:seed` | Roda o seed. |
| `npm run db:studio` | Prisma Studio (precisa de Node no host). |

### Desenvolvimento fora do Docker

| Comando | O que faz |
| --- | --- |
| `npm run deps` | Instala `node_modules` do backend e do frontend **no host**, usando Node 20 de um container. |
| `npm run dev` | Backend (`tsx watch`) + frontend (`vite`) em paralelo. |
| `npm run build` | Compila os dois. |
| `npm test` | Testes do backend (Jest). |
| `npm run lint` | Lint dos dois. |

Para desenvolver fora do Docker, suba só a infraestrutura e aponte o backend para as portas publicadas:

```bash
docker compose up -d db redis
npm run deps
# backend/.env
# DATABASE_URL=<redacted>
# REDIS_URL=redis://localhost:6379
npm run dev
```

## Arquitetura

```text
                    navegador
                        │
        ┌───────────────┴───────────────┐
        │ localhost:3000  localhost:3001│
        ▼                               ▼
┌────────────────────┐        ┌──────────────────────┐
│     frontend       │        │                      │
│  nginx :8080       │        │                      │
│  ├── / → SPA React │        │                      │
│  └── /api/* ───────┼───────▶│   backend            │
└────────────────────┘        │   Fastify 0.0.0.0    │
                              │   :3001              │
                              │                      │
                              │  ├── API REST        │
                              │  ├── CollectionWorker│
                              │  ├── PortalAdapters  │
                              │  └── Analyzer        │
                              └───┬──────────┬───────┘
                                  │          │
                      ┌───────────▼──┐   ┌───▼──────────┐
                      │ db           │   │ redis        │
                      │ postgres:16  │   │ redis:7      │
                      │ :5432        │   │ :6379        │
                      └──────────────┘   └──────────────┘
                                  │
                                  ▼
                   Portais da Transparência (HTTP externo)
```

### Regras de comunicação

- **Entre containers:** sempre pelo nome do serviço — `db:5432`, `redis:6379`, `backend:3001`. Nunca `localhost`.
- **Do navegador/host:** `localhost:3000` e `localhost:3001`.
- O frontend é um container próprio com nginx. **O Fastify não serve o SPA** e não conhece `frontend/dist`.
- O nginx faz proxy de `/api/*` para `backend:3001`, então o frontend funciona com `baseURL: '/api'` — sem URL de API embutida no bundle.

### Containers

| Serviço | Imagem | Porta interna | Porta no host | Healthcheck |
| --- | --- | --- | --- | --- |
| `db` | postgres:16-alpine | 5432 | 5433 | `pg_isready` |
| `redis` | redis:7-alpine | 6379 | 6379 | `redis-cli ping` |
| `backend` | build `./backend` | 3001 | 3001 | `GET /health` |
| `frontend` | build `./frontend` | 8080 | 3000 | `GET /healthz` |

O `depends_on` respeita healthcheck em cadeia: `db` + `redis` saudáveis → `backend` sobe; `backend` saudável → `frontend` sobe.

### Volumes persistentes

`postgres_data`, `redis_data`, `uploads_data`. `npm stop` (`docker compose down`) **não** os apaga. Nunca use `docker compose down -v` a menos que queira perder o banco.

## Stack

**Backend:** Fastify 4 · TypeScript · Prisma 5.22 · PostgreSQL 16 · Redis 7 (ioredis) · Axios · Cheerio · ExcelJS · PDFKit · PapaParse · Zod · Jest

**Frontend:** React 19 · Vite · TypeScript · Tailwind CSS 3 · TanStack Query · Recharts · React Router · Lucide · react-hot-toast

**Infra:** Docker (build multi-stage) · Docker Compose · nginx 1.27

## Variáveis de ambiente

Tudo vive no `.env` da raiz, já preenchido com valores de desenvolvimento (veja o `.env.example` completo no repositório).

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `NODE_ENV` | `production` | Ambiente. |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error`. |
| `FRONTEND_PORT` | `3000` | Porta do frontend no host. |
| `BACKEND_PORT` | `3001` | Porta da API no host. |
| `CORS_ORIGIN` | `http://localhost:3000` | Origens aceitas, separadas por vírgula. `*` é proibido em produção (erro de boot). |
| `POSTGRES_DB` | `observatorio` | Nome do banco. |
| `POSTGRES_USER` | `observatorio` | Usuário. |
| `POSTGRES_PASSWORD` | *(obrigatória)* | Sem valor padrão; o Compose falha se não estiver no `.env`. |
| `DB_PORT` | `5433` | Porta do Postgres no host, publicada só em `127.0.0.1`. |
| `AUTH_SECRET` | *(obrigatória)* | Assinatura dos tokens. Produção exige ≥32 caracteres: `openssl rand -hex 32`. |
| `AUTH_TOKEN_TTL_SECONDS` | `28800` | Validade da sessão (8h). |
| `RUN_SEED` | `false` | Seed real (catálogo de APIs + municípios). Desligado por padrão. |
| `SEED_SAMPLE_DATA` | `false` | Dados fictícios de exemplo, marcados `[EXEMPLO]`. Só fora de produção. |
| `RATE_LIMIT_*` | ver `.env.example` | Limites por IP/usuário e de login. |

## API REST

Base: `http://localhost:3001`

### Health e diagnóstico

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/health` | Liveness + estado de Postgres e Redis. 503 se o banco estiver fora. |
| GET | `/health/live` | Só o processo está de pé. Não toca em dependência. |
| GET | `/health/ready` | Pronto para tráfego (exige Postgres). |
| GET | `/api/diagnostics/portals/metrics` | Contagens, média, p95 e p99 das chamadas aos portais. |
| POST | `/api/diagnostics/portals/probe` | Testa uma URL, medindo DNS / TCP / TLS / HTTP separadamente. |
| POST | `/api/diagnostics/municipalities/:id/probe` | O mesmo, para o portal de um município cadastrado. |

```bash
curl -X POST http://localhost:3001/api/diagnostics/portals/probe \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://portodafolha.se.gov.br/portal/licitacoes"}'
```

### Recursos

| Prefixo | Descrição |
| --- | --- |
| `/api/municipalities` | Municípios, estatísticas por município. |
| `/api/procurements` | Licitações. |
| `/api/contracts` | Contratos e aditivos. |
| `/api/suppliers` | Fornecedores. |
| `/api/payments` | Pagamentos. |
| `/api/collections` | Jobs de coleta e seus logs. |
| `/api/analytics` | Execução das regras e indicadores. |
| `/api/findings` | Indicadores gerados. |
| `/api/imports` | Importação de planilhas XLSX/CSV. |
| `/api/exports` | Exportação em XLSX, CSV e PDF. |
| `/api/logs` | Log do sistema. |
| `/api/catalog` | Catálogo de APIs governamentais, health checks, incidentes e alertas (GovIntelligence). |
| `/api/integrations` | Fiscal SICONFI (GET público), ChangeEvents (GET público), disparo SICONFI/IBGE (analyst+). |
| `/api/schedules` | Agendamento por fonte — coleta, health check, SICONFI, IBGE (admin). |

Toda resposta de erro tem o formato `{ error, message }`, com código estável em `error`.

### Autenticação e papéis

Leitura pública (sem login): municípios, licitações, contratos, fornecedores,
pagamentos, achados, analytics (GET), catálogo de APIs (GET), fiscal SICONFI
(GET), ChangeEvents (GET) e `/health`.
Todo o resto exige `Authorization: Bearer <token>`:

| Papel | Pode |
| --- | --- |
| `viewer` | Leituras protegidas e exports. |
| `analyst` | + coletas, importações (incl. folha), disparo SICONFI/IBGE, rodar análise, health-check do catálogo, reconhecer alertas, dispensar achados. |
| `admin` | + criar/editar/excluir municípios, agendamentos, exclusões, logs e diagnóstico de portais. |

Login: `POST /api/auth/login` · sessão atual: `GET /api/auth/me` ·
logout (revoga a sessão): `POST /api/auth/logout`.

**Criar o primeiro admin** (sem senha padrão; senha mínima de 12 caracteres):

```bash
# Docker
docker compose exec -e ADMIN_EMAIL=voce@exemplo.com -e ADMIN_PASSWORD='sua-senha-forte' -e ADMIN_NAME='Seu Nome' backend node dist/scripts/create-admin.js
# Fora do Docker (backend/)
ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD='sua-senha-forte' npm run auth:create-admin
```

Rodar de novo com o mesmo e-mail redefine a senha e garante o papel admin.

## Modelo de dados

```text
Municipality
  ├── Source[]              fontes coletadas
  ├── Collection[]          jobs de coleta
  │     └── CollectionLog[] log de cada coleta
  ├── Procurement[]         licitações
  │     └── ProcurementSupplier[]
  ├── Contract[]            contratos
  │     ├── ContractAmendment[]
  │     └── Payment[]
  ├── OrganUnit[]           órgãos/unidades gestoras
  ├── PublicServant[]       servidores
  │     └── PayrollEntry[]  remuneração por competência (mês/ano)
  ├── Supplier[]
  ├── Payment[]
  ├── Expense[]
  ├── DataImport[]
  └── AnalysisFinding[]     indicadores

SystemLog                   log global
```

Schema em `backend/prisma/schema.prisma`. Migrations em `backend/prisma/migrations/`.

## Regras de análise

> Nenhuma regra afirma irregularidade, fraude ou ilegalidade. Cada uma identifica **situações que merecem análise documental** por profissional habilitado. As classificações são: **Informativo**, **Atenção**, **Requer Análise**, **Alta Relevância** — nunca "Crime", "Fraude" ou "Corrupção".

| ID | Tipo | O que verifica | Limites / classificação |
| --- | --- | --- | --- |
| R01 | `supplier_concentration` | Fornecedor concentrando % do valor total contratado. | ≥25% Atenção · ≥35% Requer Análise · ≥50% Alta Relevância |
| R02 | `excessive_amendments` | Contratos com muitos aditivos ou aumento de valor. | >25% ou ≥3 aditivos Atenção · >30% ou ≥3 Requer Análise · >50% ou ≥5 Alta Relevância |
| R03 | `inexigibilidade_panel` | Processos por inexigibilidade. Modalidade **legal** quando a competição é inviável — painel apenas informativo. | ≥3 processos ou >R$ 50.000 · sempre Informativo |
| R04 | `dispensa_frequency` | Quantidade e valor de dispensas. | ≥5 Atenção · ≥10 Requer Análise |
| R05 | `similar_dispensas` | Dispensas com objetos de natureza semelhante, por palavra-chave (combustível, limpeza, manutenção, veículo, medicamento, material escolar). | ≥2 com mesma palavra-chave · Atenção |
| R06 | `expired_contracts` | Contratos com `endDate` no passado e status ≠ `expired`. | Atenção |
| R07 | `near_expiry_contracts` | Contratos ativos vencendo em 30 dias. | Informativo |
| R08 | `data_quality` | Licitações homologadas com valor 0, contratos sem fornecedor, processos sem objeto. | Sempre Informativo |
| R09 | `repeated_procurements` | Contratações recorrentes com objetos semelhantes. | Sempre Informativo |
| R10 | `recurring_supplier` | Fornecedores com ≥3 contratos no mesmo município. | Informativo |

R05 nunca diz "fracionamento ilegal" — o texto gerado é "Recomenda-se verificar se os processos são independentes".

Execução: `POST /api/analytics/run` com `{ municipalityId }`. Cada execução substitui os indicadores não arquivados do município.

## Fontes de dados

Cada tipo de dado tem uma fonte primária — não existe uma API única de
gastos municipais. O mapa completo, com camadas bronze/silver/gold,
deduplicação, LGPD e roadmap, está em
[docs/ARQUITETURA-DADOS.md](docs/ARQUITETURA-DADOS.md) e a auditoria da
plataforma em [docs/AUDITORIA.md](docs/AUDITORIA.md). Resumo:

| Dado | Fonte primária |
| --- | --- |
| Licitações e contratos | **PNCP** (validado ao vivo 2026-12-12) |
| Servidores e folha | **Importação CSV/XLSX** do arquivo público (coleta automática inviável: robots/TCE) |
| Fiscal agregado (RREO/RGF/DCA) | **SICONFI/Tesouro** (coletor implementado) |
| Municípios e população | **IBGE** Localidades + agregados 6579/9324 (coletor implementado) |
| Sanções a fornecedores | **CGU CEIS/CNEP** (planejado) |

> Atenção: o Portal da Transparência da CGU cobre o **Executivo Federal** —
> ele não tem folha de servidor municipal nem contrato de prefeitura.
> Folha municipal vem do portal de cada município ou do TCE estadual.

O `PncpAdapter` coleta contratações varrendo as modalidades 1–13 com
`codigoModalidadeContratacao` + `codigoMunicipioIbge` (obrigatórios; sem
modalidade a API responde 403) e contratos com `cnpjOrgao` obrigatório
(`/contratos` ignora UF/município e retornaria o Brasil inteiro). Registro
cujo órgão/município não bate é descartado (anti-contaminação); janela vazia
(204) é tratada. Mudança de valor/status em re-coleta gera `ChangeEvent`
antes/depois. Agendamento recorrente por fonte fica em `/api/schedules`
(claim anti-duplicação entre réplicas).

### Porto da Folha / SE (fonte inicial)

| Campo | Valor |
| --- | --- |
| Código IBGE | 2805604 |
| CNPJ da Prefeitura | 13.131.982/0001-00 (validado PNCP/SICONFI 2026-12-12) |
| Portal | https://portodafolha.se.gov.br/portal/licitacoes |
| Coleta | PNCP (licitações/contratos) + SICONFI/IBGE + folha por importação |

**Scraping desativado:** o `robots.txt` do portal traz `Disallow: /portal/`
e bloqueia csv/xlsx/pdf (verificado 2026-12-12) — raspar violaria o robots.
O TCE-SE não respondeu nas tentativas. Folha entra por importação
(`entityType=payroll` em `/api/imports`, CSV/XLSX com nome, matrícula, cargo,
órgão, competência, bruto/descontos/líquido; CPF sempre mascarado, dedup
determinístico, mudança de valor gera ChangeEvent).

### Adicionando uma nova fonte

1. Crie o adapter em `backend/src/adapters/`, implementando `PortalAdapter` (use sempre `portalHttp` — é o que dá timeout, retry, limite de concorrência e log).
2. Registre em `CollectionWorker.selectAdapter()`.
3. Cadastre o município (interface ou API):

```bash
curl -X POST http://localhost:3001/api/municipalities \
  -H 'Content-Type: application/json' \
  -d '{"state":"SE","city":"Meu Município","ibgeCode":"2800000","transparencyPortalUrl":"https://meumunicipio.gov.br/portal"}'
```

4. Dispare a coleta:

```bash
curl -X POST http://localhost:3001/api/collections \
  -H 'Content-Type: application/json' \
  -d '{"municipalityId":"<id>","year":2026,"months":[1,2,3,4,5,6,7]}'
```

### Importação por planilha

Para municípios sem adapter: **Importações** no menu → selecione município e tipo de dado → upload `.xlsx` ou `.csv` → o sistema detecta as colunas e sugere o mapeamento (aliases como `numero_processo`, `objeto`, `modalidade`, `cnpj` etc. são reconhecidos automaticamente).

## Inteligência (Fase 3)

- **OSINT**: consultas configuráveis com operadores (`site:`, `filetype:`,
  `intitle:`, `inurl:`, `after:`, `before:`) em
  `/api/intelligence/osint/queries`. Execução automática só pela API
  oficial do Google Custom Search (`GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX`);
  sem chave, responde indisponível e o caminho é importar resultados por
  CSV (`POST /api/intelligence/osint/import-results`, colunas `url,title,snippet`).
  Documento descoberto só é buscado com anti-SSRF + `robots.txt` respeitado.
- **Busca**: `GET /api/search?q=merenda&type=contract,procurement` —
  full-text do PostgreSQL com ranking e proveniência.
- **Correlação**: `POST /api/intelligence/correlations/recalculate`
  (analyst+) liga contrato↔licitação↔fornecedor↔pagamento, sanções
  CEIS/CNEP importadas e documentos descobertos, com confiança e
  evidências; grafo em `GET /api/intelligence/entities/:type/:id/graph`.
- **Documentos**: versões imutáveis por hash e comparação em
  `GET /api/intelligence/documents/:id/compare`.

## Análise (Fase 4)

- **IA com citação obrigatória** (`POST /api/analysis/ai`, analyst+):
  resumir contrato/documento, explicar variação fiscal ou de contrato,
  Q&A sobre dados indexados (recuperação full-text) e relatório executivo
  por município. O contexto vem só de registros coletados (com URL e
  datas); conteúdo externo é tratado como dado, nunca instrução
  (anti prompt-injection); toda afirmação precisa citar registro do
  contexto — sem citação válida, é descartada. Fato, inferência e
  hipótese são separados. Configure `AI_API_KEY`, `AI_BASE_URL`
  (compatível com OpenAI) e `AI_MODEL`; **sem chave, a API responde 503
  declarado** em vez de inventar resposta. Análises persistem em
  `AiAnalysis` com citações, modelo e tokens quando o provedor informa.
- **Anomalias A01–A06** (`POST /api/analysis/anomalies/run`, analyst+),
  complementando o analyzer R01–R10: variação fiscal brusca, contrato sem
  licitação correlacionada, fornecedor sancionado contratado durante a
  sanção importada, remuneração acima do teto configurável, variação
  mensal brusca de folha e degradação de API. Cada achado tem evidências
  e linguagem de "merece análise humana" — nunca classificação de
  corrupção/fraude. Limiares via `ANOMALY_*` no `.env`.
- **Relatórios diário/semanal** (`POST/GET /api/analysis/reports`,
  analyst+) gerados de dados reais do período e persistidos em Markdown
  + JSON; seção sem dado declara a ausência. Agendáveis com
  `kind=report` em `/api/schedules`.
- **Alertas inteligentes**: digest agrupado por entidade e priorizado por
  severidade em `GET /api/analysis/alerts/digest`; envio externo só por
  webhook genérico assinado com HMAC-SHA256 (`ALERT_WEBHOOK_URL` +
  `ALERT_WEBHOOK_SECRET`), com timeout/retry, via
  `POST /api/analysis/alerts/digest/dispatch`. E-mail/Telegram não estão
  configurados nesta fase e são declarados como tal — nenhum envio é
  fingido.

## Coleta assíncrona e resiliência

- `POST /api/collections` cria o job e responde **201 imediatamente**. Nenhuma requisição de usuário fica presa esperando um portal. O `CollectionWorker` processa em background com claim atômico `pending → running`, então duas réplicas nunca coletam o mesmo job.
- **Resiliência do cliente HTTP:** até 2 requisições simultâneas, com intervalo mínimo de 1s entre elas; cancelamento via `AbortSignal`; teto de resposta de 20MB; erros classificados (`DNS_ERROR`, `CONNECTION_REFUSED`, `TIMEOUT`, `TLS_ERROR`, `HTTP_4XX`, `HTTP_5XX`, `INVALID_RESPONSE`).
- **Log:** uma linha por requisição, com `portal`, `endpoint`, `status`, `duration`, `attempt`, `error` e `correlationId`. Cabeçalhos sensíveis (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `token`, `password`) são filtrados e nunca chegam ao log.

## Deploy via SSH

```bash
ssh usuario@servidor
git clone https://github.com/Benevanio/observatorio-gastos-publicos.git observatorio-gastos-publicos
cd observatorio-gastos-publicos
cp .env.example .env
```

Edite o `.env` para produção:

```env
POSTGRES_PASSWORD=<senha-forte>
CORS_ORIGIN=https://seudominio.com.br
LOG_LEVEL=info
```

Suba e verifique:

```bash
npm start
npm run doctor
```

Atualização:

```bash
git pull
npm start          # rebuild incremental + migrations
npm run logs:backend
```

Se o build precisar ser do zero: `npm run rebuild`.

### Backup

```bash
docker compose exec db pg_dump -U observatorio observatorio > backup-$(date +%F).sql
```

Restauração:

```bash
cat backup-2026-09-23.sql | docker compose exec -T db psql -U observatorio -d observatorio
```

## Diagnóstico

Antes de qualquer coisa, `npm run doctor`. Ele cobre DNS, TCP, Postgres e Redis de dentro do backend.

### Backend reiniciando

```bash
npm run logs:backend
```

O entrypoint não engole erro nenhum. As causas prováveis aparecem nomeadas:

- `DATABASE_URL aponta para localhost dentro do container` — dentro do Docker o host é `db`. O entrypoint aborta de propósito.
- `prisma migrate deploy falhou` — a migration é inválida ou conflita com o banco. **Não existe fallback para `db push --accept-data-loss`**; o container morre para você ver o erro em vez de perder dados em silêncio.
- `PostgreSQL não respondeu em db:5432 após 60s` — o Postgres não ficou saudável.

### Conectividade entre containers

```bash
docker compose exec backend getent hosts db      # resolve o nome
docker compose exec backend nc -zv db 5432       # abre a porta
docker compose exec backend getent hosts redis
docker compose exec backend nc -zv redis 6379
docker compose exec db pg_isready -U observatorio -d observatorio
docker compose exec redis redis-cli ping
```

`getent` falhando significa que os containers não estão na mesma rede — confira se todos declaram `networks: [observatorio]`.

### Health

```bash
curl http://localhost:3001/health      # API direta
curl http://localhost:3000/            # SPA
curl http://localhost:3000/api/municipalities   # SPA → proxy → API
```

Se `localhost:3001/health` responde mas `localhost:3000/api/...` não, o problema está no proxy do nginx — veja `npm run logs:frontend`.

### Prisma / OpenSSL

```bash
docker compose exec backend npx prisma migrate status
docker compose exec backend openssl version
```

O `prisma generate` roda no build, não em runtime. Se o client parecer defasado, o caminho é `npm run rebuild`.

## Segurança e limites

- Nenhum token, senha ou cookie é registrado em log.
- O sistema **não** afirma irregularidade. Todo indicador é um apontamento para análise documental por profissional habilitado.
- Os dados vêm dos Portais da Transparência como publicados. Inconsistência na fonte aparece como indicador de qualidade de dados (R08), não é corrigida silenciosamente.
- `CORS_ORIGIN=*` é aceitável em desenvolvimento; em produção defina o domínio. O backend emite um aviso no log se subir com `*` em `NODE_ENV=production`.
- Troque `POSTGRES_PASSWORD` antes de expor o serviço.

## Estrutura

```text
.
├── docker-compose.yml          4 serviços, healthchecks, rede observatorio
├── .env.example                configuração completa e pronta
├── package.json                todos os comandos (npm start e cia.)
├── backend/
│   ├── Dockerfile              multi-stage, OpenSSL, prisma generate no build
│   ├── docker-entrypoint.sh    espera deps, migrate deploy, seed, exec
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   └── src/
│       ├── main.ts             Fastify em 0.0.0.0:3001, CORS, error handler
│       ├── config/env.ts       leitura e validação das variáveis
│       ├── lib/
│       │   ├── redis.ts        conexão degradável
│       │   └── portal/         http client, erros, métricas, diagnóstico
│       ├── adapters/           PortalAdapter e implementações
│       ├── database/           prisma client e seed
│       └── modules/            health, diagnostics e recursos da API
└── frontend/
    ├── Dockerfile              build Vite → nginx
    ├── nginx.conf              SPA + proxy /api → backend:3001
    └── src/                    React, páginas, services/api.ts
```

## Como contribuir

Contribuições são bem-vindas! Abra uma *issue* descrevendo a ideia, o problema ou o município/portal que você quer ver coberto. Para *pull requests*:

1. Faça um fork e crie uma branch a partir da `master`.
2. Suba o ambiente com `npm start` e rode `npm test` e `npm run lint` antes de enviar.
3. Descreva o que mudou e como testar.

Boas primeiras contribuições: novos adapters de portais, melhorias nos indicadores (regras R01–R10) e na importação por planilha.

## Licença

MIT, conforme indicado no README original do projeto. **Atenção:** ainda não há um arquivo `LICENSE` no repositório — vale a pena adicioná-lo para formalizar a licença.

## Experiência, acesso público e apoio (Fase 5 + Seção 19)

- **Consulta livre, sem login**: dashboard central, busca global, APIs
  monitoradas, fiscal/folha agregada, OSINT/documentos, correlação,
  relatórios, alertas e dashboard por município. Login é área de
  operação/admin (coleta, importação, agendamento, configurações).
  Exports continuam exigindo login.
- **Apoie o projeto** (`/apoie`) e **Sobre** (`/sobre`): financiamento
  comunitário voluntário e discreto, sem pop-up e sem paywall. O admin
  configura em **Configurações** (menu admin): chave Pix, payload
  copia-e-cola, imagem de QR opcional, link Apoia.se/GitHub Sponsors,
  meta mensal, descrição, infraestrutura e custos. Sem configuração, a
  seção declara isso; arrecadado só aparece se o admin registrar valor
  real. Contribuição não compra acesso privilegiado.
- Novas rotas: `GET /api/dashboard/overview`, `GET /api/integrations/payroll`,
  `GET /api/settings/public`, `PUT /api/settings` (admin).
