# Inventário

## Funcional

### Para o cidadão (sem login)

| Tela | Endereço | Responde |
| --- | --- | --- |
| Início | `/` | Escolha do estado e do município |
| Resumo | `/municipio/:ibge` | Total gasto e principais áreas |
| Gastos | `/municipio/:ibge/gastos` | Por área, por tipo e por ano |
| Contratos | `/municipio/:ibge/contratos` | Contratos, licitações, filtro por ano e órgão |
| Fornecedores | `/municipio/:ibge/fornecedores` | Quem foi contratado e por quanto |
| Políticos | `/municipio/:ibge/politicos` | Eleitos e gasto da instituição no mandato |
| Veículos e máquinas | `/municipio/:ibge/veiculos-e-maquinas` | Valor dos bens, compras, aluguel e manutenção |
| Fontes | `/municipio/:ibge/fontes` | Origem, data e situação de cada informação |

### Ferramentas técnicas (sem login)

`/mais-dados` (painel nacional), `/territorial`, `/municipalities`,
`/procurements`, `/contracts`, `/suppliers`, `/payments`, `/fiscal`,
`/analytics`, `/comparison`, `/findings`, `/reports`, `/search`, `/catalog`,
`/osint`, `/correlation`, `/analysis`.

### Operação (com login)

`/collections` e `/imports` (analista ou admin); `/schedules`,
`/admin/settings` e `/logs` (admin).

## Técnico

| Parte | Tecnologia |
| --- | --- |
| API | Node 24, Fastify 5, TypeScript, Prisma 5, Zod 4 |
| Banco | PostgreSQL 16, com busca textual nativa |
| Cache, limite de acesso e fila de estado | Redis 7 |
| Telas | React 19, Vite 8, Tailwind 3, React Query, Recharts |
| Execução | Docker Compose, nginx sem privilégio |
| Testes | Jest; ESLint no backend e oxlint no frontend |

Módulos em `backend/src/modules`:

| Módulo | Papel |
| --- | --- |
| `citizen` | API pública da página do município |
| `mapping` | Busca completa de um município, em etapas, com fila e retomada |
| `collections` | Execução da coleta de licitações e contratos |
| `integrations` | SICONFI e IBGE |
| `officials` | Eleitos (TSE) |
| `assets` | Veículos, máquinas e equipamentos |
| `scraping`, `imports` | Portal do município e planilhas |
| `territorial`, `municipalities` | Base IBGE, instituições, descoberta de sites, cobertura |
| `procurements`, `contracts`, `suppliers`, `payments` | Consulta dos registros |
| `catalog`, `health`, `diagnostics` | Fontes monitoradas e saúde do sistema |
| `intelligence`, `analysis`, `analytics`, `findings`, `dashboard` | Busca, correlação e indicadores |
| `schedules`, `change-events` | Agendamentos e histórico de mudanças |
| `auth`, `settings`, `logs`, `exports` | Acesso, configuração, auditoria e exportação |
