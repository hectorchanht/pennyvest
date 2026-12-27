import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FundHeader from '@/components/strategy/FundHeader';

// conv-684: no card widens the 320px view, also with the biggest price. Two equal columns are too narrow
// for today's $1,308,845 there, so on a phone the cells take the width of their content and a cell that
// does not fit moves to its own row. Only a value wider than the whole card breaks.
// The rendered width itself is judged live by agent-board tools/design-lint/overflow.js (T40).
describe('FundHeader stat cells at the narrowest phone width', () => {
  const BIG = 'HK$1,234,567,890.00';
  const html = renderToStaticMarkup(
    createElement(FundHeader, {
      fundName: 'Future Tech',
      date: '2026-12-27',
      stats: [
        { label: 'Daily gain', value: '+1.00%', isPositive: true },
        { label: 'Portfolio value', value: BIG },
      ],
      labels: { trackingLive: 'Tracking live', modelPortfolio: 'Model portfolio' },
    }),
  );

  it('sizes the cells by content on a phone and wraps them as a whole', () => {
    const row = html.match(/<div class="([^"]*)"><div class="[^"]*"><span class="[^"]*uppercase/)?.[1];
    expect(row?.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'sm:grid']));
    expect(row?.split(' ')).not.toContain('grid-cols-2');
  });

  it('never lets a stat cell get wider than the card', () => {
    const cells = [...html.matchAll(/<div class="([^"]*)"><span class="[^"]*uppercase/g)];
    expect(cells).toHaveLength(2);
    for (const [, cls = ''] of cells) expect(cls.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full']));
  });

  it('lets a long value break inside its cell', () => {
    const cls = html.match(/<span class="([^"]*)">HK\$1,234,567,890\.00<\/span>/)?.[1];
    expect(cls?.split(/\s+/)).toContain('wrap-anywhere');
  });
});
