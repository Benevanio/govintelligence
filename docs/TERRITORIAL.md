# Mapeamento territorial e monitoramento nacional (Seção 20)

Cobertura territorial real, sem falsa cobertura: **cadastro ≠ monitoramento**
e **fonte identificada ≠ integrada ≠ monitorada**. Onde falta evidência, a
plataforma diz exatamente isso ("Fonte não identificada.", "Fonte
identificada, integração pendente.", "Status não verificado." etc.).

## Cadastro territorial oficial (IBGE)

- Fonte: API de Localidades do IBGE
  (`https://servicodados.ibge.gov.br/api/v1/localidades` — `/regioes`,
  `/estados`, `/municipios`). Documentação:
  https://servicodados.ibge.gov.br/api/docs/localidades
- Validação ao vivo em 2026-12-12: **5 regiões, 27 UFs e 5.571 municípios**
  retornados pela API (número da fonte na data; a sincronização reporta o
  número que a API der a cada execução).
- Importa: regiões, 27 UFs, todos os municípios, código IBGE, nome oficial,
  UF, região, região geográfica imediata e intermediária, microrregião e
  mesorregião (divisão legada, quando publicada).
- **Coordenadas/área:** a API de Localidades **não** fornece coordenadas nem
  dados territoriais de área. A fonte geográfica oficial é a **Malha
  Municipal Digital do IBGE** (geoftp.ibge.gov.br). Coordenada só entra com
  proveniência registrada (`coordinateSource`); nunca estimada a partir do
  nome. A importação da malha (arquivos grandes, processamento geoespacial)
  é etapa separada documentada — o mapa plota só coordenada real existente.
- Disparo automático (usuário final não cadastra município nem sincroniza):
  na primeira subida com a base vazia o boot sincroniza em segundo plano e
  cria o agendamento semanal `kind=territorial_sync`; ao selecionar uma UF
  ainda não carregada em qualquer tela, a leitura pública busca aquela UF
  (`GET /estados/{UF}/municipios`), persiste e responde com os municípios
  (deduplicação de chamadas simultâneas + cooldown de 5 min após falha do
  IBGE, com status `unavailable` declarado na resposta). Manual continua
  existindo: `POST /api/territorial/sync-ibge` (analyst+).
  `TERRITORIAL_AUTO_SYNC=false` desliga o automático. São 3 requisições à
  API oficial por sincronização completa.
- Reconciliação (20.9): renomeação, mudança de UF/região e retorno à fonte
  geram `ChangeEvent` com antes/depois; município que some da fonte vira
  `territorialStatus='not_in_source'` e é **preservado** — histórico nunca é
  apagado silenciosamente.

## Instituições municipais (20.2)

Checklist por município (prefeitura, gabinete, secretarias, procuradoria,
controladoria, ouvidoria, câmara, tribunal de contas, ministério público,
tribunal de justiça, universidade, hospital, autarquia, empresa pública,
consórcio). Registro só com evidência: `POST /api/territorial/institutions`
exige `sourceUrl`; `verified` só com domínio oficial ou confirmação
explícita do analista. Item sem registro = "Fonte não identificada." —
não se presume que todo órgão tenha portal ou API.

## Comarcas (20.3)

Estrutura independente: Tribunal → Comarca → Municípios abrangidos (M:N) →
Unidades judiciárias. Divisão judiciária ≠ divisão administrativa.

**Limite real verificado:** não há base nacional estruturada e oficial de
comarcas × municípios acessível por API pública. A organização judiciária é
estadual (cada TJ/Corregedoria publica a sua, geralmente em PDF/página) e o
CNJ não expõe essa relação como dado estruturado. Por isso o módulo é
completo, mas a carga é por **importador CSV/JSON de fonte oficial**:

```
POST /api/territorial/comarcas/import   (analyst+)
{ "sourceUrl": "https://www.tjse.jus.br/...", "csv": "tribunal,comarca,uf,codigo_ibge,forum\n..." }
```

- `sourceUrl` obrigatória, gravada em cada registro; `verified` só se o
  domínio for oficial judiciário/governamental (`.jus.br`, `.mp.br`,
  `.gov.br`...), senão `unverified`.
- Município por código IBGE de 7 dígitos; código desconhecido é reportado,
  nunca criado. Vários códigos por linha = vários municípios na comarca;
  o mesmo município pode estar em mais de uma comarca (M:N).
- Sem importação, a UI/API exibem "Comarca não mapeada". Comarca nunca é
  inferida do nome do município. Nada de processo sigiloso ou dado pessoal
  restrito — só estrutura institucional pública.

## Discovery Engine territorial (20.4/20.8)

- Por município: consultas OSINT/dork para site da prefeitura, câmara,
  transparência, diário oficial, licitações, contratos, servidores,
  despesas, receitas, obras, legislação, API e dados abertos (só conteúdo
  legitimamente público; ver regras OSINT da Fase 3).
- Candidatos: URLs já conhecidas (portal/API cadastrados), documentos OSINT
  do município e, **se configurado**, Google Custom Search API oficial
  (`GOOGLE_CSE_API_KEY`/`GOOGLE_CSE_CX`). Sem provedor, as consultas ficam
  registradas como pendentes no checkpoint — nenhuma fonte é inventada e
  nenhum buscador é raspado.
- Validação antes de marcar oficial: domínio oficial brasileiro
  (`.gov.br`/`.leg.br`/`.jus.br`...) + compatibilidade com município/UF.
  Resultado de buscador sozinho entra como `pending_validation`
  ("Status não verificado."); identificado entra como
  `integration_pending` ("Fonte identificada, integração pendente.").
- Fila persistente (`DiscoveryJob`): claim atômico anti-duplicação,
  concorrência limitada (padrão 3, teto 10), rate limit e circuit breaker
  por domínio, retry com backoff exponencial (teto 1h, 5 tentativas),
  checkpoint por etapa com retomada. Falha de uma prefeitura não para as
  demais. Disparo: `POST /api/territorial/discovery/enqueue` /
  `/discovery/run`, ou agendamento `kind=discovery`.

## Matriz de cobertura (20.5)

Um registro por município, 9 estados (`not_mapped` → `monitoring_operational`,
incluindo `source_unavailable`, `source_nonexistent`, `awaiting_validation`)
e **percentual comprovado** calculado só de evidências (cadastro IBGE 10%,
prefeitura 10%, câmara 10%, transparência 15%, diário 5%, licitações 10%,
contratos 10%, APIs 5%, tribunal 5%, comarca 5%, fonte integrada 10%,
fonte funcionando em coleta real 5%). Município só cadastrado = "Mapeado"
com 10% — nunca "monitorado". Dado já coletado do PNCP ou do SICONFI conta como
evidência de licitações, contratos, API e fonte integrada. Pendências ficam visíveis por município;
indicadores nacionais/estaduais são calculados dos registros reais.

## Monitoramento e eventos (20.6)

`TerritorialEvent` registra descoberta, mudança territorial, fonte
indisponível/disponível e mudança de cobertura com evidência, fonte, data e
método; mudanças de registro seguem em `ChangeEvent` e alertas no sistema
de alertas existente. Coletas de conteúdo (licitações, contratos etc.)
continuam nos coletores das fases anteriores — fonte só vira
`monitoring_operational` com coleta real registrada
(`POST /api/territorial/sources/:id/validate`, analyst+).

## Painel nacional (20.7)

`/territorial` no frontend e `/api/territorial/*` (leitura pública, escrita
analyst+): indicadores nacionais, navegação região → estado → município,
busca, filtro de não mapeados, detalhe com checklist de instituições/fontes,
comarca, histórico de eventos e pendências; seção Tribunal → Comarca.
Mapa SVG existente, só com coordenada real.

## Critérios de aceite (20.10) — estado honesto

| Critério | Estado |
|---|---|
| Base territorial oficial importável e validada | Importador real; API validada ao vivo (5/27/5.571 em 2026-12-12). Carga no banco depende de `prisma generate` + `migrate deploy` + disparo da sincronização no ambiente do mantenedor. |
| Estados e municípios na navegação | Implementado (painel + API), populado após a sincronização. |
| Códigos IBGE validados | Parse exige código/nome/UF; item inválido é descartado e contado. |
| Comarcas com fontes oficiais | Módulo + importador prontos; **nenhuma comarca carregada** — não há base nacional estruturada oficial acessível; carga é por TJ/CNJ via importador. Estado exibido: não mapeada. |
| Descoberta de instituições implementada | Checklist + registro com evidência + Discovery Engine. Cobertura real cresce com execução/validação, não por presunção. |
| Rastreabilidade das fontes | `sourceUrl`/evidência/método/data em instituições, fontes, comarcas e eventos. |
| Integrações testadas de verdade | IBGE validado ao vivo; testes Jest da fase cobrem parse/reconciliação/cobertura/validação/comarca. Coleta municipal continua por fonte integrada nas fases anteriores. |
| Monitoramento funcionando | Fila/agendamento/eventos implementados; operação contínua depende de deploy + agendamentos criados + fontes integradas. |
| Históricos persistidos | ChangeEvent territorial + TerritorialEvent, sem apagar. |
| Indicadores com dados reais | Calculados do banco; vazio é exibido como vazio. |
| Sem dado fictício como real | Regra aplicada em código e textos. |
| Pendências visíveis | Por município (matriz) e neste documento. |

Pendências declaradas: coordenadas/malha municipal (importação geoespacial
separada), carga de comarcas por tribunal, provedor de busca opcional para
descoberta automática ampla, e a subida operacional (migration + primeira
sincronização + agendamentos) no Docker do mantenedor.
