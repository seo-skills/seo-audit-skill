/**
 * Findings of the link rules whose claim was false for the page, or could not
 * be known from what the audit had read.
 */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import type { AuditContext, AuditRule, InboundEdge, RuleResult } from '../../types.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { depthRule } from './depth.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { orphanPagesRule } from './orphan-pages.js';

const HOME = 'https://shop.test/';
const run = async (rule: AuditRule, context: AuditContext): Promise<RuleResult> => rule.run(context);

describe('links-inbound-anchor-text: pages whose links say nothing by design', () => {
  /** One page linked only as "2" */
  async function linkedAs2(url: string, head = ''): Promise<AuditContext> {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '<h1>Shop</h1>' },
      { url, html: `<head>${head}</head><h1>Page</h1>` },
      { url: 'https://shop.test/other', html: '<h1>Other</h1>' },
    ]);
    const edge: InboundEdge = { from: HOME, nofollow: false, anchor: '2', chrome: true };
    site.inboundEdgesByUrl = new Map([[url, [edge]]]);
    return contexts.get(url)!;
  }

  it('leaves out /blog/2 when the page says that the number counts pages, and only then', async () => {
    const paged = await linkedAs2('https://shop.test/blog/2', '<link rel="prev" href="/blog">');
    expect(await run(inboundAnchorTextRule, paged)).toMatchObject({ status: 'pass', message: expect.stringContaining('a series') });
    expect((await run(inboundAnchorTextRule, await linkedAs2('https://shop.test/product/2'))).status).toBe('warn');
  });

  it('does not judge a noindex page, nor one canonicalised elsewhere', async () => {
    const noindex = await linkedAs2('https://shop.test/clone', '<meta name="robots" content="noindex">');
    expect(await run(inboundAnchorTextRule, noindex)).toMatchObject({ status: 'not-measured', message: expect.stringContaining('noindex') });
    const copy = await linkedAs2('https://shop.test/copy', '<link rel="canonical" href="https://shop.test/other">');
    expect(await run(inboundAnchorTextRule, copy)).toMatchObject({ status: 'not-measured', message: expect.stringContaining('https://shop.test/other') });
  });

  it('does not take a place in a topic for a page of a series', async () => {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '' },
      { url: 'https://shop.test/topic/107', html: '' },
      { url: 'https://shop.test/topic/107/2', html: '<head><link rel="canonical" href="/topic/107"></head>' },
    ]);
    site.inboundEdgesByUrl = new Map([['https://shop.test/topic/107/2', [{ from: HOME, nofollow: false, anchor: 'Reply', chrome: true }]]]);
    expect(await run(chromeInboundRule, contexts.get('https://shop.test/topic/107/2')!)).toMatchObject({ status: 'not-measured' });
  });
});

describe('links-orphan-pages: a page that names another as its canonical', () => {
  it('is not judged: the other page is the one to link to', async () => {
    const { contexts } = await createTestSite([
      { url: HOME, html: '' },
      { url: 'https://shop.test/list', html: '<h1>List</h1>' },
      { url: 'https://shop.test/list?page=1', html: '<head><link rel="canonical" href="https://shop.test/list"></head>' },
    ]);
    expect(await run(orphanPagesRule, contexts.get('https://shop.test/list?page=1')!)).toMatchObject({
      status: 'not-measured',
      message: expect.stringContaining('https://shop.test/list as its canonical'),
      details: { inboundLinkCount: 0 },
    });
    expect((await run(orphanPagesRule, contexts.get('https://shop.test/list')!)).status).toBe('fail');
  });
});

describe('links-depth: a host no link leads to from the start page', () => {
  it('is measured from its own home page', async () => {
    const at = (path: string) => `https://themes.shop.test${path}`;
    const paths = ['/', '/a', '/b', '/c', '/d'];
    const { site, contexts } = await createTestSite([{ url: HOME, html: '' }, ...paths.map((path) => ({ url: at(path), html: '' })), { url: at('/lost'), html: '' }]);
    site.depthByUrl.set(HOME, 0);
    site.inboundEdgesByUrl = new Map(paths.slice(1).map((path, i) => [at(path), [{ from: at(paths[i]!), nofollow: false, anchor: 'x' }]]));
    const judge = (path: string) => run(depthRule, contexts.get(at(path))!);
    expect(await judge('/d')).toMatchObject({ status: 'warn', message: expect.stringContaining('4 clicks from the home page of themes.shop.test'), details: { depthOnHost: 4 } });
    expect(await judge('/')).toMatchObject({ status: 'pass', message: expect.stringContaining('no followed link leads to') });
    expect((await judge('/lost')).status).toBe('not-measured');
  });
});
