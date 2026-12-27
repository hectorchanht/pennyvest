import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FundHeader from '@/components/strategy/FundHeader';

// conv-684: no card widens the 320px view, also with the biggest price. A 1fr grid cell never gets
// narrower than its longest unbroken word, so the cell must be allowed to shrink and the value to break.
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

  it('lets every stat cell shrink below its content', () => {
    const cells = [...html.matchAll(/<div class="([^"]*)"><span class="[^"]*uppercase/g)];
    expect(cells).toHaveLength(2);
    for (const [, cls = ''] of cells) expect(cls.split(' ')).toContain('min-w-0');
  });

  it('lets a long value break inside its cell', () => {
    const cls = html.match(/<span class="([^"]*)">HK\$1,234,567,890\.00<\/span>/)?.[1];
    expect(cls?.split(/\s+/)).toContain('wrap-anywhere');
  });
});
