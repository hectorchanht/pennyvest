// /api/verify-tip — the paid unlock. Contract: fail closed on everything
// except a live, un-refunded Gumroad purchase.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/verify-tip/route';

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const post = async (body: string) => {
  const res = await POST(new Request('https://pennyvest.test/api/verify-tip', { method: 'POST', body }));
  return res.json();
};
const verify = (licenseKey: unknown) => post(JSON.stringify({ licenseKey }));

describe('/api/verify-tip', () => {
  it('a live purchase unlocks; the trimmed key goes to our own product only', async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true, purchase: { refunded: false, chargebacked: false } }));
    expect(await verify('  KEY-1  ')).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.gumroad.com/v2/licenses/verify');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      product_permalink: 'pennyvest-tip',
      license_key: 'KEY-1',
    });
  });

  it.each([
    ['refunded', { success: true, purchase: { refunded: true } }],
    ['chargebacked', { success: true, purchase: { chargebacked: true } }],
    ['unsuccessful', { success: false }],
    ['truthy but not true', { success: 'true' }],
    ['null reply', null],
  ])('%s → refused', async (_name, reply) => {
    fetchMock.mockResolvedValue(Response.json(reply));
    expect(await verify('KEY-1')).toEqual({ ok: false });
  });

  it('Gumroad 404, non-JSON reply and network error all fail closed', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ success: true }, { status: 404 }));
    expect(await verify('KEY-1')).toEqual({ ok: false });
    fetchMock.mockResolvedValueOnce(new Response('<html>'));
    expect(await verify('KEY-1')).toEqual({ ok: false });
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await verify('KEY-1')).toEqual({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('bad input is refused without calling Gumroad', async () => {
    for (const key of ['', '   ', 'x'.repeat(201), 42, null, undefined, ['KEY-1']]) {
      expect(await verify(key)).toEqual({ ok: false });
    }
    expect(await post('not json')).toEqual({ ok: false });
    expect(await post('null')).toEqual({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the public admin hash is not itself an admin key', async () => {
    fetchMock.mockResolvedValue(Response.json({ success: false }, { status: 404 }));
    expect(await verify('67d2d8519b0160af28a8d8f6c3cc97d810fda37161d2b10b1359d480c4ecad77')).toEqual({ ok: false });
  });
});
