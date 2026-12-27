/**
 * Ctrl-C while the browser is open. Playwright's own handler ends the process
 * with 130 before `audit` writes its `aborted` document, so it is left out
 * when the program listens for the signal, and kept when nobody does: a
 * library user's process must not leave a browser behind.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const launch = vi.hoisted(() => vi.fn(async (_options: { handleSIGINT?: boolean }) => ({ close: async () => {}, isConnected: () => true, on: () => {} })));
vi.mock('playwright', () => ({ chromium: { launch } }));

import { closeBrowser, initBrowser } from './playwright-fetcher.js';

const others = process.listeners('SIGINT');
afterEach(async () => {
  await closeBrowser();
  process.removeAllListeners('SIGINT');
  for (const listener of others) process.on('SIGINT', listener);
  launch.mockClear();
});

describe('who answers Ctrl-C', () => {
  it.each([[true, 0], [false, 1]])('Playwright: %s, with %i listeners of our own', async (handled, listeners) => {
    process.removeAllListeners('SIGINT');
    if (listeners > 0) process.on('SIGINT', () => {});
    await initBrowser();
    expect(launch.mock.calls[0]![0].handleSIGINT).toBe(handled);
  });
});
