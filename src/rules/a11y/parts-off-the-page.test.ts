/**
 * Lists, headings and widgets that only a script or a visitor puts on the
 * page, controls a `<label>` names, and what the advice says of a skip link or
 * a header that is already there. Beside each stands the nearest real problem.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, AuditRule } from '../../types.js';
import { ariaHiddenFocusableRule } from './aria-hidden-focusable.js';
import { ariaLabelsRule } from './aria-labels.js';
import { ariaRequiredRule } from './aria-required.js';
import { buttonNameRule } from './button-name.js';
import { emptyHeadingRule } from './empty-heading.js';
import { formMultipleLabelsRule } from './form-multiple-labels.js';
import { headingOrderRule } from './heading-order.js';
import { identicalLinksPurposeRule } from './identical-links-purpose.js';
import { landmarkRegionsRule } from './landmark-regions.js';
import { listStructureRule } from './list-structure.js';
import { redundantAltRule } from './redundant-alt.js';
import { skipLinkRule } from './skip-link.js';
import { svgImgAltRule } from './svg-img-alt.js';

const run = async (rule: AuditRule, html: string, more: Partial<AuditContext> = {}) => rule.run(createTestContext(html, more));

const IN_TEMPLATES: Array<[AuditRule, string]> = [
  [listStructureRule, '<li>One</li><dt>Term</dt><ul><div>Two</div></ul>'],
  [emptyHeadingRule, '<h2></h2>'],
  [headingOrderRule, '<h5>Card</h5>'],
  [buttonNameRule, '<button class="close"></button>'],
  [ariaLabelsRule, '<a href="/card"></a>'],
  [ariaRequiredRule, '<div role="tab">One</div>'],
  [ariaHiddenFocusableRule, '<div aria-hidden="true"><a href="/sale">Sale</a></div>'],
  [svgImgAltRule, '<svg role="img"></svg>'],
  [formMultipleLabelsRule, '<label for="a">One</label><label for="a">Two</label><input id="a">'],
];

describe('the content of a <template>', () => {
  it.each(IN_TEMPLATES.map(([rule, html]) => [rule.id, rule, html] as const))('%s judges it only once it is on the page', async (_id, rule, html) => {
    expect(['warn', 'fail']).not.toContain((await run(rule, `<h1>Page</h1><template>${html}</template>`)).status);
    expect(['warn', 'fail']).toContain((await run(rule, `<h1>Page</h1>${html}`)).status);
  });
});

describe('a widget a closed dialog holds', () => {
  const LIST = '<input role="combobox" aria-controls="r"><div id="r" role="listbox"></div>';
  it('is left out while the dialog is closed', async () => {
    expect((await run(ariaRequiredRule, `<dialog aria-modal="true">${LIST}</dialog>`)).status).toBe('pass');
    expect((await run(ariaRequiredRule, `<dialog open>${LIST}</dialog>`)).message).toBe('listbox contains no option');
    expect((await run(ariaRequiredRule, LIST)).status).toBe('warn');
  });
});

describe('a button beside its label', () => {
  const button = '<button type="button" role="switch" id="s:1"></button>';
  it.each([
    ['a label that points at it', `${button}<label for="s:1">Custom link</label>`, 'pass'],
    ['a label around it', `<label>${button} Custom link</label>`, 'pass'],
    ['an empty label', `${button}<label for="s:1"><svg></svg></label>`, 'warn'],
    ['a label for another control', `<label for="other">${button} Custom link</label>`, 'warn'],
    ['a div, which a label does not name', '<div role="button" id="s:1"></div><label for="s:1">Custom link</label>', 'warn'],
  ])('%s', async (_what, html, status) => {
    expect((await run(buttonNameRule, html)).status).toBe(status);
  });
});

describe('an alt beside the link that says the same', () => {
  it.each([
    ['in a list item', '<ul><li><span><img src="/i.png" alt="Graph Maker"></span><a href="/graph">Graph Maker</a></li></ul>', 'warn'],
    ['in a list item with more to say', '<ul><li><img src="/i.png" alt="Graph Maker"><a href="/graph">Graph Maker</a> draws a line</li></ul>', 'pass'],
    ['as the only name of a link of its own', '<ul><li><a href="/graph"><img src="/i.png" alt="Graph Maker"></a><a href="/graph">Graph Maker</a></li></ul>', 'pass'],
    ['in a button with a label of its own', '<button aria-label="Country code: US"><img src="/us.svg" alt="US"><span>US</span></button>', 'pass'],
    ['in a button without one', '<button><img src="/us.svg" alt="US"><span>US</span></button>', 'warn'],
    ['as the only name of a button', '<ul><li><button><img src="/i.png" alt="Graph Maker"></button> Graph Maker</li></ul>', 'pass'],
  ])('%s', async (_what, html, status) => {
    expect((await run(redundantAltRule, html)).status).toBe(status);
  });
});

describe('skip links', () => {
  it('a link that skips nothing is mended, not doubled', async () => {
    const { status, details } = await run(
      skipLinkRule,
      '<a href="#content">Skip to content</a><div id="content"><header><nav><a href="/">Home</a></nav></header><main><h1>Title</h1></main></div>'
    );
    expect(status).toBe('warn');
    expect(details!['recommendation']).toMatch(/^Mend the link/);
    expect(details!['example']).toBeUndefined();
  });

  it('buttons before the content count as links do', async () => {
    const page = (menu: string) => `<div class="side">${menu}</div><main><h1>Title</h1><p>Text</p></main>`;
    const groups = (count: number, more = '') => `<button type="button"${more}>Group</button>`.repeat(count);
    expect((await run(skipLinkRule, page(groups(21)))).message).toBe('No skip link found for keyboard navigation');
    expect((await run(skipLinkRule, page(groups(20)))).status).toBe('pass');
    // The Tab key passes over these
    expect((await run(skipLinkRule, page(groups(21, ' disabled')))).status).toBe('pass');
    expect((await run(skipLinkRule, page(groups(21, ' tabindex="-1"')))).status).toBe('pass');
  });
});

describe('a <header> inside <main>', () => {
  const NAV = '<nav class="topbar wide"><a href="/">Home</a></nav>';
  const FOOTER = '<footer>Contact</footer>';
  const advice = async (html: string) => String((await run(landmarkRegionsRule, html)).details!['recommendation']);
  const topBar = async (html: string) => (await run(landmarkRegionsRule, html)).details!['topBar'];

  it("with the H1 stays, and the site's top bar gets one", async () => {
    const text = await advice(`${NAV}<main><header><h1>Title</h1></header><p>Text</p></main>${FOOTER}`);
    expect(text).toContain("Leave the content's own <header> where it is");
    // Named in the details: advice holds no text of the site
    expect(text).not.toContain('topbar');
    expect(await topBar(`${NAV}<main><header><h1>Title</h1></header><p>Text</p></main>${FOOTER}`)).toBe('<nav class="topbar">');
    expect(text).not.toContain('Move');
  });

  it("with the site's menu moves out, and a footer in its place is not named", async () => {
    const text = await advice(`<main><header>${NAV}</header><h1>Title</h1></main>${FOOTER}`);
    expect(text).toContain("Move the page's header out");
    expect(text).not.toContain('footer');
  });
});

describe('one text for two languages of a page', () => {
  const LINKS = '<nav><a href="/plan">Precios</a></nav><footer><a href="/es/plan">Precios</a></footer>';
  const at = (html: string, lang: string, url: string) => run(identicalLinksPurposeRule, `<html lang="${lang}"><body>${html}</body></html>`, { url });

  it("names the address that leaves the page's language", async () => {
    const { status, message, details } = await at(LINKS, 'es', 'https://example.com/es/qr');
    expect(status).toBe('warn');
    expect(message).toContain('"Precios" goes to https://example.com/plan as well as to https://example.com/es/plan');
    expect(details!['recommendation']).toContain('Keep the text and correct the address');
  });

  it.each([
    ['another page', LINKS.replace('/es/plan', '/es/offers'), 'es', 'https://example.com/es/qr'],
    ['a folder that is no language of the page', LINKS, 'en', 'https://example.com/es/qr'],
    ['a page outside the folder', LINKS, 'es', 'https://example.com/qr'],
  ])('says nothing of a language for %s', async (_what, html, lang, url) => {
    const { status, details } = await at(html, lang, url);
    expect(status).toBe('warn');
    expect(details!['recommendation']).toBeUndefined();
  });
});
