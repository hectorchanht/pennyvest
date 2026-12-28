// What one answer of a Workers AI model takes from the daily limit, from the
// prices in Cloudflare's catalog.

import { DEFAULT_WORKERS_AI_MODEL } from './models';

/** Longest answer, reasoning included, so callers' smaller limits do not apply. Has to fit five news analyses. */
export const MAX_TOKENS = 3000;
/** A long prompt of this app. */
const PROMPT_TOKENS = 2000;
/** The limit counts in calls of 125 neurons, $0.011 per 1,000: one answer of the default model. */
const CALL_USD = (125 / 1000) * 0.011;

/** USD per million tokens. */
interface Price {
  input: number;
  output: number;
}

/** Prices by model id. A model without a full price is left out. */
export function readPrices(catalog: string): Map<string, Price> {
  const { models } = JSON.parse(catalog) as {
    models: { name: string; properties?: { property_id?: string; value?: unknown }[] }[];
  };
  const prices = new Map<string, Price>();
  for (const { name, properties } of models) {
    const value = properties?.find((p) => p.property_id === 'price')?.value;
    const rows = (Array.isArray(value) ? value : []) as { unit?: string; price?: unknown }[];
    const usd = (unit: string) => {
      const price = rows.find((r) => r.unit === unit)?.price;
      return typeof price === 'number' && price >= 0 ? price : undefined;
    };
    const input = usd('per M input tokens');
    const output = usd('per M output tokens');
    if (input !== undefined && output !== undefined) prices.set(name, { input, output });
  }
  return prices;
}

/**
 * A model without a price counts at the highest prices in the catalog, except
 * the default, whose cost is known. `undefined` = the catalog has no price at all.
 */
export function callsPerAnswer(prices: Map<string, Price>, model: string): number | undefined {
  const own = prices.get(model);
  if (!own && model === DEFAULT_WORKERS_AI_MODEL) return 1;
  const all = [...prices.values()];
  if (all.length === 0) return undefined;
  const { input, output } = own ?? {
    input: Math.max(...all.map((p) => p.input)),
    output: Math.max(...all.map((p) => p.output)),
  };
  return Math.max(1, Math.ceil((PROMPT_TOKENS * input + MAX_TOKENS * output) / 1e6 / CALL_USD));
}
