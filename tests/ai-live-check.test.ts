// The scheduled live check (scripts/ai-live-check.mjs) against a stand-in site:
// it has to go red when either default AI answer is missing.

import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';

const INSIGHTS = [200, { data: { opportunities: [{ title: 'T' }], portfolioNotes: { description: 'd' } } }] as const;
const NEWS = [200, { impacts: { 1: { impact: 'neutral', reasoning: 'r' } } }] as const;
const DEAD = [502, { error: 'No AI model answered', code: 'busy' }] as const;

let server: Server;
afterEach(() => server.close());

async function run(insights: readonly [number, object], news: readonly [number, object]) {
  server = createServer((req, res) => {
    const [status, body] = req.url!.startsWith('/api/news/') ? news : insights;
    res.writeHead(status).end(JSON.stringify(body));
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return new Promise<{ code: number; out: string }>((done) => {
    execFile(process.execPath, ['scripts/ai-live-check.mjs', origin], (e, out) => done({ code: e ? Number(e.code) : 0, out }));
  });
}

it('both answers there → green', async () => {
  expect((await run(INSIGHTS, NEWS)).code).toBe(0);
});

it('a fund without news is not a dead AI', async () => {
  expect((await run(INSIGHTS, [200, { impacts: {} }])).code).toBe(0);
});

it.each([
  ['insights', DEAD, NEWS, '/api/insights/traditional'],
  ['news impact', INSIGHTS, DEAD, '/api/news/traditional/impact'],
] as const)('%s dead → red, and the error names it', async (_name, insights, news, path) => {
  const { code, out } = await run(insights, news);
  expect(code).toBe(1);
  expect(out.match(/^::error.*$/gm)).toEqual([expect.stringContaining(path)]);
});
