---
name: experiencia-cidada
description: Como escrever e desenhar as telas públicas do GovIntelligence. Leia antes de alterar frontend/src/citizen, textos públicos, gráficos ou a API /api/citizen.
---

# Experiência do cidadão

Quem usa: qualquer pessoa, no celular, sem conhecer orçamento público.
Caminho principal: estado, município, gastos, detalhe, fonte oficial.

## Texto

- Frase curta e palavra comum. O termo oficial vem depois, entre parênteses:
  "Entregue (liquidado)".
- Valores por extenso na manchete ("R$ 124,5 milhões") e exatos no detalhe.
- Neutralidade: descreva o que a fonte diz. Não use "suspeito", "desvio",
  "irregular" nem ranking de pessoas.
- Contrato não é gasto. Compra documentada não é frota. Eleito não é
  necessariamente quem está no cargo hoje. Diga isso na tela.
- Sem dado: explique o motivo pelo `status` do tema. Nunca mostre R$ 0.

## Tela

- Comece por 360 px. Sem rolagem lateral. Alvo de toque de 48 px.
- Use elementos nativos (`select`, `details`, `button`, `a`).
- Comparação de valores: barras de uma cor só, com o número escrito ao lado.
- Ano em andamento aparece em tom claro e com o mês ("2026, até outubro").
- Teste em tema claro e escuro, só com teclado e com o axe.
- Página técnica fica em `/mais-dados`, não no caminho do cidadão.
- Reaproveite `citizen/parts.tsx` e as classes `citizen-*` de `index.css`.
