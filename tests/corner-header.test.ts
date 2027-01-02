// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// conv-763: the header leaves with the scroll and comes back on any scroll up; a badge never squeezes
// its title. The rendered pixels are judged live by agent-board tools/design-lint/corner-header.js (T45, T46).
const session = vi.hoisted(() => ({ value: { isPending: true, data: null } as Record<string, unknown> }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, ...rest }: { children: React.ReactNode }) => createElement('a', rest, children),
}));
vi.mock('@/lib/auth/client', () => ({ authClient: { useSession: () => session.value } }));
vi.mock('@astryxdesign/core', () => ({ IconButton: () => null }));
vi.mock('@/components/astryx/AstryxScope', () => ({ default: () => null }));
vi.mock('@/components/layout/LanguageSwitcher', () => ({ default: () => null }));
vi.mock('@/components/layout/ThemeToggle', () => ({ default: () => null }));

import Header from '@/components/layout/Header';
import OpportunityCard from '@/components/strategy/OpportunityCard';

describe('Header on scroll', () => {
  let root: Root;
  let box: HTMLElement;
  const bar = () => box.querySelector('header')!;
  const classes = () => bar().className.split(' ');

  function scrollTo(y: number) {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
    act(() => void window.dispatchEvent(new Event('scroll')));
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => (run(0), 0));
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(65);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    session.value = { isPending: true, data: null };
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
    act(() => root.render(createElement(Header)));
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sits in the page flow: nothing pins it by default', () => {
    expect(classes()).not.toContain('fixed');
    expect(classes()).not.toContain('sticky');
    expect(classes()).toContain('[&.srn-floating]:fixed');
  });

  it('is gone on the way down and back on a small scroll up', () => {
    scrollTo(600);
    expect(classes()).not.toContain('srn-floating');
    scrollTo(570);
    expect(classes()).toContain('srn-floating');
    scrollTo(700);
    expect(classes()).not.toContain('srn-floating');
  });

  it('stays back when the session arrives while it is shown', () => {
    scrollTo(600);
    scrollTo(570);
    session.value = { isPending: false, data: null };
    act(() => root.render(createElement(Header)));
    expect(bar().querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
    expect(classes()).toContain('srn-floating');
  });

  it('leaves no empty room for a pinned header in the page', () => {
    const src = (file: string) => readFileSync(`src/${file}`, 'utf8');
    expect(src('app/[locale]/layout.tsx')).not.toMatch(/<main[^>]*\bpt-16\b/);
    expect(src('app/[locale]/page.tsx')).not.toContain('-mt-16');
    expect(src('components/layout/SponsoredStrip.tsx')).not.toContain('pt-16');
  });
});

describe('OpportunityCard badge', () => {
  it('moves under the title when it would take more than its share of the row', () => {
    const labels = {
      confidence: 'Confidence', horizon: 'h', logic: 'l', catalysts: 'c', risks: 'r',
      actionHold: 'hold', actionAdd: 'add', actionReduce: 'reduce',
    };
    const data = { title: 'Add to MSTR', description: 'd', confidence: 8, horizon: 'h', logic: 'l', catalysts: [], risks: [], actions: [] };
    const html = renderToStaticMarkup(createElement(OpportunityCard, { data, labels }));
    const [, row = '', title = ''] = html.match(/<div class="([^"]*)"><h3 class="([^"]*)">Add to MSTR/) ?? [];
    expect(row.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
    expect(title.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'grow', 'basis-3/5']));
    expect(html).toMatch(/<span[^>]*class="[^"]*\bshrink-0\b[^"]*"[^>]*>Confidence 8\/10/);
  });
});
