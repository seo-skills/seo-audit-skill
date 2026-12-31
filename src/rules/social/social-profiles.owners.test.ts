/** Whose accounts the page names, and where it need not name any */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { socialProfilesRule } from './social-profiles.js';

const run = (body: string, url = 'https://example.com/shoes') => socialProfilesRule.run(createTestContext(`<html><body><main><p>Shoes</p></main>${body}</body></html>`, { url }));
const footer = (...links: string[]) => `<footer>${links.map((href) => `<a href="${href}">x</a>`).join('')}</footer>`;
const TWO = ['https://www.instagram.com/shoetest', 'https://www.facebook.com/shoetest'];
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const ACCOUNTS = [...TWO, 'https://www.youtube.com/@shoetest'];

describe('social-profiles', () => {
  it('knows a company page with a point in its name', async () => {
    expect((await run(footer(...TWO, 'https://www.linkedin.com/company/a.-shoetest-gmbh'))).status).toBe('pass');
    expect((await run(footer(...TWO))).status).toBe('warn');
    for (const share of ['https://www.linkedin.com/shareArticle?url=x', 'https://www.linkedin.com/sharing/share-offsite/?url=x']) {
      expect((await run(footer(...TWO, share))).details?.profileCount, share).toBe(2);
    }
  });

  it('reads the accounts a shop writes on its contact point', async () => {
    expect((await run(ld({ '@type': 'Organization', contactPoint: [{ '@type': 'ContactPoint', sameAs: ACCOUNTS }] }))).status).toBe('pass');
    expect((await run(ld({ '@type': 'Product', brand: { '@type': 'Brand', sameAs: ACCOUNTS } }))).status).toBe('warn');
  });

  it("asks none of a visitor's own page", async () => {
    expect(await run('', 'https://example.com/cart')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await run('')).status).toBe('warn');
    expect((await run(footer(...ACCOUNTS), 'https://example.com/cart')).status).toBe('pass');
  });
});
