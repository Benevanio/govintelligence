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

## Limites

- Leitor de tela não foi testado com pessoas; só verificação automática.
- Não houve teste de carga.
- Coleta de capital não foi concluída nesta rodada: Aracaju tem gastos,
  eleitos e licitações, e os contratos ainda estavam em andamento.
