import { inflateRawSync } from 'node:zlib';

/**
 * Lê um único arquivo de um ZIP remoto por faixas de bytes (HTTP Range).
 * Os ZIPs nacionais do TSE têm dezenas de MB; o arquivo de uma UF tem poucos.
 */

export type RangeReader = {
  size(): Promise<number>;
  read(start: number, end: number): Promise<Buffer>;
};

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const TAIL_BYTES = 65_557; // registro final + comentário máximo

export function httpRangeReader(url: string, timeoutMs = 60_000): RangeReader {
  return {
    async size() {
      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
      const length = Number(res.headers.get('content-length'));
      if (!Number.isInteger(length) || length <= 0) throw new Error(`Tamanho não informado por ${url}`);
      return length;
    },
    async read(start, end) {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status !== 206) throw new Error(`Leitura parcial não suportada (HTTP ${res.status}) em ${url}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

export async function readZipEntry(
  reader: RangeReader,
  match: (name: string) => boolean,
  maxBytes = 200 * 1024 * 1024
): Promise<Buffer | null> {
  const size = await reader.size();
  const tail = await reader.read(Math.max(0, size - TAIL_BYTES), size - 1);
  let end = tail.length - 22;
  while (end >= 0 && tail.readUInt32LE(end) !== EOCD) end--;
  if (end < 0) throw new Error('Arquivo ZIP inválido: diretório central não encontrado');

  const directorySize = tail.readUInt32LE(end + 12);
  const directoryOffset = tail.readUInt32LE(end + 16);
  const directory = await reader.read(directoryOffset, directoryOffset + directorySize - 1);

  for (let p = 0; p + 46 <= directory.length && directory.readUInt32LE(p) === CENTRAL; ) {
    const nameLength = directory.readUInt16LE(p + 28);
    const name = directory.toString('latin1', p + 46, p + 46 + nameLength);
    if (match(name)) {
      const method = directory.readUInt16LE(p + 10);
      const compressed = directory.readUInt32LE(p + 20);
      const uncompressed = directory.readUInt32LE(p + 24);
      const offset = directory.readUInt32LE(p + 42);
      if (uncompressed > maxBytes) throw new Error(`Arquivo ${name} excede o limite de ${maxBytes} bytes`);
      const header = await reader.read(offset, offset + 29);
      const start = offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const data = await reader.read(start, start + compressed - 1);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: maxBytes });
      throw new Error(`Compressão ZIP não suportada: ${method}`);
    }
    p += 46 + nameLength + directory.readUInt16LE(p + 30) + directory.readUInt16LE(p + 32);
  }
  return null;
}
