# Prints das telas

Os prints reais das telas (dashboard, municípios, catálogo, busca,
apoie/sobre) vão nesta pasta como `dashboard.png`, `municipios.png`,
`catalogo.png`, `busca.png`, `apoie.png` e `sobre.png`, referenciados no
README raiz.

**Status (2026-12-12): ainda não capturados.** No ambiente onde a Fase 6
foi implementada, o Chromium headless disponível não inicia
(`Hatch WebGL domain policy is required for browser startup`) e não há
Docker para subir a stack — então nenhum print foi gerado, em vez de
publicar mockup fingindo dado real.

## Como capturar (na máquina do Benevanio)

1. Suba a stack com dados reais coletados: `npm start` (ou produção,
   ver `docs/OPERACAO.md`) e rode a primeira coleta.
2. Com o frontend em http://localhost:3000, capture cada rota
   (`/`, `/municipalities`, `/catalog`, `/search`, `/apoie`, `/sobre`)
   em 1440×1000, por exemplo:

   ```bash
   google-chrome --headless --no-sandbox --window-size=1440,1000 \
     --virtual-time-budget=8000 \
     --screenshot=docs/screenshots/dashboard.png http://localhost:3000/
   ```

3. Confira se nenhum print mostra dado pessoal, token ou tela de login
   preenchida antes de commitar.
