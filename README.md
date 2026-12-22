# GovIntelligence

**Inteligência, transparência e monitoramento de APIs governamentais — com fonte, sem login, sem paywall.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Fastify](https://img.shields.io/badge/Fastify-000000?style=for-the-badge&logo=fastify&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)

> Este projeto nasceu como `observatorio-gastos-publicos` e foi renomeado
> para **GovIntelligence**. O nome antigo fica registrado como origem
> histórica; o repositório atual é
> [github.com/Benevanio/govintelligence](https://github.com/Benevanio/govintelligence).

## Por que eu fiz isso

Eu sou o Benevanio, desenvolvedor, de Porto da Folha/SE. Eu **não tenho
partido político**. Não gosto de imposto e não gosto de um Estado supremo
do jeito que está agora — grande pra cobrar, pequeno pra entregar.

Eu vejo isso dentro da minha própria casa: meu irmão tem síndrome de Down
e aqui no município não tem escola nem tratamento adequado pra ele.
Enquanto isso, o que não falta é festa. Festa atrás de festa.

Não sou contra festa, contra cultura, contra o vaqueiro — a Festa do
Vaqueiro é tradição da nossa terra. Sou contra a gente não conseguir
**enxergar** quanto custa, pra onde vai o dinheiro e o que deixou de ser
feito com ele. Dinheiro público não é dinheiro de ninguém: é dinheiro de
todo mundo, inclusive de quem paga imposto sem ter o básico de volta.

Então eu construí a ferramenta que eu queria que existisse: ela coleta os
dados das fontes oficiais, organiza, cruza, monitora e mostra — sempre
com o caminho de volta pra fonte, pra qualquer pessoa conferir. Sem
acusação automática, sem número inventado, sem precisar de login pra
consultar o que já é público.

## Um exemplo real: a 54ª Festa do Vaqueiro de Porto da Folha (2026)

Levantei no [Portal da Transparência de Porto da Folha](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026)
as inexigibilidades de shows da 54ª Festa do Vaqueiro (setembro/2026).
O levantamento inicial tinha 11 shows somando R$ 1,78 milhão; varrendo o
relatório completo de licitações de 2026 do portal, encontrei **34 shows**
contratados para a festa:

| Artista | Processo | Valor homologado/final | Fonte |
| --- | --- | ---: | --- |
| César Menotti e Fabiano | Inexigibilidade 35/2026 | R$ 650.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Zé Vaqueiro O Original | Inexigibilidade 31/2026 | R$ 600.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Tarcísio do Acordeon | Inexigibilidade 40/2026 | R$ 520.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031510) |
| Iguinho e Lulinha | Inexigibilidade 15/2026 | R$ 470.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4029929) |
| Mano Walter | Inexigibilidade 33/2026 | R$ 400.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Devinho Novaes | Inexigibilidade 34/2026 | R$ 280.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Fernandinha | Inexigibilidade 56/2026 | R$ 270.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031621) |
| Samyra Show | Inexigibilidade 37/2026 | R$ 250.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031507) |
| Heitor Santos | Inexigibilidade 45/2026 | R$ 200.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031589) |
| Mulheres Perdidas | Inexigibilidade 62/2026 | R$ 200.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Ramon & Randinho | Inexigibilidade 41/2026 | R$ 180.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031511) |
| Luanzinho Moraes | Inexigibilidade 36/2026 | R$ 150.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Painel de Controle | Inexigibilidade 49/2026 | R$ 150.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031593) |
| Túlio Duarte | Inexigibilidade 43/2026 | R$ 100.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031513) |
| Lucas Passos | Inexigibilidade 50/2026 | R$ 100.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031594) |
| Heraldo Júnior e Emanoel | Inexigibilidade 38/2026 | R$ 100.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031508) |
| Júnior & Jorge | Inexigibilidade 46/2026 | R$ 100.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031590) |
| Arthur Allancid | Inexigibilidade 47/2026 | R$ 100.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Heytor o Boyzinho | Inexigibilidade 59/2026 | R$ 100.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Galeguinho o Original | Inexigibilidade 63/2026 | R$ 100.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Ygor Raniere | Inexigibilidade 48/2026 | R$ 80.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031592) |
| Walfredo | Inexigibilidade 66/2026 | R$ 80.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Forró Frutos Nordestinos | Inexigibilidade 67/2026 | R$ 75.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Luiz Fontineli | Inexigibilidade 54/2026 | R$ 70.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031598) |
| Lourinho do Acordeon | Inexigibilidade 42/2026 | R$ 70.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Alan Vaqueiro | Inexigibilidade 39/2026 | R$ 60.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031509) |
| Dudu Moral | Inexigibilidade 57/2026 | R$ 60.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031622) |
| Forró Mulheres | Inexigibilidade 61/2026 | R$ 60.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Marcos Vinícius | Inexigibilidade 44/2026 | R$ 30.000 | [processo](https://portodafolha.se.gov.br/portal/licitacao?id=4031514) |
| Pecado a Estrela das Vaquejadas | Inexigibilidade 60/2026 | R$ 30.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Antônio Carlos du Aracaju | Inexigibilidade 65/2026 | R$ 30.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Sérgio Lucas | Inexigibilidade 51/2026 | R$ 20.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| A Cor do Pecado | Inexigibilidade 64/2026 | R$ 15.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| Luiz Brunno | Inexigibilidade 58/2026 | R$ 12.000 | [relatório](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026) |
| **Total só de shows encontrados** | **34 processos** | **R$ 5.712.000** | |

Isso é **pelo menos R$ 5,71 milhões só em shows** — cerca de
**R$ 208,89 por habitante**, usando a população de 27.345 habitantes
(IBGE, 2026). Fora os shows, achei ainda a Dispensa 3/2026
(R$ 25.600) do projeto de combate a incêndio e pânico da festa, no mesmo
[relatório do portal](https://portodafolha.se.gov.br/portal/licitacoes/exportar/1/0/2026).

**Ressalvas honestas, do jeito que o sistema trabalha:**

- São valores **homologados/finais dos processos**, não necessariamente
  o valor efetivamente **pago** — pagamento é outra etapa (empenho,
  liquidação, pagamento) e precisa ser conferido à parte.
- O total é um **piso, não o custo da festa**: estrutura, palco, som,
  iluminação e segurança podem estar em atas de registro de preços
  genéricas do município (encontrei atas de estrutura/sonorização, mas
  sem vínculo específico com a festa não dá pra atribuir valor — e eu
  não vou inventar atribuição).
- Nada aqui afirma irregularidade. Inexigibilidade para show de artista
  exclusivo é um instrumento previsto em lei. O ponto é outro: **prioridade
  e transparência**. Quem decide gastar precisa mostrar; quem paga tem o
  direito de ver, comparar e cobrar.

É exatamente esse tipo de levantamento — com fonte, processo e valor —
que o GovIntelligence automatiza.

## Para quem só quer consultar

Abra o site, escolha o estado e o município. Não precisa de cadastro. A página
do município mostra, em linguagem simples:

- quanto foi gasto e em quais áreas;
- contratos, licitações e fornecedores;
- quem foi eleito para a prefeitura e a câmara;
- valor dos bens e compras de veículos, máquinas e equipamentos;
- a fonte oficial e a data de cada informação, e o que ainda não existe.

No primeiro acesso a um município, a busca nas fontes começa sozinha. Os gastos
costumam aparecer em menos de um minuto; contratos podem levar vários minutos,
e mais nas capitais. As ferramentas técnicas continuam em **Mais dados**.

## O que ele faz

- **Catálogo de APIs governamentais**: fontes oficiais (PNCP, SICONFI/
  Tesouro, IBGE, CGU, TCU, TSE, Banco Central, Compras.gov.br e outras)
  com instituição, URL, autenticação, limites, status honesto
  (`operational` só com validação registrada) e histórico.
- **Monitoramento**: health checks sintéticos com histórico imutável,
  detecção de mudança de schema, circuit breaker, incidentes e alertas.
- **Coleta com proveniência**: licitações, contratos, pagamentos,
  fornecedores, folha/servidores, fiscal (RREO/RGF/DCA) — todo registro
  com `sourceUrl`, `collectedAt`, hash e método. Recoleta não duplica.
- **Correlação**: cruza PNCP ↔ órgão ↔ contrato ↔ fornecedor ↔
  pagamentos ↔ sanções, com grau de confiança e divergências apontadas.
- **Anomalias responsáveis**: regras que apontam o que *merece análise
  documental* — nunca classificam nada automaticamente como corrupção
  ou fraude.
- **IA com citações**: resumo e Q&A só com fonte, URL, datas, trecho e
  confiança; sem chave configurada, declara indisponível em vez de
  inventar resposta.
- **OSINT público**: biblioteca de consultas e fetch de documentos
  públicos com anti-SSRF, robots.txt respeitado e origem registrada.
- **Dashboard e busca global**: visão nacional e por município, mapa,
  filtros, alertas públicos e relatórios.

## Acesso público, sem login

Consulta é livre: dashboard, municípios, licitações, contratos,
pagamentos, catálogo, alertas públicos, busca e relatórios **sem
cadastro e sem paywall**. Login existe só para operação e administração
(coletas, importações, configurações). Contribuição voluntária não
compra acesso privilegiado nem muda resultado nenhum.

## Financiamento voluntário

O projeto é gratuito e continua gratuito. Quem quiser ajudar a manter
servidor e domínio encontra a seção **"Ajude a manter este projeto"**
no site (Pix e link configuráveis pelo admin, meta mensal e custos
explicados na página "Sobre"). Arrecadado só é exibido com integração
confiável — nunca estimado ou simulado. Sem pop-up invasivo, sem
bloqueio: apoio é voluntário, ponto.

## Prints

Telas reais de **Porto da Folha (SE)**, com os dados oficiais coletados em
22/12/2026.

**Escolha da cidade, sem login**

![Página inicial com Sergipe selecionado e Porto da Folha na lista](docs/screenshots/inicio.png)

**Resumo: quanto foi gasto e em quê**

![Resumo de Porto da Folha: R$ 124,5 milhões pagos em 2026, até outubro, com a educação em primeiro lugar](docs/screenshots/resumo.png)

**Gastos: reservado, entregue e pago**

![Gastos de 2026 separados em empenhado, liquidado e pago, com valores por área](docs/screenshots/gastos.png)

**Contratos, com link para a fonte oficial**

![Lista de contratos com um deles aberto, mostrando contratado, órgão, valor e vigência](docs/screenshots/contratos.png)

**Políticos eleitos e gastos no mandato**

![Prefeito e vice eleitos, segundo o TSE, e o total gasto pelo município em cada ano do mandato](docs/screenshots/politicos.png)

**Veículos e máquinas**

![Compra de duas ambulâncias com valor por unidade, fornecedor e órgão](docs/screenshots/veiculos.png)

**No celular, em modo escuro**

<img src="docs/screenshots/celular.png" alt="Resumo de Porto da Folha na tela do celular, em modo escuro" width="300">

## Como funciona / arquitetura

```text
Fontes oficiais ──► Coletores (adapters por fonte, cliente HTTP resiliente,
                    anti-SSRF com lookup DNS pinado, redirects validados)
                         │  rawData + sourceUrl + collectedAt + hash
                         ▼
Catálogo de APIs ──► Monitoramento (health checks, incidentes, alertas)
                         │
                         ▼
                    PostgreSQL normalizado (municípios, órgãos,
                    licitações, contratos, pagamentos, folha, fiscal)
                         │
                         ▼
                    Correlação + anomalias + IA com citações
                         │
                         ▼
                    API Fastify (RBAC, rate limit Redis, cookie+CSRF)
                         │
                         ▼
                    Frontend React/Vite (rotas lazy, acesso público)
```

Stack: Fastify + TypeScript + Prisma + PostgreSQL + Redis no backend;
React + Vite + Tailwind + Recharts no frontend; Docker Compose para
subir tudo. Detalhes em [`docs/ARQUITETURA-DADOS.md`](docs/ARQUITETURA-DADOS.md)
e na auditoria em [`docs/AUDITORIA.md`](docs/AUDITORIA.md).

## Fontes

PNCP (licitações/contratos nacionais), SICONFI/Tesouro (fiscal por
código IBGE), IBGE (população/per capita), portais municipais de
transparência (ex.: Porto da Folha/SE), catálogo monitorado de APIs
federais/estaduais e importação manual CSV/XLSX quando a fonte não tem
API. Fonte fora do ar aparece como falha registrada — nunca como dado
preenchido.

## Como rodar

Pré-requisito: Docker com plugin Compose.

```bash
git clone https://github.com/Benevanio/govintelligence.git
cd govintelligence
cp .env.example .env   # defina POSTGRES_PASSWORD e AUTH_SECRET
npm start              # sobe db, redis, backend e frontend
```

Frontend em http://localhost:3000, API em http://localhost:3001.
Depois crie o admin (sem senha padrão) e rode a primeira coleta.

**Produção** (HTTPS, backup, métricas, troubleshooting):
[`docs/OPERACAO.md`](docs/OPERACAO.md) +
`docker compose -f docker-compose.prod.yml up -d --build`.

Testes: `npm test` (Jest, backend) · build: `npm run build`. Estratégia e
resultados em [`docs/TESTES.md`](docs/TESTES.md).

Documentação: [inventário](docs/INVENTARIO.md) ·
[integrações e cobertura](docs/INTEGRACOES.md) ·
[regras de negócio](docs/REGRAS-DE-NEGOCIO.md) ·
[especificações](docs/specs/README.md) · [decisões](docs/decisoes/README.md).

## Fases

1. **Fundação** — auditoria, catálogo de APIs, monitoramento, auth/RBAC,
   anti-SSRF, rate limiting.
2. **Integrações** — PNCP, SICONFI, IBGE, folha, agendamento por fonte.
3. **Inteligência** — OSINT público, documentos, correlação.
4. **Análise** — IA com citações, anomalias, relatórios, alertas.
5. **Experiência** — dashboard nacional, mapa, busca global, telas.
6. **Produção** — hardening (SSRF pinado, cookie httpOnly + CSRF, rate
   limit compartilhado), performance (índices, cache, rotas lazy),
   observabilidade (logs JSON, `/metrics`, readiness real), backup/
   recuperação, deploy documentado e CI.
7. **Territorial nacional** — cadastro oficial IBGE (regiões, 27 UFs,
   todos os municípios), instituições e fontes por município com
   evidência, comarcas (importador de fonte oficial de tribunal/CNJ),
   Discovery Engine com validação, matriz de cobertura honesta e painel
   nacional. Detalhes e limites reais em
   [`docs/TERRITORIAL.md`](docs/TERRITORIAL.md): cadastro não é
   monitoramento, e onde não há fonte evidenciada a plataforma diz
   "Fonte não identificada" — sem falsa cobertura.

## Licença

[MIT](LICENSE). Use, copie, melhore — e se usar pra fiscalizar a sua
cidade também, melhor ainda.
