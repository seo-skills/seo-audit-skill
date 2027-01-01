// Regression: ISSUE-018 — eeat-citations counted footer links to the publisher as sources
// Found by /qa on 2026-10-15
// Report: .gstack/qa-reports/run-20261015T075717Z/qa-report-developer-mozilla-org-2026-10-15.md
//
// developer.mozilla.org scored "Strong citation profile: 9 authoritative
// sources cited". All 9 were footer or social links: eight to mozilla.org,
// the publisher's own parent site, and one to bsky.app, matched by /\.org$/
// because the pattern was tested against the whole href
// (bsky.app/profile/developer.mozilla.org). The article cites no outside source.
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { citationsRule } from './citations.js';

const PAGE = 'https://developer.mozilla.org/en-US/docs/Web/HTML';

describe('eeat-citations (ISSUE-018)', () => {
  it('does not count footer links, the publisher\'s own domains, or a domain in a URL path', async () => {
    const html = `<html><body><main><p>Body text without sources.</p></main>
      <footer>
        <a href="https://www.mozilla.org/about/">Mozilla</a>
        <a href="https://www.mozilla.org/privacy/websites/">Privacy</a>
        <a href="https://foundation.mozilla.org/">Foundation</a>
      </footer>
      <p><a href="https://bsky.app/profile/developer.mozilla.org">Bluesky</a></p>
    </body></html>`;
    const result = await citationsRule.run(createTestContext(html, { url: PAGE }));
    expect(result.details?.citationCount ?? 0).toBe(0);
  });

  it('still counts authoritative sources cited in the content', async () => {
    const html = `<html><body><main><p>See
      <a href="https://www.w3.org/TR/html52/">the W3C spec</a>,
      <a href="https://www.nih.gov/research">NIH</a> and
      <a href="https://arxiv.org/abs/1234.5678">this paper</a>.</p></main></body></html>`;
    const result = await citationsRule.run(createTestContext(html, { url: PAGE }));
    expect(result.status).toBe('pass');
    expect(result.details?.citationCount).toBe(3);
  });
});

describe('eeat-citations: links that are not the text\'s', () => {
  const run = (html: string) => citationsRule.run(createTestContext(`<html><head><script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script></head><body>${html}</body></html>`, { url: 'https://example.com/blog/post' }));

  it.each([
    ['a button of a reading app', '<main><p>Text.</p><a href="https://share.flipboard.com/bookmarklet/popout?v=2&url=x">Flipboard</a></main>'],
    ['the company\'s own line', '<main><p>Text.</p></main><div><a href="https://wa.me/905551112233?text=Hello">Write to us</a></div>'],
    ['a line beside two mains', '<main><p>Text.</p></main><main><p>More.</p></main><div><a href="https://sample.test/">Partner</a></div>'],
  ])('leaves out %s', async (_, html) => {
    expect((await run(html)).status).toBe('pass');
  });

  it('reads the whole page where only the header and footer hold a main', async () => {
    expect((await run('<header><main>Menu</main></header><article><p>See <a href="https://sample.test/">this</a>.</p></article><footer><main>Us</main></footer>')).status).toBe('warn');
  });

  it('still asks an article that links ordinary sites only', async () => {
    expect((await run('<main><p>See <a href="https://sample.test/">this</a>.</p></main><main></main>')).status).toBe('warn');
  });
});
