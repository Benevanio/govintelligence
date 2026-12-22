# Arquitetura de dados — GovIntelligence

> O projeto nasceu como `observatorio-gastos-publicos` (nome histórico do repositório) e foi renomeado para **GovIntelligence**.

Como coletar o máximo de dados oficiais por município, sem inventar número e
sem perder a proveniência de cada registro. Este documento é o mapa; o código
que já implementa parte dele está em `backend/src/adapters/` e no schema
Prisma.

## Princípio central: cada tipo de dado tem uma fonte primária

Não existe uma "API única de gastos municipais". Quem promete isso está
vendendo scraping disfarçado. O desenho correto é: **uma fonte primária por
tipo de dado**, fontes complementares para cobrir buracos, e tudo normalizado
no mesmo modelo relacional, quebrado por município (e, quando a fonte permite,
por órgão/unidade gestora).

| Tipo de dado | Fonte primária | Complementar | Estado no projeto |
| --- | --- | --- | --- |
| Licitações / contratações | **PNCP** (API pública de consulta) | Portal municipal (scraping/exportação) | ✅ PNCP + Porto da Folha |
| Contratos e aditivos | **PNCP** | Portal municipal | ✅ PNCP (contratos); aditivos pendentes |
| Fornecedores | PNCP (nome + CNPJ no contrato) | Cadastro municipal | ✅ upsert por documento |
| Empenhos, liquidações, pagamentos | **Portal municipal** / TCE estadual | — | ⏳ modelo existe (`Payment`), coleta não |
| Servidores e folha de pagamento | **Portal municipal** / TCE estadual | — | ⏳ modelo criado (`PublicServant`, `PayrollEntry`), coleta por município |
| Órgãos / unidades gestoras | PNCP (órgão/unidade) + portal municipal | Receita (CNPJ) | ⏳ modelo criado (`OrganUnit`) |
| Receitas, despesas agregadas, limites fiscais | **SICONFI/Tesouro** (RREO, RGF, DCA) | Portal municipal | 📋 planejado |
| Convênios e transferências | Transferegov / portal municipal | SICONFI (agregado) | 📋 planejado |
| Diárias e passagens | Portal municipal | — | 📋 planejado |
| Sanções a fornecedores | **CGU CEIS/CNEP** (API com chave) | TCE estadual | 📋 planejado |
| Municípios, população | **IBGE** | — | 📋 planejado (código IBGE já é a chave) |

### O erro mais comum: Portal da Transparência da CGU para município

O Portal da Transparência da CGU (e sua API, com chave `chave-api-dados`)
cobre o **Executivo Federal**: servidores federais, contratos federais,
transferências federais. Ele **não** tem a folha de pagamento de servidor
municipal nem os contratos da prefeitura. Usar a CGU como fonte de folha
municipal é o caminho errado — folha municipal só existe no portal de cada
município (obrigação da Lei de Acesso à Informação e da LC 131/2009) e, em
alguns estados, consolidada pelo TCE estadual.

Exemplo estadual: Sergipe publica API estadual de recursos humanos em
`https://api.v1.transparencia.se.gov.br/v1/recursos-humanos/folha-pagamento`
— mas isso é a folha dos servidores **estaduais** de Sergipe, não a dos
municípios sergipanos. Para Porto da Folha, a folha tem que vir do portal do
próprio município ou de base do TCE-SE, se houver.

Onde a CGU ajuda de verdade: **CEIS/CNEP** (empresas sancionadas/impedidas),
para cruzar com os fornecedores contratados pelo município, e dados de
transferências federais recebidas.

## Fontes em detalhe

### 1. PNCP — licitações e contratos (implementado)

- Base: `https://pncp.gov.br/api/consulta/v1` — pública, **sem chave**.
- `GET /contratacoes/publicacao` exige modalidade e `codigoMunicipioIbge`;
  `GET /contratos` só filtra por `cnpjOrgao`. Datas em `YYYYMMDD`, até 365 dias;
  `tamanhoPagina` de 10 a 50. Limites medidos: [INTEGRACOES.md](INTEGRACOES.md).
- Resposta em envelope `{ data, totalRegistros, totalPaginas, numeroPagina }`.
- Chave natural: `numeroControlePNCP` → `externalId = "PNCP:<numeroControlePNCP>"`.
- Adapter: `backend/src/adapters/pncp.adapter.ts`, rodando no
  `CollectionWorker` como fonte complementar ao adapter municipal sempre que
  o município tem `ibgeCode` cadastrado.
- Limites honestos: nem todo município publica tudo no PNCP; contratos
  anteriores à Lei 14.133/2021 podem não estar lá; pagamentos/empenhos e
  folha **não** estão no PNCP. Os nomes de campo seguem o manual das APIs de
  consulta, mas o mapeamento é defensivo (aliases + `rawData` integral)
  porque o payload varia.

### 2. Portal municipal — pagamentos, folha, diárias (por município)

Cada município tem seu portal, seu layout e suas manias. Não há padrão
nacional de API. Estratégia:

1. Preferir **exportação estruturada** (CSV/XLSX/JSON) quando o portal oferece.
2. Depois, API não documentada do próprio portal (inspecionar as chamadas que
   a página faz), sempre com rate limit educado via `portalHttp`.
3. Scraping HTML como último recurso (é o caso atual de Porto da Folha).
4. Importação por planilha como rede de segurança manual (já existe).

Cada novo município = um novo adapter implementando `PortalAdapter`,
incluindo os métodos opcionais `collectServants`/`collectPayroll` quando o
portal publica folha.

### 3. SICONFI/Tesouro — fiscal agregado (implementado)

API aberta, sem chave, do Tesouro Nacional. Traz RREO, RGF e DCA por ente
(código IBGE): receita, despesa por função/natureza, despesa com pessoal,
limites da LRF, dívida. É dado **agregado**, não linha a linha — perfeito
para o topo do dashboard (quanto o município arrecada, quanto gasta com
pessoal, quanto investe) e para conferir se a soma dos pagamentos coletados
bate com o total declarado. Não substitui empenho/pagamento individual.

### 4. IBGE — dimensão município (implementado)

Lista oficial de municípios, código IBGE (a chave que amarra PNCP, SICONFI e
o cadastro local) e população estimada — para indicadores per capita
(gasto por habitante, folha por habitante), que são os que permitem comparar
municípios de tamanhos diferentes sem injustiça.

### 5. CGU CEIS/CNEP — sanções (depende de chave da CGU)

Cadastro de empresas inidôneas/suspensas e punidas. Cruzamento por CNPJ com
`Supplier`: fornecedor contratado que consta sancionado vira indicador de
"requer análise documental" — nunca afirmação de irregularidade, como manda
a regra do projeto.

## Camadas: bronze / silver / gold

Hoje o projeto guarda tudo num Postgres só, e está tudo bem para o tamanho
atual — o importante é manter a separação lógica:

- **Bronze (bruto):** o registro exatamente como veio da fonte, em `rawData`
  (JSONB), junto de `sourceUrl`, `externalId` e `collectedAt`. Nunca editar
  o bronze: se o mapeamento estiver errado, reprocessa-se a partir dele sem
  recoletar.
- **Silver (normalizado):** as tabelas relacionais (`Procurement`,
  `Contract`, `Payment`, `PublicServant`, `PayrollEntry`, `Supplier`,
  `OrganUnit`...), com tipos certos, datas de verdade e chaves de
  deduplicação. É o que a API e o dashboard leem.
- **Gold (agregado):** indicadores e somatórios por município/órgão/período
  (`AnalysisFinding` hoje; no futuro, tabelas ou views materializadas de
  agregação: gasto mensal, folha mensal, top fornecedores, per capita).

Regra de ouro: **nenhum número do dashboard pode existir sem caminho de volta
ao bronze** — clicar no indicador tem que chegar no registro e na URL da
fonte oficial.

## Deduplicação e proveniência

- Toda entidade coletada tem `externalId` **prefixado pela fonte**:
  `PNCP:...`, `PORTO-...`, `IMPORT-...`, e no futuro `SE-TCE:...`,
  `SICONFI:...`. A unicidade é `(municipalityId, externalId)` — o mesmo
  contrato vindo do PNCP e do portal municipal são dois registros até que
  exista uma regra de reconciliação explícita; nunca fundir em silêncio.
- Recoleta do mesmo período atualiza o registro existente (upsert pela chave
  acima) e renova `collectedAt`; não duplica.
- `sourceUrl` aponta para a página/endpoint oficial do registro;
  `collectedAt` diz quando foi coletado; `rawData` guarda o payload bruto.
- Fornecedor é resolvido por documento (CNPJ/CPF só dígitos) via upsert;
  sem documento, por nome exato — e isso fica visível como limitação de
  qualidade de dado, não como verdade.

## LGPD e dados pessoais

- Remuneração de servidor público é dado público por lei e jurisprudência,
  mas **CPF não**: guardar somente como publicado, mascarado
  (`documentMasked`), e nunca tentar reconstruir o número completo nem
  cruzar bases para desmascarar.
- Minimização: coletar só o que o dashboard usa (nome, cargo, lotação,
  vínculo, valores). Endereço, telefone, dados bancários e afins ficam fora,
  mesmo se o portal publicar.
- Nome de servidor + remuneração é o dado; qualquer indicador sobre pessoa
  física deve ser agregado ou factual ("maiores remunerações do mês"), nunca
  juízo de valor sobre o servidor.

## Modelo de dados (o que mudou)

Adicionados nesta rodada (migration
`20261212_servidores_folha_orgaos`):

- `OrganUnit` — órgão/unidade gestora (prefeitura, câmara, fundo, autarquia,
  secretaria), com CNPJ quando publicado. Permite quebrar o dashboard por
  órgão, não só por município.
- `PublicServant` — servidor: nome, CPF mascarado, matrícula, cargo,
  lotação, vínculo, admissão, situação.
- `PayrollEntry` — remuneração por competência (ano/mês): bruto, descontos,
  líquido, cargo/lotação/vínculo na época, ligada ao servidor e ao órgão.
- `collectedAt` em `Procurement`, `Contract` e `Payment` (proveniência).

Ainda faltam no modelo (roadmap): receita, empenho/liquidação como etapas
separadas do pagamento, diárias, convênios/transferências, sanções e a
série fiscal do SICONFI.

## Roadmap por fases

1. **Fase 1 — PNCP de verdade (feito):** adapter PNCP de contratações e
   contratos no worker, fornecedor por upsert, testes de mapeamento.
   Próximo passo imediato: rodar uma coleta real de Porto da Folha
   (IBGE 2805604) e conferir o que o município de fato publica lá.
2. **Fase 2 — Folha de um município piloto:** inspecionar o portal de Porto
   da Folha (e bases do TCE-SE) atrás de servidores/remuneração; implementar
   `collectServants`/`collectPayroll` nesse adapter; persistir com
   deduplicação; tela de folha por órgão/mês.
3. **Fase 3 — SICONFI + IBGE:** coletor fiscal agregado e população;
   indicadores per capita e conferência soma-de-pagamentos × declarado.
4. **Fase 4 — Pagamentos/empenhos do portal municipal:** completar o ciclo
   contrato → empenho → liquidação → pagamento onde o portal permitir.
5. **Fase 5 — Sanções e cruzamentos:** CEIS/CNEP por CNPJ, indicadores novos
   no analyzer, sempre no tom "merece análise documental".
6. **Fase 6 — Escala:** fila de coleta por município com checkpoint
   (janela mensal já é a unidade natural), cache de bronze, agregações gold
   materializadas e cadastro em massa de municípios via IBGE.


## Fase 2 — integrações implementadas (2026-12-12)

Validações ao vivo e decisões (evidência, não presunção):

- **PNCP operacional.** Contratações: `codigoModalidadeContratacao`
  obrigatório (403 sem ele) + `codigoMunicipioIbge`; varredura 1–13.
  Porto da Folha: modalidade 6 → 2 registros, dispensa (8) em 2026 → 16,
  vazio → 204. Contratos: `/contratos` ignora `uf`/`municipioIbge`
  (247.903 registros nacionais) — filtro correto e obrigatório é
  `cnpjOrgao`; Prefeitura de Porto da Folha = 13.131.982/0001-00
  (71 contratos em 2026; o CNPJ anterior do seed era rejeitado com 422).
  Anti-contaminação: registro sem IBGE/CNPJ batendo é descartado.
- **SICONFI.** `/entes` 200 (5.598 entes); RREO 2026 p.5, DCA 2025 e
  RGF 2025 p.3 (`co_poder=E`) com itens reais. Modelos
  `FiscalReport`/`FiscalEntry`, rotas `/api/integrations/fiscal` (GET
  público) e disparo analyst+. Re-coleta com valor divergente gera
  `ChangeEvent`.
- **IBGE.** Localidades 200; população agregados 6579/9324 = 27.345 hab.
  (Porto da Folha, 2026) gravada em `Municipality.population*` para
  gasto per capita. Ausência (`...`) nunca vira zero.
- **Folha: coleta automática inviável, importação é o caminho.**
  `robots.txt` de portodafolha.se.gov.br proíbe `/portal/` e
  csv/xlsx/pdf; TCE-SE sem resposta. Scraping do adapter municipal foi
  **desativado** com justificativa no código. Folha entra por
  `/api/imports` com `entityType=payroll`: validação de competência,
  CPF mascarado no formato oficial, dedup determinístico por
  município+matrícula/nome+competência+órgão, ChangeEvent em divergência.
- **Agendamento por fonte** (`CollectionSchedule`): coleta, health
  check, SICONFI e IBGE recorrentes com claim atômico anti-duplicação,
  `lastError` registrado e rotas admin em `/api/schedules`.
- **ChangeEvent** em re-coleta de licitação, contrato, entrada fiscal e
  folha: campo, antes/depois, fonte, data. Histórico preservado;
  mudança não é classificação de irregularidade.

## Fase 3 — inteligência implementada (2026-12-12)

- **OSINT/dorks só de conteúdo público.** `OsintQuery` (template com
  operadores `site:/filetype:/intitle:/inurl:/after:/before:` e variáveis
  `{{municipio}}/{{uf}}/{{dominio}}/{{ano}}/{{orgao}}`, validação que
  rejeita termo de credencial/enumeração) + `DiscoveredDocument` com
  proveniência (consulta, provedor, descoberta, hash, status) e dedup por
  URL normalizada. Biblioteca seed com 6 consultas (diário oficial,
  editais, contratos, RGF, atas, PNCP) — template não executa nada sozinho.
- **Provedor de busca plugável e legítimo.** Padrão: importação manual/CSV
  de resultados (`POST /api/intelligence/osint/import-results`). Automático:
  Google Custom Search JSON API oficial, só com `GOOGLE_CSE_API_KEY` +
  `GOOGLE_CSE_CX`; sem chave, a execução responde 503
  `OSINT_PROVIDER_UNAVAILABLE` — nunca resultado falso e nunca scraping da
  página de resultados de buscador.
- **Fetch de documento descoberto** com anti-SSRF em cada redirect,
  respeito a `robots.txt` (5xx no robots adia por segurança), allowlist de
  content-type (html/txt/csv/json/pdf), teto de tamanho configurável, sem
  credenciais/cookies e sem executar conteúdo. HTML tem script/style
  removidos na extração de texto. **PDF**: sem lib de leitura no projeto,
  guarda hash/metadados e declara texto indisponível na comparação —
  extração de PDF é evolução documentada, não fingida.
- **Versões e comparação.** `DocumentVersion` imutável por hash; nova
  versão divergente gera `ChangeEvent`. `GET
  /api/intelligence/documents/:id/compare` devolve diff por linhas
  (adicionadas/removidas/similaridade).
- **Busca textual no PostgreSQL.** Colunas `search_vector` geradas
  (tsvector 'portuguese' + GIN) em licitações, contratos, fornecedores,
  achados e documentos descobertos; `GET /api/search?q=&type=` com
  `websearch_to_tsquery`, ranking `ts_rank` e proveniência (fonte/URL/data).
  **OpenSearch não foi adicionado**: o volume atual não justifica outro
  cluster; a rota isola a troca futura quando houver escala que pague o
  custo operacional.
- **Motor de correlação determinístico.** `EntityLink` com método,
  confiança 0-1 e evidências: contrato↔licitação (FK 1.0,
  numeroControlePNCP 0.98), contrato↔fornecedor, pagamento↔contrato,
  fornecedor↔sanção CEIS/CNEP por documento (só sanção importada de fonte
  oficial via `POST /api/intelligence/sanctions/import` — nunca inventada),
  documento↔município (domínio oficial/CNPJ citado) e divergência de valor
  contrato×licitação como evidência para análise humana, nunca acusação.
  `POST /api/intelligence/correlations/recalculate` (analyst+) e grafo
  público em `GET /api/intelligence/entities/:type/:id/graph`.
- **Alertas de inteligência** no `Alert` existente, deduplicados por
  `dedupeKey`: documento descoberto, correlação fornecedor-sanção de alta
  confiança e divergência entre fontes. Sem canal externo falso.
- **RBAC**: busca, documentos e grafo são leitura pública (dado público);
  consultas OSINT, execução, importações, fetch e recálculo exigem
  analyst+; excluir consulta é admin.

## Fase 4 — Análise

- **IA com citação obrigatória.** Provedor plugável compatível com OpenAI
  via `AI_API_KEY`/`AI_BASE_URL`/`AI_MODEL`; sem chave, 503 declarado.
  Contexto só de registros coletados com ref estável, URL e datas;
  registros delimitados e instrução de sistema anti prompt-injection
  (conteúdo externo é dado). Saída validada por schema; afirmação sem
  citação para ref do contexto é descartada e contada. `AiAnalysis`
  persiste saída, citações validadas, modelo e tokens. Provedor fake só
  existe injetado em teste.
- **Anomalias A01–A06** determinísticas sobre dado coletado (fiscal,
  contrato sem licitação, sanção vigente, teto/variação de folha sem
  expor CPF, degradação de API), persistidas como `AnalysisFinding` +
  `Alert` deduplicado, sempre como evidência para análise humana.
- **Relatórios** diário/semanal persistidos (`Report`, Markdown + JSON),
  gerados de dados reais do período, agendáveis (`kind=report`); ausência
  de dado é declarada.
- **Alertas inteligentes**: priorização por severidade/recência,
  agrupamento por entidade (`Alert.entityType/entityId/municipalityId`),
  digest e webhook HMAC opcional com retry; e-mail/Telegram declarados
  não configurados.
- **RBAC**: `/api/analysis/*` é analyst+ integralmente.

## Fase 5 — Experiência + Seção 19 (acesso público e financiamento)

- **Central de inteligência**: `GET /api/dashboard/overview` agrega municípios,
  contratos/licitações/pagamentos, APIs up/down, incidentes, alertas
  priorizados, documentos, ChangeEvents e achados, com filtros
  UF/município/período/fonte/relevância. Sem coleta, `hasData=false` e a tela
  mostra estado vazio honesto (com ação de coletar para analyst+).
- **Mapa**: SVG próprio, sem biblioteca/tile externo. Só plota coordenada real
  (`Municipality.latitude/longitude/coordinateSource`, migration
  `20261212_fase5_experiencia`); sem coordenada, lista por UF com declaração —
  coordenada nunca é estimada. Clique abre o dashboard do município.
- **Telas**: busca global, catálogo/monitoramento, fiscal+folha
  (`GET /api/integrations/payroll`, CPF mascarado), agendamentos (admin),
  OSINT/documentos/comparação, correlação, IA/relatórios/digest e dashboard
  por município com fonte/data em cada número.
- **Acesso público (Seção 19)**: consulta sem login — dashboard, catálogo,
  alertas, busca, documentos, consultas OSINT (leitura), correlação, fiscal,
  folha agregada, relatórios, digest, análises (leitura) e settings públicos.
  Escrita/operação continua analyst+/admin; exports seguem exigindo login.
- **Financiamento comunitário**: `SiteSettings` (singleton) com chave Pix,
  payload copia-e-cola (gerado em BR Code com CRC16 quando não salvo), imagem
  de QR opcional configurável, link Apoia.se/Sponsors, meta mensal e
  arrecadado **somente** se registrado pelo admin (sem integração = "não
  informado", nunca simulado). `GET /api/settings/public` expõe só campos
  públicos; `PUT /api/settings` é admin. Sem dado bancário/credencial
  armazenado; contribuição não altera permissão nem resultado. UX discreta:
  botão no cabeçalho, rodapé, `/apoie`, convite após pesquisa e `/sobre`.
  QR em imagem só se o admin configurar a URL — sem lib de QR no projeto,
  o padrão é copia-e-cola com botão copiar (nunca QR falso).

## Transparência cidadã (2026-12-22)

Fluxo da página do município:

```text
/municipio/:ibge ──► /api/citizen ──► leitura do que já foi coletado
        │
        └─ primeira visita ──► mapping: SICONFI ► IBGE ► TSE ► PNCP
                               ► bens ► correlação ► sites ► cobertura
```

A página nunca consulta a fonte diretamente: lê o banco e mostra a situação de
cada tema. Uma etapa que falha não impede as outras.

Mudanças no modelo:

| Modelo | Mudança |
| --- | --- |
| `FiscalEntry` | Chave única passa a incluir `account` e `label` |
| `Contract` | `isRevenue`; `procurementId` passa a ser preenchido |
| `OrganUnit` | Passa a ser usado: CNPJ dos órgãos encontrados nas licitações |
| `ElectedOfficial` | Novo. Único por `source` e `externalId` |
| `PublicAssetRecord` | Novo. Único por `municipalityId` e `externalId` |
| `procurements_quarantine` | Tabela só em SQL com registros de outras esferas |

Regras de cálculo: [REGRAS-DE-NEGOCIO.md](REGRAS-DE-NEGOCIO.md). Motivos:
[decisoes](decisoes/README.md).
