---
name: entrega-e-testes
description: Fluxo de trabalho do GovIntelligence - especificação, comandos de verificação e critérios para dar uma tarefa como pronta. Leia antes de começar uma mudança relevante e antes de fazer commit.
---

# Entrega e testes

## Fluxo

1. Mudança relevante começa em `docs/specs/NNN-nome/spec.md`: Requirements,
   Design, Tasks, Implementation e Verification.
2. Decisão com alternativa descartada vai para `docs/decisoes/README.md`.
3. Marque a tarefa como feita só com evidência em `docs/TESTES.md`.

## Verificação

```bash
cd backend  && npm run lint && npm run typecheck && npm test
cd frontend && npm run lint && npm run build
```

- O Jest só transpila. Quem confere tipos é o `npm run typecheck`.
- Coletor novo também precisa de uma execução contra a fonte real, duas vezes,
  com a mesma contagem de registros.
- Os testes automáticos não acessam a rede: injete o `fetcher`.
- O build do frontend reescreve `frontend/tsconfig.tsbuildinfo`. Desfaça antes
  do commit.

## Cuidados

- Não troque integração real por mock e não esconda falha de fonte.
- Não versione `.env`. Não registre segredo, CPF ou IP em log.
- Rota nova: confira o acesso em `modules/auth/rbac.ts` e valide com zod.
