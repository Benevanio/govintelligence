/** CSV dos dados abertos federais: separado por `;`, com aspas. Lido linha a linha. */
function splitLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (char === ';' && !quoted) {
      cells.push(cell);
      cell = '';
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

export function* readCsvRows(csv: string): Generator<(column: string) => string | undefined> {
  let start = 0;
  let header: Map<string, number> | null = null;
  while (start < csv.length) {
    let end = csv.indexOf('\n', start);
    if (end < 0) end = csv.length;
    const line = csv.slice(start, end).replace(/\r$/, '');
    start = end + 1;
    if (!line) continue;
    const cells = splitLine(line);
    if (!header) {
      header = new Map(cells.map((name, index) => [name.replace(/^\uFEFF/, ''), index]));
      continue;
    }
    const columns = header;
    yield (column) => {
      const value = cells[columns.get(column) ?? -1]?.trim();
      return !value || /^#(NULO|NE)#?$/.test(value) ? undefined : value;
    };
  }
}
