# Histórico de decisões

Formato: contexto, decisão, consequência. Decisão revista ganha nova entrada.

## 1. Manter a arquitetura (2026-12-22)

A base (Fastify, Prisma, React) atende. Os problemas estavam nos coletores e na
navegação. Não houve reescrita nem dependência nova em produção.

## 2. Gasto vem do SICONFI, não da soma de contratos

É a única fonte nacional do gasto total. Contrato é compromisso e nem toda
despesa tem contrato. Consequência: o detalhe chega até a subfunção, não até
cada pagamento.

## 3. Coletar quando o cidadão abre a página

Coletar 5.571 municípios de uma vez esbarra no limite do PNCP. A primeira
visita dispara a busca, e os gastos aparecem antes por virem de fonte rápida.
Municípios já consultados são renovados a cada 7 dias.

## 4. Ler só parte dos arquivos do TSE

O ZIP nacional tem 78 MB. Lemos por faixa de bytes apenas o arquivo da UF, sem
gravar no disco e sem biblioteca extra. CPF, título e e-mail são ignorados na
leitura.

## 5. Quarentena em vez de exclusão

Licitações de outras esferas gravadas antes da correção vão para a tabela
`procurements_quarantine`. Nada foi apagado; a tabela pode ser removida depois
de conferida.

## 6. Classificação de bens por termos fixos

Preferimos regras legíveis a um modelo de IA: qualquer pessoa pode conferir por
que um registro está na lista. Consequência: textos vagos ficam de fora.

## 7. Migrations escritas à mão

As colunas `search_vector` são geradas em SQL e o Prisma não as conhece. O
`db push` as apagaria. Produção usa só `migrate deploy`.

## 8. Privacidade na saída, em um ponto só

Um gancho único na API mascara CPF e retira o registro bruto para quem não
opera a plataforma. Rota nova já nasce protegida.

## 9. Ritmo único para o PNCP

Dividir a consulta em partes ajuda com lentidão, mas piora o bloqueio 429. O
cliente distingue os dois casos e, se o bloqueio persiste, para e declara o que
faltou.

## 10. Coleta em TypeScript, não em Rust

Medido em 2026-12-22, numa coleta sem cache: em 81 s o servidor usou 0,97 s de
CPU, e o PNCP levou em média 54 s por página de contratos. O gargalo é a fonte,
que ainda bloqueia quem acelera. Trocar de linguagem não reduziria essa espera.
O ganho veio de até 4 consultas simultâneas, de não esperar por resposta em
cache e de não repetir ano fechado buscado há menos de 30 dias. Rever se a CPU
virar o limite, por exemplo com leitura de PDFs em massa.

## 11. Fila separada para as etapas rápidas

Gastos, população e eleitos saem em segundos e não esperam a coleta de contratos
de outros municípios. O teto de coletas longas continua valendo.

## 12. Fastify 4 e Zod 3 mantidos

`npm audit` aponta falhas corrigidas só em versões maiores. A troca pede uma
migração própria, com teste de todas as rotas. URLs malformadas foram testadas
contra as rotas protegidas e nenhuma passou sem login.
