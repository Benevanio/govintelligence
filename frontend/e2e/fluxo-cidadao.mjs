/**
 * Fluxo do cidadão em navegador real, contra a aplicação rodando com dados reais.
 * Uso: npm run test:e2e -- [mobile|desktop] [light|dark] [município] [código IBGE] [UF]
 * Variáveis: E2E_BASE_URL (padrão http://localhost:3000) e E2E_SHOTS (pasta para prints).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const [device = 'mobile', colorScheme = 'light', city = 'Porto da Folha', ibge = '2805604', uf = 'SE'] = process.argv.slice(2);
const base = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const shots = process.env.E2E_SHOTS;
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const OFFICIAL = /^https:\/\/([a-z0-9-]+\.)*(gov\.br|leg\.br|jus\.br)\//;

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'chrome', headless: true });
const context = await browser.newContext({
  viewport: device === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 900 },
  colorScheme,
  locale: 'pt-BR',
});
const page = await context.newPage();
page.setDefaultTimeout(15_000);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(err.message));

async function checkScreen(name) {
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 0, `${name}: rolagem lateral de ${overflow}px`);
  await page.evaluate(axeSource);
  const { violations } = await page.evaluate(() =>
    globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), [], `${name}: acessibilidade`);
  if (shots) await page.screenshot({ path: `${shots}/${device}-${colorScheme}-${plain(name).replace(/\s/g, '-')}.png`, fullPage: true });
  console.log(`ok  ${name}`);
}

async function openFirstRecord(tab) {
  const record = page.locator('main ul.border-y > li > details').first();
  if ((await record.count()) === 0) return console.log(`--  ${tab}: sem registro para abrir`);
  await record.locator('summary').click();
  const links = await record.getByRole('link').evaluateAll((all) => all.map((a) => a.href));
  assert.ok(links.some((href) => OFFICIAL.test(href)), `${tab}: detalhe sem fonte oficial (${links})`);
  console.log(`ok  ${tab}: detalhe com fonte oficial`);
}

try {
  await page.goto(base);
  await checkScreen('Início');

  await page.getByLabel('Estado').selectOption(uf);
  await page.getByLabel('Município', { exact: true }).fill(plain(city).toLowerCase());
  await page.getByRole('link', { name: city, exact: true }).click();
  await page.waitForURL(`**/municipio/${ibge}`);
  await page.getByText('Total gasto em').waitFor({ timeout: 75_000 }); // primeira visita busca na hora
  await checkScreen('Resumo');

  await page.getByRole('link', { name: 'Ver todos os gastos' }).click();
  const year = page.getByRole('combobox', { name: /^Ano/ });
  await year.waitFor();
  // O ano corrente não abre subáreas: a fonte só detalha anos fechados.
  const closedYear = (await year.locator('option').allInnerTexts()).find((label) => /^\d{4}$/.test(label.trim()));
  await year.selectOption({ label: closedYear });
  await page.getByText(`Total gasto em ${closedYear}`).waitFor();
  const area = page.getByRole('region', { name: 'Por área' }).locator('details').first();
  await area.locator('summary').click();
  assert.match(await area.innerText(), /R\$\s?[\d.]+,\d{2}/, 'Gastos: detalhe sem valor exato');
  const source = await page.getByRole('link', { name: /Ver os dados originais/ }).first().getAttribute('href');
  assert.match(source, OFFICIAL, 'Gastos: fonte não oficial');
  await checkScreen('Gastos');

  for (const tab of ['Contratos', 'Fornecedores', 'Políticos', 'Veículos e máquinas', 'Fontes']) {
    await page.getByRole('navigation', { name: 'Assuntos do município' }).getByRole('link', { name: tab, exact: true }).click();
    await page.locator('nav a[aria-current=page]', { hasText: tab }).waitFor();
    await page.locator('main [role=status].space-y-3').waitFor({ state: 'detached' });
    await page.waitForTimeout(700);
    if (tab === 'Contratos' || tab === 'Veículos e máquinas') await openFirstRecord(tab);
    for (const name of ['Como pedir à prefeitura', /Consta em cadastro federal/]) {
      const extra = page.locator('main summary', { hasText: name }).first();
      if (await extra.count()) await extra.click();
    }
    await checkScreen(tab);
  }
  assert.deepEqual(pageErrors, [], 'erros de JavaScript na página');
  console.log(`Fluxo completo: ${city}, ${device}, ${colorScheme}`);
} finally {
  await browser.close();
}
