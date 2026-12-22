# 002 — Experiência cidadã (P1)

## Requirements

Problema: a página inicial era um painel técnico, com 13 itens de "mais dados"
no menu, e não respondia às perguntas do cidadão. Resultado esperado: escolher
estado e município e entender, sem login, quanto foi gasto, em quê, com quem,
quem foi eleito, o que o município comprou e onde conferir.

Regras de negócio:

- RN1. O total gasto vem da declaração do município ao Tesouro (SICONFI). Soma
  de contratos nunca é apresentada como gasto: contrato é compromisso.
- RN2. Ano fechado usa **despesas pagas** (DCA). Ano em andamento usa o RREO
  mais recente: total pago, e áreas pelo valor **liquidado**, porque o
  relatório não traz o pago por área. A tela diz qual dos dois está mostrando.
- RN3. Despesas intraorçamentárias ficam fora do total, para não contar duas
  vezes.
- RN4. Políticos: só eleitos segundo o TSE. O registro prova a eleição, não o
  exercício atual. Nada de CPF, e-mail, título ou nascimento.
- RN5. O vínculo entre eleito e gasto é institucional (prefeito ↔ Executivo,
  vereadores ↔ Câmara) e vem com a ressalva de que não indica autoria do gasto.
- RN6. Patrimônio: não há base nacional da frota municipal. Mostramos o valor
  contábil declarado (DCA, anexo I-AB) e as **compras documentadas** no PNCP,
  sem chamar isso de frota.
- RN7. Registro de preços não é compra efetivada e aparece marcado.
- RN8. Cada tema informa se tem dado, se ainda não foi buscado, se a fonte
  falhou ou se não existe fonte nacional.

Critérios de aceite: o fluxo início → estado → município → gastos → detalhe →
fonte oficial funciona em celular e computador, com teclado e leitor de tela.

## Design

API pública, somente leitura, em `/api/citizen` (`:ref` = código IBGE ou id):

| Rota | Conteúdo |
| --- | --- |
| `GET /coverage` | Municípios com dado, por UF |
| `GET /coverage` | Estados e quantidade de municípios com dados |
| `GET /states/:uf/municipalities` | Municípios do estado para a escolha inicial |
| `GET /municipalities/:ref` | Identificação, resumo e disponibilidade por tema |
| `GET /municipalities/:ref/spending?year=` | Totais, áreas, tipos de despesa e histórico |
| `GET /municipalities/:ref/organs` | Contratado por órgão |
| `GET /municipalities/:ref/suppliers` | Fornecedores por valor contratado |
| `GET /municipalities/:ref/officials` | Eleitos e vínculo institucional |
| `GET /municipalities/:ref/assets` | Valor contábil e registros de frota e máquinas |

Modelos novos: `ElectedOfficial` (único por `source, externalId`) e
`PublicAssetRecord` (único por `municipalityId, externalId`).

TSE: `consulta_cand_2024.zip` do CDN de dados abertos, lido por faixa de bytes
(só o arquivo da UF) e ligado ao IBGE pela tabela oficial `municipio_tse_ibge`.
A API do DivulgaCand responde 403 a clientes automáticos e não é usada.

Frontend: `/` (escolha), `/municipio/:ibge/:aba`, `/mais-dados` (ferramentas
técnicas preservadas) e menu de operação só para quem faz login.

## Tasks

- [x] T1 Modelos, migration e coletores TSE e patrimônio
- [x] T2 API `/api/citizen`
- [x] T3 Etapas de mapeamento na ordem que interessa ao cidadão
- [x] T4 Navegação, página inicial e página do município
- [x] T5 Testes de API, ingestão, interface, acessibilidade e ponta a ponta

## Verification

Ver [docs/TESTES.md](../../TESTES.md).
