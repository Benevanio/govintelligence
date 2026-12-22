# Testes

## Como rodar

| O quê | Comando |
| --- | --- |
| Unidade, API, ingestão e regressão | `cd backend && npm test` |
| Tipos e estilo | `cd backend && npm run typecheck && npm run lint` |
| Telas | `cd frontend && npm run lint && npm run build` |
| Ponta a ponta | aplicação no ar e `cd frontend && npm run test:e2e -- mobile light` |

O CI roda tudo, menos o ponta a ponta, que precisa do Chrome instalado e de
dados reais no banco.

## O que cada camada cobre

- **Ingestão e consistência:** esfera municipal, linhas fiscais, vínculo de
  contrato e compra, limite do PNCP, falha parcial declarada.
- **API e segurança:** acesso por perfil, validação, CPF mascarado, registro
  bruto oculto, busca por CPF recusada.
- **Ponta a ponta** (`frontend/e2e/fluxo-cidadao.mjs`): estado, município,
  gastos, detalhe, fonte oficial, contratos, políticos, veículos e fontes. Em
  cada tela, falha se houver violação WCAG 2 A/AA ou rolagem lateral.

Os testes do Jest usam respostas reais reduzidas ou banco simulado, sem rede.

## Verificação com dados reais em 2026-12-22

| Verificação | Resultado |
| --- | --- |
| Soma das áreas igual ao total por tipo (Aracaju, SICONFI) | Igual ao centavo: R$ 3.740.885.901,41 |
| Recoleta de Porto da Folha, 2026 | 230 encontrados, 0 novos; totais inalterados (303 licitações, 238 contratos) |
| Primeira visita a Amparo do São Francisco | Gastos na tela em 13 s |
| Link de contrato | Abre o mesmo contrato no PNCP |
| Ambulâncias de Porto da Folha | 2 unidades, R$ 279.980,00, com fornecedor e fonte |
| CPF nas rotas públicas | Nenhum completo em 5 rotas consultadas |
| URL malformada em rota protegida | 401 ou 400 em 9 variações |
| Amparo do São Francisco sem contratos | Confirmado: PNCP vazio para 3 CNPJs, 2025 e 2026 |
| Estatais em Aracaju | 35 licitações em quarentena: DESO (28) e Banese (7) |
| Eleição suplementar (Conchas/SP, 06/12/2026) | Só a chapa nova aparece |
| Sanções da CGU | 14.544 no CEIS e 1.851 no CNEP, só empresas |

## Carga (2026-12-22, uma máquina, coleta rodando ao mesmo tempo)

| Visitantes simultâneos | Antes | Depois do cache de gastos |
| --- | --- | --- |
| 20 | 9 req/s, p95 3,2 s | 60 req/s, p95 0,7 s |
| 100 | 15 req/s, p95 17,9 s | 70 req/s, p95 2,6 s |

Sem erros nas duas rodadas. A lista de fornecedores é a mais lenta.

## Teclado e leitor de tela

Nas 8 telas: um `h1`, sem salto de nível, marcos de página presentes, todo
controle com nome e foco visível, título próprio em cada aba.

## Limites

- Ninguém que usa leitor de tela testou ainda; a verificação é automática.
- O teste de carga foi local; o servidor de produção pode ter outro resultado.
