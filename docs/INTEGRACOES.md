# Mapa de integrações e cobertura

Situação verificada em 2026-12-22, executando cada integração.

## Fontes em uso

| Fonte | O que traz | Acesso | Cobertura | Código |
| --- | --- | --- | --- | --- |
| SICONFI (Tesouro) | Gasto por área e tipo, bens, receita, CNPJ da prefeitura | API aberta | Nacional; depende do envio pelo município | `integrations/siconfi.service.ts` |
| PNCP | Licitações, contratos, fornecedores, itens de compra | API aberta, com limite de ritmo | Nacional, desde a Lei 14.133/2021 | `adapters/pncp.adapter.ts`, `assets/assets.service.ts` |
| CGU (CEIS e CNEP) | Empresas punidas, em todo o país | Arquivo diário aberto, sem chave | Nacional | `intelligence/sanctions.service.ts` |
| TSE | Eleitos em 2024 | Arquivos abertos (CSV em ZIP) | Nacional, exceto DF | `officials/tse.service.ts` |
| IBGE | Municípios, códigos e população | API aberta | 5.571 municípios | `integrations/ibge.service.ts`, `territorial/` |
| Portal do município | Licitações do portal próprio | Página pública | Só onde o site oficial é encontrado e permite leitura | `scraping/`, `adapters/porto-da-folha.adapter.ts` |
| Planilhas | Pagamentos e folha | Importação por operador | Onde houver importação | `imports/` |

## O que limita cada fonte

**PNCP**
- Bloqueia o IP com HTTP 429, sem informar o tempo. Medido: cerca de 40 s de
  bloqueio; a uma chamada a cada 2 s, 3 de 72 foram negadas. Usamos 2,5 s e até 4 em paralelo,
  com ritmo central e espera automática no bloqueio.
- `/contratos` levou até 70 s por página. A primeira busca de uma capital leva
  dezenas de minutos.
- Não tem contratos antigos de quem ainda usava a Lei 8.666/1993.
- A esfera é declarada pelo próprio órgão. A DESO, empresa do Estado de
  Sergipe, consta como municipal em Aracaju e por isso aparece lá.

**SICONFI**
- Ano em andamento vem por bimestre, com atraso. Por área, só o valor
  liquidado.
- Não separa veículos dos outros bens móveis.
- Não traz pagamento individual.

**TSE**
- Prova quem foi eleito, não quem está no cargo hoje.
- Não há fonte nacional de secretários municipais.
- O DivulgaCandContas responde 403 a clientes automáticos e não é usado.

## O que não tem fonte nacional

| Informação | Onde existe | O que mostramos |
| --- | --- | --- |
| Pagamento por pagamento | Portal de cada município | Total pago por área |
| Salário individual | Portal de cada município | Total gasto com pessoal |
| Lista da frota | Quase nunca publicada; pode ser pedida pela LAI | Valor dos bens e compras documentadas |
| Secretários municipais | Site ou diário oficial do município | Texto pronto para pedir pela LAI |

## Cobertura territorial

- Cadastro: todos os municípios do IBGE.
- Dados: coletados quando alguém abre a página do município pela primeira vez e
  renovados a cada 7 dias (até 10 municípios a cada 6 horas).
- Números atuais por UF: `GET /api/citizen/coverage`.
- Site oficial: o sistema testa `cidade.uf.gov.br` e `cidade.uf.leg.br` e só
  registra se a página responder no mesmo domínio e citar o município. Cidade
  com endereço fora do padrão depende da busca do Google (chave opcional).
- Instituições, comarcas e descoberta de sites: [TERRITORIAL.md](TERRITORIAL.md).
