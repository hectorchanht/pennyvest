import 'server-only';
import { listModels } from '@dawn-studio/ai-cache';
import { withCache } from '@/lib/data/cache';
import { AiPickError } from './errors';
import {
  AI_KEY_HEADER,
  isApiKey,
  isFreeId,
  isModelId,
  isSiteModelId,
  isWorkersAiModel,
  type AiPick,
  type SiteModel,
  type SiteModelList,
  type SiteProvider,
} from './models';
import { callsPerAnswer, readPrices } from './workers-ai-price';

// The models a visitor can pick without a key, as each provider lists them now.
// No copy of a list is kept in the code: a failed fetch is an error to show.

/** Workers AI models carry what one answer takes from the daily limit (workers-ai.ts). */
type ListedModel = SiteModel & { calls?: number };

/** Seconds a fetched list is served from the cache. A failure is never cached. */
const LIST_TTL = 600;

async function fetchList(provider: SiteProvider): Promise<ListedModel[]> {
  if (provider === 'openrouter') {
    const models = await listModels('openrouter');
    return models
      .filter((m) => isFreeId(m.id))
      .map((m) => ({ id: m.id, name: m.name.replace(/\s*\(free\)\s*$/i, '') }));
  }
  let catalog = '';
  const models = await listModels('workers-ai', {
    // listModels leaves the price out; read it from the same answer.
    fetch: async (url, init) => {
      const res = await fetch(url, init);
      catalog = await res.text();
      return new Response(catalog, { status: res.status });
    },
  });
  const prices = readPrices(catalog);
  return models
    .filter((m) => isWorkersAiModel(m.id))
    .map((m) => ({ id: m.id, name: m.name, calls: callsPerAnswer(prices, m.id) }));
}

/** @throws ModelListError with the provider's own words */
export const liveModels = async (provider: SiteProvider): Promise<ListedModel[]> =>
  (await withCache(`ai-models:v1:${provider}`, LIST_TTL, () => fetchList(provider))).data;

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const listSiteModels = (): Promise<SiteModelList[]> =>
  Promise.all(
    (['openrouter', 'workers-ai'] as const).map(async (provider) => {
      try {
        return { provider, models: (await liveModels(provider)).map(({ id, name }) => ({ id, name })) };
      } catch (e) {
        console.warn(`[ai-models] ${provider} list failed:`, e);
        return { provider, models: [], error: reason(e) };
      }
    })
  );

/**
 * Read the pick from a request. `undefined` = default, `null` = not allowed:
 * without a key only a model on the live free lists may run, so nobody can
 * spend the site's key on a paid model.
 * @throws AiPickError `list` when the provider's list cannot be read
 */
export async function readAiPick(req: { url: string; headers: Headers }): Promise<AiPick | undefined | null> {
  const model = new URL(req.url).searchParams.get('model')?.trim();
  if (!model) return undefined;
  const apiKey = req.headers.get(AI_KEY_HEADER)?.trim();
  if (apiKey) return isModelId(model) && isApiKey(apiKey) ? { model, apiKey } : null;
  if (!isSiteModelId(model)) return null;
  try {
    const listed = await liveModels(isWorkersAiModel(model) ? 'workers-ai' : 'openrouter');
    return listed.some((m) => m.id === model) ? { model } : null;
  } catch (e) {
    throw new AiPickError('list', reason(e));
  }
}
