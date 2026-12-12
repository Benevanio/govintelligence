import { createHash } from 'node:crypto';

/** Comparação de versões de documento: hash + diff textual por linhas. */

export function textHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface LineDiff {
  added: string[];
  removed: string[];
  unchangedCount: number;
  similarity: number; // 0-1 (linhas comuns / maior total)
}

/**
 * Diff por LCS de linhas. Limite de segurança: acima de 4000 linhas por
 * lado, cai para comparação por conjunto (evita O(n²) explosivo).
 */
export function diffLines(before: string, after: string): LineDiff {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length > 4000 || b.length > 4000) {
    const setA = new Map<string, number>();
    for (const line of a) setA.set(line, (setA.get(line) ?? 0) + 1);
    const added: string[] = [];
    let unchanged = 0;
    for (const line of b) {
      const count = setA.get(line) ?? 0;
      if (count > 0) {
        setA.set(line, count - 1);
        unchanged++;
      } else added.push(line);
    }
    const removed: string[] = [];
    for (const [line, count] of setA) for (let i = 0; i < count; i++) removed.push(line);
    return {
      added,
      removed,
      unchangedCount: unchanged,
      similarity: Math.max(a.length, b.length) === 0 ? 1 : unchanged / Math.max(a.length, b.length),
    };
  }

  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const added: string[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  let unchanged = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      unchanged++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      removed.push(a[i++]);
    } else {
      added.push(b[j++]);
    }
  }
  while (i < a.length) removed.push(a[i++]);
  while (j < b.length) added.push(b[j++]);
  const max = Math.max(a.length, b.length);
  return { added, removed, unchangedCount: unchanged, similarity: max === 0 ? 1 : unchanged / max };
}
