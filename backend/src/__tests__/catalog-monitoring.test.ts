import { assertPublicHttpUrl, isPublicIp, SsrfBlockedError } from '../lib/security/ssrf-guard';
import { CircuitBreaker, schemaHashOf } from '../modules/catalog/api-health.utils';

describe('ssrf-guard', () => {
  const publicResolver = async () => ['8.8.8.8'];
  const privateResolver = async () => ['192.168.0.10'];

  it('aceita URL pública https', async () => {
    await expect(
      assertPublicHttpUrl('https://pncp.gov.br/api/consulta/v1', publicResolver)
    ).resolves.toBeInstanceOf(URL);
  });

  it('bloqueia localhost, metadata e IPs privados literais', async () => {
    await expect(assertPublicHttpUrl('http://localhost:3001/health')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertPublicHttpUrl('http://10.0.0.5/admin')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertPublicHttpUrl('http://[::1]/')).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('bloqueia host que resolve para IP privado (DNS rebinding básico)', async () => {
    await expect(
      assertPublicHttpUrl('https://portal.exemplo.gov.br/', privateResolver)
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('bloqueia protocolo não-http e credenciais embutidas', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(
      assertPublicHttpUrl('https://user:pass@pncp.gov.br/', publicResolver)
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('isPublicIp classifica faixas corretamente', () => {
    expect(isPublicIp('8.8.8.8')).toBe(true);
    expect(isPublicIp('172.16.0.1')).toBe(false);
    expect(isPublicIp('172.32.0.1')).toBe(true);
    expect(isPublicIp('fe80::1')).toBe(false);
    expect(isPublicIp('::ffff:192.168.0.1')).toBe(false);
  });
});

describe('schemaHashOf', () => {
  it('ignora valores e detecta campo novo/removido', () => {
    const a = schemaHashOf(JSON.stringify({ items: [{ cod_ibge: 1, ente: 'X' }], hasMore: true }));
    const b = schemaHashOf(JSON.stringify({ items: [{ cod_ibge: 2, ente: 'Y' }], hasMore: false }));
    const c = schemaHashOf(JSON.stringify({ items: [{ cod_ibge: 1, ente: 'X', populacao: 10 }], hasMore: true }));

    expect(a).toBeDefined();
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it('retorna undefined para corpo não-JSON', () => {
    expect(schemaHashOf('<html>erro</html>')).toBeUndefined();
  });
});

describe('CircuitBreaker', () => {
  it('abre após o limiar, bloqueia e permite half-open após a janela', () => {
    let now = 1_000_000;
    const breaker = new CircuitBreaker(3, 60_000, () => now);

    expect(breaker.canRequest('api')).toBe(true);
    breaker.recordFailure('api');
    breaker.recordFailure('api');
    expect(breaker.canRequest('api')).toBe(true);
    breaker.recordFailure('api');
    expect(breaker.canRequest('api')).toBe(false);
    expect(breaker.isOpen('api')).toBe(true);

    now += 60_001;
    expect(breaker.canRequest('api')).toBe(true);

    breaker.recordSuccess('api');
    expect(breaker.canRequest('api')).toBe(true);
  });
});
