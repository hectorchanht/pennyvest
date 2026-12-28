// @vitest-environment jsdom
// The picker on the page: the live models, a spinner while they load, and the
// provider's own words when a list or an answer fails (conv-697).

import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SiteModelList } from '@/lib/ai/models';
import messages from '@/messages/en.json';

const LISTS: SiteModelList[] = [
  { provider: 'openrouter', models: [{ id: 'a/one:free', name: 'A: One' }] },
  { provider: 'workers-ai', models: [{ id: '@cf/new/model', name: 'model' }] },
];
// The first render loads the whole component library.
vi.setConfig({ testTimeout: 30_000 });

let root: Root;
let act: typeof import('react').act;
let box: HTMLElement;
let answer: (r: Response) => void;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  // Node's own localStorage global hides jsdom's.
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((ok) => { answer = ok; })));
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

/** Loaded per test: the list store lives as long as the page. */
async function show(props: object = {}) {
  const { createElement, act: reactAct } = await import('react');
  act = reactAct;
  const { createRoot } = await import('react-dom/client');
  const { NextIntlClientProvider } = await import('next-intl');
  const { default: AiModelPicker } = await import('@/components/ai/AiModelPicker');
  root = createRoot(box);
  const picker = createElement(AiModelPicker, { status: 'ready', code: null, detail: null, onRetry() {}, ...props });
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: 'en', messages, children: picker })));
}
const reply = (lists: SiteModelList[]) => act(async () => { answer(Response.json({ lists })); });

it('spins while the list loads, then offers what the providers list', async () => {
  await show();
  expect(box.querySelector('[aria-label="Loading the models"]')).not.toBeNull();
  await reply(LISTS);
  expect(box.querySelector('[aria-label="Loading the models"]')).toBeNull();
  await act(async () => { box.querySelector<HTMLElement>('button')!.click(); });
  for (const text of ['Free on OpenRouter', 'A: One', 'Free on Cloudflare', 'model']) expect(document.body.textContent).toContain(text);
});

it("a failed list shows the provider's own words", async () => {
  await show();
  await reply([{ provider: 'openrouter', models: [], error: 'Down for maintenance (HTTP 503)' }, LISTS[1]!]);
  expect(box.querySelector('[role=alert]')!.textContent).toMatch(/^OpenRouter did not give its model list: Down for maintenance \(HTTP 503\)/);
});

it("a failed answer shows the provider's own words", async () => {
  await show({ status: 'error', code: 'key', detail: 'User not found. (HTTP 401)' });
  expect(box.textContent).toContain('Reported reason: User not found. (HTTP 401)');
});

it('a saved model the provider retired goes back to the default; one whose list failed stays', async () => {
  const saved = () => JSON.parse(window.localStorage.getItem('pennyvest.ai.v1')!).mode;
  window.localStorage.setItem('pennyvest.ai.v1', JSON.stringify({ mode: 'free', free: 'gone/model:free' }));
  await show();
  await reply([{ provider: 'openrouter', models: [], error: 'x' }, LISTS[1]!]);
  expect(saved()).toBe('free');
  await act(async () => { box.querySelector<HTMLElement>('[role=alert] button')!.click(); });
  await reply(LISTS);
  expect(saved()).toBe('auto');
});
