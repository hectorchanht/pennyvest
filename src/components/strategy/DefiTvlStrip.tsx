'use client';

import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

interface ChainTvl {
  id: string;
  chain: string;
  tvl: number;
}
interface PickResult {
  status: 'fresh' | 'stale' | 'fallback';
  items: ChainTvl[];
}

interface DefiTvlStripProps {
  ids: string[];
  locale: string;
  labels: { title: string; subtitle: string; source: string };
}

const usd = (n: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n);

/**
 * DefiLlama TVL for the chains behind a fund's crypto holdings. Loads after
 * the page (never slows it), shows a row skeleton while loading, and renders
 * nothing when the source has no data (fallback) or the call fails.
 */
export default function DefiTvlStrip({ ids, locale, labels }: DefiTvlStripProps) {
  const [items, setItems] = useState<ChainTvl[] | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/top-picks/defi-tvl?ids=${encodeURIComponent(ids.join(','))}`)
      .then((r) => (r.ok ? (r.json() as Promise<PickResult>) : Promise.reject(new Error(String(r.status)))))
      .then((p) => {
        if (!live) return;
        if (p.status === 'fallback' || !p.items.length) setHidden(true);
        else setItems(p.items);
      })
      .catch(() => live && setHidden(true));
    return () => {
      live = false;
    };
  }, [ids]);

  if (hidden) return null;

  const max = items ? Math.max(...items.map((i) => i.tvl)) : 1;

  return (
    <section className="mb-8" aria-busy={items === null} data-source="defillama">
      <h3 className="text-sm font-medium text-text-primary">{labels.title}</h3>
      <p className="text-xs text-text-muted mt-0.5 mb-3">{labels.subtitle}</p>
      <ul className="space-y-2">
        {items === null
          ? ids.slice(0, 4).map((id) => (
              <li key={id} className="flex items-center gap-3">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-2 flex-1 rounded-full" />
                <Skeleton className="h-4 w-14" />
              </li>
            ))
          : items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 text-sm">
                <span className="w-20 shrink-0 text-text-secondary">{c.chain}</span>
                <span className="h-2 flex-1 rounded-full bg-white/5 overflow-hidden" aria-hidden>
                  <span className="block h-full rounded-full bg-brand-teal/80" style={{ width: `${Math.max(2, (c.tvl / max) * 100)}%` }} />
                </span>
                <span className="w-16 shrink-0 text-right tabular-nums text-text-primary">{usd(c.tvl, locale)}</span>
              </li>
            ))}
      </ul>
      {items && (
        <p className="text-xs text-text-muted mt-2">
          <a href="https://defillama.com/chains" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-text-secondary">
            {labels.source}
          </a>
        </p>
      )}
    </section>
  );
}
