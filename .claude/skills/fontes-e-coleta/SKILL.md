---
name: fontes-e-coleta
description: Regras e fatos verificados das fontes do GovIntelligence (PNCP, SICONFI, TSE, IBGE). Leia antes de criar ou alterar coletor, adapter, etapa de mapeamento ou cálculo de gasto.
---

# Fontes e coleta

Leia também `docs/INTEGRACOES.md` (mapa das fontes) e `docs/REGRAS-DE-NEGOCIO.md`.

## Regras

1. Teste a API real antes de escrever o coletor. Anote data, URL e resultado
   no comentário do arquivo. Nome de campo suposto já causou perda de dados.
2. Todo registro guarda fonte, `sourceUrl`, `collectedAt` e chave externa.
3. Repetir a coleta não pode duplicar nem apagar. Resposta vazia não apaga.
4. Falha parcial aparece no detalhe da etapa. Nunca vira "nenhum registro".
5. Não contorne bloqueio (403, captcha, robots). Registre como limitação.
6. Não guarde CPF, e-mail, título, nascimento ou endereço de pessoa física.
7. Toda chamada ao PNCP passa por `lib/portal/pncp-client.ts`, que controla o
   ritmo. As demais usam `portalHttp`, com proteção anti-SSRF.

## Armadilhas conhecidas

- PNCP: `codigoMunicipioIbge` é onde fica o comprador, não o ente. Filtre
  `orgaoEntidade.esferaId`.
- PNCP: `/contratos` só filtra por `cnpjOrgao`; fundos e câmara têm CNPJ próprio.
- PNCP: contrato com `receita: true` é dinheiro que entra. O campo falha e não
  existe em licitação; a regra de texto está em `lib/revenue.ts`.
- SICONFI: `cod_conta` não identifica a linha. Use conta e rótulo também.
- SICONFI: o bimestre em curso ainda não foi publicado. Tente do atual para trás.
- SICONFI: despesa intraorçamentária fica fora do total.
- TSE: o código do município não é o do IBGE. Use a tabela oficial.

## Banco

As colunas `search_vector` existem só em SQL. `prisma db push` e
`prisma migrate dev` tentam removê-las: escreva a migration à mão e aplique
com `prisma migrate deploy`.
