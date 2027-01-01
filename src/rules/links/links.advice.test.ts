/** What the link rules advise where the obvious advice would be wrong */
import { describe, expect, it } from 'vitest';
import type { AuditContext, UrlObservation } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { brokenFragmentRule } from './broken-fragment.js';
import { redirectChainsRule } from './redirect-chains.js';

const HOME = 'https://shop.test/';
const linksTo = (...hrefs: string[]) => hrefs.map((href) => ({ href, text: 'x', isInternal: true, isNoFollow: false })) as AuditContext['links'];

describe('links-redirect-chains: a link that ends at the section above it', () => {
  const SECTION = 'the page it named may be gone';
  const HOME_ADVICE = 'has often lost its page';
  const advice = async (redirects: Record<string, string>): Promise<string> => {
    const formStatus = new Map<string, UrlObservation>();
    for (const [from, to] of Object.entries(redirects)) {
      formStatus.set(new URL(from, HOME).href, { status: 301, location: new URL(to, HOME).href });
      formStatus.set(new URL(to, HOME).href, { status: 200 });
    }
    const site = { formStatus, normalize: (url: string) => url } as unknown as AuditContext['site'];
    const result = await redirectChainsRule.run(createTestContext('', { url: `${HOME}start`, site, links: linksTo(...Object.keys(redirects).map((path) => new URL(path, HOME).href)) }));
    expect(result).toMatchObject({ status: 'warn', details: { redirectingLinkCount: Object.keys(redirects).length } });
    return result.details!.recommendation as string;
  };

  it('says that the page may be gone', async () => {
    expect(await advice({ '/blog/a': '/blog' })).toContain(SECTION);
  });

  it('says so beside the advice for the home page', async () => {
    const both = await advice({ '/blog/a': '/blog', '/old-lamp': '/' });
    expect(both).toContain(SECTION);
    expect(both).toContain(HOME_ADVICE);
  });

  it('does not say it of a page that only moved', async () => {
    expect(await advice({ '/a': '/b', '/blog': '/blog/' })).toBe('Update links to point directly to final destination URLs');
  });
});

describe('links-broken-fragment: what the HTML alone can show', () => {
  const html = '<html><body><a href="#entry-7">7</a><h2 id="entry-1">1</h2></body></html>';
  const context = createTestContext(html, { url: HOME, links: linksTo(`${HOME}#entry-7`) });

  it('names the limit, and still warns', async () => {
    expect(await brokenFragmentRule.run(context)).toMatchObject({ status: 'warn', details: { brokenCount: 1, note: expect.stringContaining('--render') } });
  });

  it('does not name it for a rendered page', async () => {
    const result = await brokenFragmentRule.run({ ...context, rendered$: context.$ });
    expect(result.status).toBe('warn');
    expect(result.details).not.toHaveProperty('note');
  });
});
