import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';

// NOTE (Cloudflare migration): Next 16 renamed middleware.ts -> proxy.ts and
// made Proxy Node.js-only, which @opennextjs/cloudflare cannot run. The
// deprecated middleware.ts convention still compiles to Edge middleware,
// which is what Workers need. next-intl's middleware is edge-compatible.
const intl = createMiddleware(routing);

// The language is in the path here (/en, /zh), so a link from another Dawn app (?lang=zh, Dawn-Lang-Flow)
// is turned into that path. The cookie is the one next-intl reads, so the choice survives a later visit to "/".
export default function middleware(req: NextRequest) {
  const lang = req.nextUrl.searchParams.get('lang')?.toLowerCase();
  const locale = lang === 'en' ? 'en' : lang && /^zh(-|$)/.test(lang) ? 'zh-HK' : null;
  if (!locale) return intl(req);
  const url = req.nextUrl.clone();
  // next-intl rewrites /zh to /zh-HK and that request comes through here again: both spellings are already right.
  const [, prefix] = /^\/(en|zh-HK|zh)(?=\/|$)/.exec(url.pathname) ?? [];
  if (prefix && (prefix === 'en' ? 'en' : 'zh-HK') === locale) return intl(req);
  const rest = url.pathname.slice(prefix ? prefix.length + 1 : 0);
  const path = `/${locale === 'en' ? 'en' : 'zh'}${rest === '/' ? '' : rest}`;
  url.pathname = path;
  const res = NextResponse.redirect(url, 307);
  res.cookies.set('NEXT_LOCALE', locale, { path: '/', sameSite: 'lax' });
  return res;
}

export const config = {
  matcher: '/((?!api|trpc|_next|_vercel|.*\\..*).*)',
};
