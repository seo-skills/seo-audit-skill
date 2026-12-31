/** The list of files and the redirect rules read a browser's rows the same way. */
import { describe, expect, it } from 'vitest';
import { resourceLoopRedirectRule } from '../rules/redirect/resource-loop.js';
import type { AssetInfo, AuditContext } from '../types.js';
import { checkFiles } from './file-checks.js';
import { pageFiles } from './page-files.js';
import { resourceRequests } from './resource-requests.js';

const at = (path: string) => `https://shop.test${path}`;
const row = (path: string, statusCode: number, from: string[] = [], more: Partial<AssetInfo> = {}): AssetInfo => ({
  url: at(path), resourceType: 'script', statusCode, headers: {}, redirectChain: from.map((hop) => ({ url: at(hop), statusCode: 302 })), redirectLoop: false, ...more,
});
/** What a browser reports of `/loop.js`, which leads to `/loop2.js` and back */
const LOOP = [row('/loop.js', 302), row('/loop2.js', 302, ['/loop.js']), row('/loop.js', 302, ['/loop2.js'], { redirectLoop: true })];

const never = { get: () => Promise.reject(new Error('asked')), isSite: () => true } as never;
const check = (assets: AssetInfo[]) => checkFiles([{ images: [], files: [], assets }], undefined, { service: never, budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 1000 } });

describe('the files behind a browser\'s rows', () => {
  it('are one per address asked for, with every redirect on the way counted', () => {
    const found = resourceRequests([row('/a.js', 302), row('/b.js', 302, ['/a.js']), row('/c.js', 200, ['/a.js', '/b.js']), row('/d.js', 200)]);
    expect(found.map(({ url, asset, loop, redirects, redirectStatus }) => [url, asset.url, loop, redirects, redirectStatus])).toEqual([
      [at('/a.js'), at('/c.js'), false, 2, 302],
      [at('/d.js'), at('/d.js'), false, 0, null],
    ]);
  });

  it('are in a loop when any row that shares an address is', async () => {
    expect(resourceRequests(LOOP)).toMatchObject([{ url: at('/loop.js'), loop: true, redirects: null, redirectStatus: 302 }]);
    const { results } = await check(LOOP);
    expect(results.get(at('/loop.js'))).toMatchObject({ check: 'broken', reason: 'redirects in a loop', redirects: null, redirectStatus: 302, bytes: null });
    // The rule finds what the list has, and no address on the way is a file of its own
    expect(resourceLoopRedirectRule.run({ assets: LOOP } as unknown as AuditContext)).toMatchObject({ status: 'fail', details: { loopCount: 1 } });
    expect(pageFiles({ images: [], files: [], assets: LOOP }).map(({ url }) => url)).toEqual([at('/loop.js')]);
  });

  it('are in a loop when an address leads to itself', async () => {
    const { results } = await check([row('/self.png', 302, [], { resourceType: 'image' }), row('/self.png', 302, ['/self.png'], { resourceType: 'image', redirectLoop: true })]);
    expect([...results.values()]).toMatchObject([{ check: 'broken', reason: 'redirects in a loop' }]);
  });

  it('do not load when the browser saw a redirect and no answer after it', async () => {
    const { results } = await check([row('/cut.js', 302)]);
    expect(results.get(at('/cut.js'))).toMatchObject({ check: 'unverified', redirects: null, redirectStatus: 302 });
  });
});
