// In-memory stand-in for the app's Neon `sql` tag (src/lib/db.ts), for the
// data-layer and route tests. Implements only the statements issued by
// data/cache.ts, data/news.ts, data/snapshots.ts and api/questionnaire, with
// their real key and ON CONFLICT semantics. An unknown statement throws, so a
// changed query fails loudly instead of silently returning no rows.
//
// `sql.query` (the parameterised form) is delegated, by default to "no rows".

type Row = Record<string, unknown>;

export interface FakeAppDb {
  sql: ((strings: TemplateStringsArray, ...params: unknown[]) => Promise<Row[]>) & {
    query: (text: string, params: unknown[]) => Promise<Row[]>;
  };
  cache: Map<string, Row>; // data_cache by key
  news: Map<string, Row>; // news_cache by article id (its PRIMARY KEY)
  snapshots: Map<string, Row>; // portfolio_snapshots by slug|date (its UNIQUE)
  questionnaire: Map<string, Row>; // questionnaire_results by row id
  /** When set, every statement rejects with it (database outage). */
  down: Error | null;
}

export function createFakeAppDb(
  query: FakeAppDb['sql']['query'] = async () => [],
): FakeAppDb {
  const cache = new Map<string, Row>();
  const news = new Map<string, Row>();
  const snapshots = new Map<string, Row>();
  const questionnaire = new Map<string, Row>();
  let nextId = 1;

  const run = async (text: string, p: unknown[]): Promise<Row[]> => {
    if (db.down) throw db.down;
    if (text.startsWith('CREATE ')) return [];

    // -- data_cache --------------------------------------------------------
    if (text.startsWith('SELECT data, cached_at FROM data_cache')) {
      const r = cache.get(String(p[0]));
      return r && Number(r.expires_at) > Number(p[1]) ? [r] : [];
    }
    if (text.startsWith('SELECT key, data FROM data_cache WHERE key = ANY($1)')) {
      return (p[0] as string[])
        .filter((key) => Number(cache.get(key)?.expires_at) > Number(p[1]))
        .map((key) => ({ key, data: cache.get(key)!.data }));
    }
    if (text.startsWith('INSERT INTO data_cache') && text.endsWith('RETURNING data')) {
      const data = Number(cache.get(String(p[0]))?.data ?? 0) + Number(p[1]); // the counter upsert in ai/workers-ai.ts
      if (cache.has(String(p[0])) && data > Number(p[6])) return []; // its WHERE: over the limit, no row
      cache.set(String(p[0]), { data, cached_at: p[2], expires_at: p[3] });
      return [{ data }];
    }
    if (text.startsWith('UPDATE data_cache SET data = to_jsonb(')) {
      const r = cache.get(String(p[1])); // the refund in ai/workers-ai.ts
      if (r) r.data = Number(r.data) - Number(p[0]);
      return [];
    }
    if (text.startsWith('INSERT INTO data_cache')) {
      cache.set(String(p[0]), {
        data: JSON.parse(String(p[1])),
        cached_at: p[2],
        expires_at: p[3],
      });
      return [];
    }

    // -- news_cache --------------------------------------------------------
    const bySlug = (rows: Map<string, Row>, slug: unknown) =>
      [...rows.values()].filter((r) => r.strategy_slug === slug);
    if (text.startsWith('SELECT fetched_at FROM news_cache')) {
      const cutoff = Date.parse(String(p[1]));
      return bySlug(news, p[0])
        .filter((r) => (r.fetched_at as Date).getTime() > cutoff)
        .slice(0, 1);
    }
    if (text.startsWith('SELECT * FROM news_cache')) {
      return bySlug(news, p[0])
        .sort((a, b) => Date.parse(String(b.published_at)) - Date.parse(String(a.published_at)))
        .slice(0, Number(p[1]));
    }
    if (text.startsWith('DELETE FROM news_cache')) {
      for (const r of bySlug(news, p[0])) news.delete(String(r.id));
      return [];
    }
    if (text.startsWith('INSERT INTO news_cache')) {
      const id = String(p[0]);
      const existing = news.get(id);
      if (existing) {
        existing.strategy_slug = p[10];
        existing.fetched_at = new Date();
        return [];
      }
      news.set(id, {
        id,
        strategy_slug: p[1],
        headline: p[2],
        summary: p[3],
        source: p[4],
        url: p[5],
        image_url: p[6],
        category: p[7],
        published_at: p[8],
        related_tickers: p[9],
        fetched_at: new Date(),
      });
      return [];
    }

    // -- portfolio_snapshots -------------------------------------------------
    const slugRows = () =>
      bySlug(snapshots, p[0]).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (text.startsWith('SELECT COUNT(*) as cnt FROM portfolio_snapshots')) {
      return [{ cnt: String(slugRows().length) }]; // Postgres COUNT is int8 → string
    }
    if (text.startsWith('SELECT date, cumulative_return_pct FROM portfolio_snapshots')) {
      return slugRows();
    }
    if (text.startsWith('SELECT * FROM portfolio_snapshots')) {
      if (text.includes('date < $2')) {
        return slugRows().filter((r) => String(r.date) < String(p[1])).slice(-1);
      }
      return slugRows().filter((r) => r.date === p[1]);
    }
    if (text.startsWith('INSERT INTO portfolio_snapshots')) {
      const key = `${p[0]}|${p[1]}`;
      if (text.includes('DO NOTHING') && snapshots.has(key)) return [];
      snapshots.set(key, {
        strategy_slug: p[0],
        date: p[1],
        daily_return_pct: p[2],
        cumulative_return_pct: p[3],
        portfolio_value: p[4],
        holdings: JSON.parse(String(p[5])),
      });
      return [];
    }

    // -- questionnaire_results -------------------------------------------------
    const byUser = (user: unknown) =>
      [...questionnaire.values()].filter((r) => r.user_id === user);
    if (text.startsWith('SELECT answers, overall_score')) return byUser(p[0]).slice(0, 1);
    if (text.startsWith('SELECT id FROM questionnaire_results')) return byUser(p[0]).slice(0, 1);
    if (text.startsWith('INSERT INTO questionnaire_results')) {
      const id = `q${nextId++}`;
      questionnaire.set(id, {
        id,
        user_id: p[0],
        answers: JSON.parse(String(p[1])),
        overall_score: p[2],
        risk_band: p[3],
        profile_slug: p[4],
        section_scores: JSON.parse(String(p[5])),
        updated_at: new Date().toISOString(),
      });
      return [];
    }
    if (text.startsWith('UPDATE questionnaire_results')) {
      const r = questionnaire.get(String(p[5]));
      if (r) {
        Object.assign(r, {
          answers: JSON.parse(String(p[0])),
          overall_score: p[1],
          risk_band: p[2],
          profile_slug: p[3],
          section_scores: JSON.parse(String(p[4])),
          updated_at: new Date().toISOString(),
        });
      }
      return [];
    }

    throw new Error(`fake-app-sql: unhandled query: ${text}`);
  };

  const tag = (strings: TemplateStringsArray, ...params: unknown[]) =>
    run(
      strings.reduce((t, s, i) => `${t}$${i}${s}`).replace(/\s+/g, ' ').trim(),
      params,
    );
  const db: FakeAppDb = {
    sql: Object.assign(tag, { query }),
    cache,
    news,
    snapshots,
    questionnaire,
    down: null,
  };
  return db;
}
