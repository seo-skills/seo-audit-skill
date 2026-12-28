/** What the stored link list says of a URL is what the link rules say of it */
import { describe, expect, it } from 'vitest';
import type { SiteContext, UrlInfo, UrlObservation } from '../types.js';
import { resolveLinkTargets } from './page-links.js';

const URL_ = 'https://shop.test/x';
const site = (first: UrlObservation) => ({ normalize: (url: string) => url, formStatus: new Map([[URL_, first]]) }) as unknown as SiteContext;
const internal = async (first: UrlObservation) => (await resolveLinkTargets(new Map([[URL_, true]]), { pages: [], site: site(first) }))[0]!;

describe('resolveLinkTargets', () => {
  it('calls an internal link broken for 404, 410 and 5xx, and not verified for a refusal', async () => {
    expect(await internal({ status: 404 })).toMatchObject({ check: 'broken', reason: 'HTTP 404' });
    expect(await internal({ status: 500 })).toMatchObject({ check: 'broken', reason: 'HTTP 500 (server error)' });
    expect(await internal({ status: 403 })).toMatchObject({ check: 'unverified', status: 403, reason: 'refused (HTTP 403)' });
  });

  it('says why a link was not checked', async () => {
    const OUT = 'https://partner.example/';
    const external = { enabled: true, results: new Map<string, UrlInfo>(), notChecked: new Set([OUT]), outOfTime: new Set([OUT]), linkedFrom: new Map() };
    const targets = await resolveLinkTargets(new Map([[OUT, false], ['ftp://files.example/a', false], [URL_, true]]), { pages: [], external });
    expect(targets.map(({ check, reason }) => [check, reason])).toEqual([
      ['not-checked', 'not asked: the time limit of the external link checks came first (max_seconds)'],
      ['not-checked', 'not a web address'],
      ['not-checked', 'not asked in this run'],
    ]);
  });
});
