import { vi } from 'vitest';

/** Module state (caches, "table is ready") starts empty, the clock stands at `now`, and expected warnings stay out of the output. */
export function freshModules(now: number) {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'], now });
  for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
}

export function undoFakes() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}
