/** What an inline style hides without hiding words from a visitor */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { hiddenTextRule } from './hidden-text.js';
const TEXT = 'This paragraph is long enough to count as a block of text that somebody hides from the visitors of the page.';
const run = (body: string) => hiddenTextRule.run(createTestContext(`<html><body>${body}</body></html>`));

describe('content-hidden-text', () => {
  it("does not take a property of the site's own for display", async () => {
    expect((await run(`<div style="--card-display: none; --title-visibility:hidden">${TEXT}</div>`)).status).toBe('pass');
    expect((await run(`<div style="color:red;display: none">${TEXT}</div>`)).status).toBe('warn');
  });

  it('does not call the data of a tracker text', async () => {
    const order = JSON.stringify({ value: 640, currency: 'TRY', items: [{ item_id: '5147', item_name: 'A book', price: 640, quantity: 1 }] });
    expect((await run(`<div id="purchase" style="display:none">${order}</div>`)).status).toBe('pass');
    expect((await run(`<div style="display:none">[Offer] ${TEXT}</div>`)).status).toBe('warn');
  });

  it('leaves out the source of a code box', async () => {
    expect((await run(`<pre><code><span style="display:none">${TEXT}</span></code></pre>`)).status).toBe('pass');
    expect((await run(`<div class="CodeEditor"><div style="display:none">${TEXT}</div></div>`)).status).toBe('pass');
  });

  const links = Array.from({ length: 12 }, (_, at) => `<li><a href="/${at}">Category number ${at}</a></li>`).join('');
  it("knows a phone's menu outside the header by its name", async () => {
    expect((await run(`<div id="td-mobile-nav" style="visibility:hidden"><ul>${links}</ul></div>`)).status).toBe('pass');
    expect((await run(`<div class="partners" style="display:none"><ul>${links}</ul></div>`)).status).toBe('warn');
    expect((await run(`<div class="mobile-nav" style="display:none"><p>${TEXT} ${TEXT}</p></div>`)).status).toBe('warn');
  });

  it('knows a class that the page shows where scripts do not run', async () => {
    const box = `<div class="noscript-block" style="display:none">${TEXT}</div>`;
    expect((await run(`<noscript><style>.noscript-block { display: block !important; }</style></noscript>${box}`)).status).toBe('pass');
    expect((await run(`<noscript><style>.noscript-block { display: none; }</style></noscript>${box}`)).status).toBe('warn');
  });

  it('counts every block, and does not ask to delete structured data', async () => {
    const result = await run(`<div itemscope itemtype="https://schema.org/Product" style="display:none">${TEXT}</div>`.repeat(5));
    expect(result.message).toContain('5 blocks of text are hidden');
    expect((result.details as { samples: string[] }).samples).toHaveLength(3);
    expect(result.details?.recommendation).toContain('do not delete it');
  });
});
