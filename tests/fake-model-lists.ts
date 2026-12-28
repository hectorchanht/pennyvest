// Fake provider answers in the shape OpenRouter and Cloudflare's catalog use.

export const isListUrl = (url: URL) => /\/models$/.test(url.pathname);

export const orModel = (id: string, name = id, price = '0') => ({ id, name, pricing: { prompt: price, completion: price } });

/** Prices in USD per million tokens; leave them out for a model without a price. */
export const cfModel = (name: string, input?: number, output?: number) => ({
  name,
  task: { name: 'Text Generation' },
  properties:
    input === undefined
      ? []
      : [{ property_id: 'price', value: [{ unit: 'per M input tokens', price: input }, { unit: 'per M output tokens', price: output }] }],
});

export const catalog = (...models: ReturnType<typeof cfModel>[]) => ({ models });
