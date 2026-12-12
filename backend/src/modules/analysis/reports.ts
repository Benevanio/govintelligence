/**
 * Relatórios periódico (diário/semanal) gerados de dados reais coletados.
 * Seção sem dado declara a ausência explicitamente — relatório nunca
 * inventa número, contrato ou alerta.
 */

export interface ReportData {
  kind: 'daily' | 'weekly';
  periodStart: string;
  periodEnd: string;
  municipality: { id: string; city: string; state: string } | null;
  newContracts: { id: string; contractNumber: string | null; object: string | null; currentValue: number | null; sourceUrl: string | null }[];
  newProcurements: { id: string; processNumber: string | null; object: string | null; status: string | null; sourceUrl: string | null }[];
  changeEvents: { entityType: string; field: string; oldValue: unknown; newValue: unknown; detectedAt: string }[];
  openAlerts: { severity: string; type: string; title: string; createdAt: string }[];
  apisDown: { name: string; status: string; lastCheckedAt: string | null }[];
  discoveredDocuments: { title: string | null; url: string; discoveredAt: string }[];
  findings: { severity: string; rule: string | null; title: string }[];
}

export function reportPeriod(kind: 'daily' | 'weekly', end: Date = new Date()) {
  const periodEnd = end;
  const periodStart = new Date(end.getTime() - (kind === 'daily' ? 1 : 7) * 24 * 3_600_000);
  return { periodStart, periodEnd };
}

function section(title: string, lines: string[]): string {
  return [`## ${title}`, ...(lines.length ? lines : ['Sem registros no período.']), ''].join('\n');
}

export function buildReportMarkdown(data: ReportData): string {
  const scope = data.municipality
    ? `${data.municipality.city}/${data.municipality.state}`
    : 'todos os municípios monitorados';
  const title = `Relatório ${data.kind === 'daily' ? 'diário' : 'semanal'} — ${scope}`;
  const money = (v: number | null) =>
    v === null ? 'valor não publicado' : `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;

  return [
    `# ${title}`,
    '',
    `Período: ${data.periodStart} a ${data.periodEnd}. Gerado apenas de dados coletados e registrados na plataforma.`,
    '',
    section(
      `Novos contratos (${data.newContracts.length})`,
      data.newContracts.map(
        (c) => `- ${c.contractNumber ?? c.id}: ${c.object ?? 'objeto não publicado'} — ${money(c.currentValue)}${c.sourceUrl ? ` (${c.sourceUrl})` : ''}`
      )
    ),
    section(
      `Novas licitações (${data.newProcurements.length})`,
      data.newProcurements.map(
        (p) => `- ${p.processNumber ?? p.id}: ${p.object ?? 'objeto não publicado'} — status ${p.status ?? 'não publicado'}${p.sourceUrl ? ` (${p.sourceUrl})` : ''}`
      )
    ),
    section(
      `Mudanças detectadas em re-coleta (${data.changeEvents.length})`,
      data.changeEvents.map(
        (e) => `- ${e.entityType}.${e.field}: ${JSON.stringify(e.oldValue)} → ${JSON.stringify(e.newValue)} em ${e.detectedAt}`
      )
    ),
    section(
      `Achados de análise (${data.findings.length})`,
      data.findings.map((f) => `- [${f.severity}] ${f.rule ? `${f.rule} — ` : ''}${f.title}`)
    ),
    section(
      `Alertas abertos (${data.openAlerts.length})`,
      data.openAlerts.map((a) => `- [${a.severity}] ${a.title} (${a.type}, ${a.createdAt})`)
    ),
    section(
      `APIs indisponíveis ou degradadas (${data.apisDown.length})`,
      data.apisDown.map((a) => `- ${a.name}: ${a.status} (última verificação: ${a.lastCheckedAt ?? 'nunca'})`)
    ),
    section(
      `Documentos descobertos (${data.discoveredDocuments.length})`,
      data.discoveredDocuments.map((d) => `- ${d.title ?? d.url} — ${d.url} (${d.discoveredAt})`)
    ),
    'Anomalias e mudanças acima são evidências para análise humana, não classificação de irregularidade.',
    '',
  ].join('\n');
}
