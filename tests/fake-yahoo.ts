// yahoo-finance2 without the network: every quote is 100, up 1%, and charts are offline.
// Use: vi.mock('yahoo-finance2', () => import('./fake-yahoo'));
export default class {
  async chart() { throw new Error('offline'); }
  async quote(tickers: string[]) {
    return tickers.map((symbol) => ({ symbol, regularMarketPrice: 100, regularMarketChangePercent: 1 }));
  }
}
