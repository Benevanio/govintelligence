# 001 — Integridade dos dados coletados (P0)

## Requirements

Problema: verificação contra as APIs reais em 2026-12-22 mostrou que a coleta
existia no código, mas falhava ou gravava informação errada.

| # | Defeito | Evidência |
| --- | --- | --- |
| D1 | A coleta do SICONFI quebrava em qualquer município | A chave única `(relatório, anexo, conta, coluna)` colide: no RREO todas as funções usam `cod_conta=RREO2TotalDespesas`. Porto da Folha: 505 de 1.374 linhas do RREO 2025/6 e 289 de 846 da DCA 2025 |
| D2 | O RREO do ano corrente era pedido no bimestre em curso, ainda não publicado | 2026/6 vazio; 2026/5 com 1.302 linhas |
| D3 | Compras do Estado e da União eram atribuídas ao município | `codigoMunicipioIbge` do PNCP é o local da unidade compradora. Na amostra de 50 dos 216 pregões de Aracaju (set–out/2026), a maioria era das esferas E, F e N |
| D4 | Contratos só eram coletados se o CNPJ estivesse cadastrado, e só o da prefeitura | O IBGE não fornece CNPJ; fundos e câmara têm CNPJ próprio |
| D5 | O vínculo contrato ↔ licitação nunca acontecia | Comparava o número do próprio contrato e lia `numeroControlePNCPCompra`; o campo real é `numeroControlePncpCompra` |
| D6 | O status do contrato virava "Compras" | Usava `categoriaProcesso.nome` como situação |
| D7 | Contratos de receita somavam como gasto | O campo `receita` era ignorado |
| D8 | O link "fonte oficial" do PNCP não abria o registro | O formato real é `/app/editais/{cnpj}/{ano}/{sequencial}` |
| D9 | Falha do PNCP aparecia como coleta concluída | Virava apenas um aviso no log interno |
| D10 | CPF de fornecedor pessoa física e `rawData` saíam na API pública | `include: { supplier: true }` e registros completos |
| D11 | O scraper duplicava a licitação quando o status mudava | O hash incluía todas as células |
| D12 | Entrada inválida respondia HTTP 500 em vez de 400 em toda a API | O tratador de erros era registrado depois das rotas |
| D13 | O PNCP bloqueava a coleta com 429 e o resto das consultas se perdia | 21 de 29 chamadas negadas na primeira execução real |
| D14 | Coleta interrompida ficava "rodando" para sempre | Reinício da API durante a coleta |
| D15 | A verificação de saúde do PNCP pedia página de 1 item e recebia 400 | O mínimo aceito é 10 |

Regras de negócio:

- RN1. Só entra como gasto municipal o registro cuja fonte declara esfera
  municipal (`M`, ou `D` no Distrito Federal).
- RN2. Resposta vazia não cria relatório nem apaga dado já armazenado.
- RN3. Falha de fonte aparece no resultado da etapa e preserva o que existe.
- RN4. CPF só sai mascarado; `rawData` só para quem opera a plataforma.
- RN5. Repetir a coleta não duplica registros.

Critérios de aceite: coleta real de Porto da Folha e de Aracaju sem erro;
nenhum registro de esfera E/F/N; duas execuções seguidas com a mesma contagem.

## Design

- `FiscalEntry`: a chave única passa a incluir `account` e `label`. A gravação
  é uma troca transacional do conjunto do relatório, com `ChangeEvent` por
  diferença de valor.
- `latestRreo`: do bimestre corrente para trás até achar publicação.
- `PncpAdapter`: janelas contínuas de até 365 dias (13 a 20 consultas por ano
  em vez de 156), divididas ao meio quando a fonte não responde; esfera
  filtrada; avisos em `warnings`.
- `OrganUnit` (já existia, sem uso) guarda os CNPJs municipais descobertos nas
  licitações; contratos são coletados por órgão.
- O CNPJ da prefeitura vem de `SICONFI /entes`.
- `Contract` ganha `isRevenue`.
- Privacidade: um `preSerialization` central mascara CPF e remove `rawData`
  das respostas a quem não é admin ou analista.

## Tasks

- [x] T1 Migration e coletor SICONFI
- [x] T2 Adapter PNCP e worker de coleta
- [x] T3 Correlação por número da compra e por município
- [x] T4 Privacidade na saída da API
- [x] T5 Scraper idempotente
- [x] T6 Testes de regressão com payload real reduzido

## Verification

Ver [docs/TESTES.md](../../TESTES.md).
