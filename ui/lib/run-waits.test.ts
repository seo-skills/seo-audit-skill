/** "Restart without the delay" asks the server for the run it stopped, with one thing changed. */
import { expect, it } from 'vitest';
import { DEFAULT_CAPABILITIES, normalizeRunArgs } from '../../src/dashboard/audit-session.js';
import { parseRunArgs } from '../../src/dashboard/run-api.js';
import { withoutCrawlDelay } from './run-waits.js';

it('repeats what the run was asked for, in a request the server takes', () => {
  const url = 'https://shop.test/';
  const asked = { url, crawl: true, maxPages: 40, categories: ['core'], hosts: ['blog.shop.test'], refresh: true };
  for (const more of [{}, { maxDuration: 600 }]) {
    const run = normalizeRunArgs({ ...asked, ...more }, DEFAULT_CAPABILITIES);
    const config = { file: '~/shop/seomator.toml', settings: {} };
    // Over HTTP, as the browser sends it
    const body = JSON.parse(JSON.stringify({ url, ...withoutCrawlDelay({ ...run, config }) })) as Record<string, unknown>;
    expect(normalizeRunArgs(parseRunArgs(body), DEFAULT_CAPABILITIES)).toEqual({ ...run, ignoreCrawlDelay: true });
  }
});
