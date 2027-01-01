import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import middleware from '@/middleware';

const go = (path: string) => {
  const res = middleware(new NextRequest(`https://pennyvest.space${path}`));
  const to = res.headers.get('location');
  return { to: to && to.replace('https://pennyvest.space', ''), cookie: res.headers.get('set-cookie') ?? '' };
};

describe('a link from another Dawn app keeps the language (?lang=)', () => {
  it.each([
    ['/?lang=zh', '/zh?lang=zh'],
    ['/en/profiles?lang=zh&a=1', '/zh/profiles?lang=zh&a=1'],
    ['/zh?lang=en', '/en?lang=en'],
    ['/zh/profiles?lang=en', '/en/profiles?lang=en'],
  ])('%s goes to %s and is remembered', (from, to) => {
    const r = go(from);
    expect(r.to).toBe(to);
    expect(r.cookie).toContain(`NEXT_LOCALE=${to.startsWith('/zh') ? 'zh-HK' : 'en'}`);
  });

  it.each(['/zh?lang=zh', '/zh/profiles?lang=zh', '/en?lang=en'])('%s is already right: no redirect', (path) => {
    expect(go(path).to).toBeNull();
  });

  it('the request next-intl rewrote to /zh-HK is answered as without ?lang= (it looped once)', () => {
    const plain = go('/zh-HK/profiles').to;
    expect(go('/zh-HK/profiles?lang=zh').to).toBe(plain && `${plain}?lang=zh`);
  });

  it('a language the app does not have changes nothing', () => {
    expect(go('/?lang=fr').to).toBe('/en?lang=fr');
  });
});
