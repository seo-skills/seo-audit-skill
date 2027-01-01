/** A finding about the served HTML stands only if the page has it in the browser too */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuditContext } from '../crawler/fetcher.js';
import { parseHtml } from '../pages/parse-html.js';
import { loadAllRules } from '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import type { AuditContext, RuleResult } from '../types.js';
import { RuleRunner } from './rule-runner.js';
import { RuleSelection } from './rule-selection.js';

beforeAll(loadAllRules);

const TEXT = `<p>${'Every lamp is made by hand in our workshop near the harbour. '.repeat(12)}</p>`;
const NAV = '<nav><a href="/lamps">Lamps</a></nav>';
const page = (body: string, { head = '', html = 'lang="en"' } = {}) => `<html ${html}><head><title>Lamps</title>${head}</head><body>${body}</body></html>`;

/** One rule's result as an audit gives it, for a page as served and as rendered */
async function audit(ruleId: string, served: string, rendered?: string, headers: Record<string, string> = {}, browser: Partial<AuditContext> = {}): Promise<RuleResult> {
  const url = 'https://shop.test/lamps/desk/blue';
  const context = createAuditContext(url, { html: served, $: parseHtml(served), headers: { 'content-type': 'text/html', ...headers }, statusCode: 200, responseTime: 100 });
  if (rendered !== undefined) Object.assign(context, { renderedHtml: rendered, rendered$: parseHtml(rendered), ...browser });
  const selection = new RuleSelection({ categories: [getRuleById(ruleId)!.category], enableRules: ['*'], disableRules: [], ruleOptions: {} });
  let found: RuleResult | undefined;
  const runner = new RuleRunner(selection, {
    measureCwv: false,
    onCategoryStart: () => {},
    onCategoryComplete: () => {},
    onRuleComplete: (id, _, result) => {
      if (id === ruleId) found = result;
    },
  });
  // A rule that asks the crawl for the link it misses answers in the second phase
  const left = new Set<string>();
  await runner.runCategories(context, { kind: 'page', left, onComputed: () => {} });
  if (!found) await runner.runCategories(context, { kind: 'site', left });
  return found!;
}

const PRIVACY = '<a href="/privacy-policy">Privacy policy</a>';
const FOOTER = `<footer>${PRIVACY}<a href="/about">About us</a><a href="/contact">Contact</a><a href="https://facebook.com/lamps">f</a><a href="https://instagram.com/lamps">i</a><a href="https://linkedin.com/company/lamps">l</a></footer>`;

describe('what a script puts on the page', () => {
  it.each<[string, string, string]>([
    ['eeat-privacy-policy', page(TEXT), page(TEXT + FOOTER)],
    ['eeat-about-page', page(TEXT), page(TEXT + FOOTER)],
    ['eeat-contact-page', page(TEXT), page(TEXT + FOOTER)],
    ['social-profiles', page(TEXT), page(TEXT + FOOTER)],
    ['links-internal-present', page(TEXT), page(NAV + TEXT)],
    ['links-dead-end-pages', page(TEXT), page(NAV + TEXT)],
    ['i18n-lang-attribute', page(TEXT, { html: '' }), page(TEXT)],
    ['content-heading-hierarchy', page(`<main><h3>Desk lamps</h3>${TEXT}</main>`), page(`<main><h1>Lamps</h1>${TEXT}</main>`)],
    ['content-hidden-text', page(`<div style="display:none">${TEXT}</div><p>Loading</p>`), page(`<div>${TEXT}</div><p>Loading</p>`)],
    ['images-alt-present', page(`${TEXT}<img src="/a.jpg" width="400" height="300">`), page(`${TEXT}<img src="/a.jpg" alt="A blue desk lamp" width="400" height="300">`)],
    ['images-alt-quality', page(`${TEXT}<img src="/a.jpg" alt="image" width="400" height="300">`), page(`${TEXT}<img src="/a.jpg" alt="A blue desk lamp" width="400" height="300">`)],
    ['images-figure-captions', page(`${TEXT}<figure><img src="/a.jpg" alt=""></figure>`), page(`${TEXT}<figure><img src="/a.jpg" alt="A blue desk lamp"></figure>`)],
    ['a11y-main-landmark', page(TEXT), page(`<main>${TEXT}</main>`)],
    ['a11y-landmark-regions', page(TEXT), page(`<header>Lamps</header>${NAV}<main>${TEXT}</main>${FOOTER}`)],
    ['a11y-aria-labels', page(`${TEXT}<a href="/cart"><svg></svg></a>`), page(`${TEXT}<a href="/cart" aria-label="Cart"><svg></svg></a>`)],
    ['a11y-form-labels', page(`${TEXT}<form><input type="text"></form>`), page(`${TEXT}<form><input type="text" aria-label="Your name"></form>`)],
    ['a11y-link-text', page(`${TEXT}<a href="/lamps">click here</a>`), page(`${TEXT}<a href="/lamps">All desk lamps</a>`)],
    ['a11y-table-caption', page(`${TEXT}<table><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue</td><td>20</td></tr></table>`), page(`${TEXT}<table><caption>Prices</caption><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue</td><td>20</td></tr></table>`)],
  ])('is no longer missing: %s', async (ruleId, served, rendered) => {
    const without = await audit(ruleId, served);
    expect(['warn', 'fail']).toContain(without.status);
    // The same finding when the browser shows the same page
    const { details: _, ...same } = await audit(ruleId, served, served);
    expect(without).toMatchObject(same);
    expect(await audit(ruleId, served, rendered)).toMatchObject({
      status: 'pass',
      message: expect.stringMatching(/^Once JavaScript has run: /),
      details: { servedHtml: { status: without.status, message: without.message } },
    });
  });

  it('passes a skip link a script added', async () => {
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/lamps/${i}">Lamp ${i}</a>`).join('');
    const body = `<header><nav>${links}</nav></header><main id="content"><h1>Lamps</h1>${TEXT}</main>`;
    expect(['warn', 'fail']).toContain((await audit('a11y-skip-link', page(body), page(body))).status);
    expect((await audit('a11y-skip-link', page(body), page(`<a href="#content">Skip to content</a>${body}`))).status).toBe('pass');
  });
});

describe('structured data only a script writes', () => {
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: ['Lamps', 'Desk'].map((name, i) => ({ '@type': 'ListItem', position: i + 1, name, item: `https://shop.test/${name}` })) };
  const withData = page(TEXT, { head: `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>` });

  it.each(['schema-present', 'schema-breadcrumb'])('still warns, and says where it is: %s', async (ruleId) => {
    const result = await audit(ruleId, page(TEXT), withData);
    expect(result).toMatchObject({ status: 'warn', message: expect.stringMatching(/^Only once JavaScript has run: .+ The HTML the server sends: /), details: { onlyWithJavaScript: true } });
    expect((await audit(ruleId, page(TEXT), page(TEXT))).message).not.toMatch(/JavaScript/);
    expect((await audit(ruleId, withData, withData)).status).toBe('pass');
  });
});

describe('a render that proves nothing', () => {
  const privacy = (rendered: string, served = page(TEXT), headers?: Record<string, string>) => audit('eeat-privacy-policy', served, rendered, headers);

  it('is one where only the cookie dialog holds the link', async () => {
    const dialog = `<div id="cookie-banner"><p>We use cookies.</p>${PRIVACY}</div>`;
    expect(await privacy(page(TEXT + dialog))).toMatchObject({ status: 'warn', message: expect.stringMatching(/^No link on this page has a name this check knows for a privacy policy/) });
    expect((await privacy(page(TEXT + dialog + FOOTER))).status).toBe('pass');
  });

  it('is one where only the notice of a captcha links a policy', async () => {
    const notice = '<footer><p>Protected by a captcha: <a href="https://policies.google.com/privacy">Privacy</a></p></footer>';
    expect((await privacy(page(TEXT + notice))).status).toBe('warn');
  });

  it.each(['aria-hidden="true"', 'inert'])('is one with the page behind an open dialog: %s', async (attribute) => {
    const image = `${TEXT}<img src="/a.jpg" width="400" height="300">`;
    const rendered = page(`<div ${attribute}>${image}</div><div role="dialog"><p>Choose your country</p></div>`);
    expect((await audit('images-alt-present', page(image), rendered)).status).toBe('fail');
  });

  it.each([
    ['hidden', 'class="answer" hidden'],
    ['display: none', 'class="answer" style="height: 0px; display: none;"'],
    ['aria-hidden', 'class="answer closed" aria-hidden="true"'],
    ['a class name', 'class="answer hidden"'],
  ])('is one where a script only closed the part with the fault: %s', async (_, closed) => {
    const menus = (attributes: string) =>
      page(`<nav aria-label="Main"><a href="/a">Lamps</a></nav><main>${TEXT}<div class="answer" hidden><p>Closed from the start</p></div><div ${attributes}><p>For prices, <a href="/prices">click here</a>.</p></div></main>`);
    expect((await audit('a11y-link-text', menus('class="answer"'), menus(closed))).status).toBe('warn');
  });

  it('is one where a script only made the part with the fault invisible', async () => {
    const menus = (attributes: string) =>
      page(`<header><nav aria-label="Main"><a href="/a">Lamps</a></nav></header><main>${TEXT}<div class="menu"${attributes}><nav><a href="/b">Desk lamps</a></nav></div></main><footer>Lamps</footer>`);
    expect((await audit('a11y-landmark-regions', menus(''), menus(' style="visibility: hidden"'))).status).toBe('warn');
  });

  it('counts where the part was closed in the served HTML too', async () => {
    const closed = '<div class="answer" hidden><a href="/prices">click here</a></div>';
    const link = (text: string) => page(`${TEXT}<p>For prices, <a href="/prices">${text}</a>.</p>${closed}`);
    expect((await audit('a11y-link-text', link('click here'), link('see the price list'))).status).toBe('pass');
  });

  it.each([
    ['of a consent service', '<div class="osano-cm-window"><div class="osano-cm-dialog">'],
    ['of another one', '<div id="didomi-host"><div class="didomi-popup-backdrop">'],
    ['in Turkish', '<div class="cerez-uyarisi"><div>'],
    ['without a telling name', '<div class="box" role="dialog"><div>'],
    ['in a region', '<div class="box" role="region"><div>'],
  ])('is one where only a consent window holds the link: %s', async (_, open) => {
    const dialog = `${open}<p>We use cookies.</p>${PRIVACY}<button>Accept</button></div></div>`;
    expect((await privacy(page(TEXT + dialog))).status).toBe('warn');
  });

  it('is one where only a newsletter window holds the link, and counts where the served page has that window', async () => {
    const dialog = (link: string) => `<div id="join" role="dialog"><p>Join us.</p>${link}</div>`;
    expect((await privacy(page(TEXT + dialog(PRIVACY)))).status).toBe('warn');
    expect((await privacy(page(TEXT + dialog(PRIVACY)), page(TEXT + dialog('')))).status).toBe('pass');
  });

  describe('for a name a script gave to many alike', () => {
    const links = (name: (i: number) => string) => page(TEXT + [1, 2, 3, 4].map((i) => `<a href="/lamps/${i}-${['blue', 'red', 'green', 'grey'][i - 1]}"${name(i)}><svg></svg></a>`).join(''));
    const tables = (name: (i: number) => string) =>
      page(TEXT + [1, 2].map((i) => `<table${name(i)}><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue ${i}</td><td>20</td></tr></table>`).join(''));

    it('leaves the warning', async () => {
      expect((await audit('a11y-aria-labels', links(() => ''), links(() => ' aria-label="(link is external)"'))).status).toBe('warn');
      expect((await audit('a11y-aria-labels', links(() => ''), links(() => ' title="(opens in a new window)"'))).status).toBe('warn');
      expect((await audit('a11y-table-caption', tables(() => ''), tables(() => ' aria-label="Data grid"'))).status).toBe('warn');
    });

    it('takes a name that tells them apart, or says what they lead to', async () => {
      expect((await audit('a11y-aria-labels', links(() => ''), links((i) => ` aria-label="Offer ${i}"`))).status).toBe('pass');
      expect((await audit('a11y-aria-labels', links(() => ''), links(() => ' aria-label="All lamps"'))).status).toBe('pass');
      expect((await audit('a11y-table-caption', tables(() => ''), tables((i) => ` aria-label="Table ${i}"`))).status).toBe('pass');
    });

    it('leaves the warning where the one name says how a link opens, or only that an image is one', async () => {
      const link = (name: string) => page(`${TEXT}<a href="/basket"${name}><svg></svg></a>`);
      expect((await audit('a11y-aria-labels', link(''), link(' aria-label="Opens in a new tab"'))).status).toBe('warn');
      const image = (alt: string) => page(`${TEXT}<img src="/a.jpg" width="400" height="300"${alt}>`);
      expect((await audit('images-alt-present', image(''), image(' alt="Image 1"'))).status).toBe('fail');
    });

    it('takes the same alt text on images of what the page or their card is about', async () => {
      const images = (alt: string, around = (image: string) => image) =>
        page(`<h1>Lighthouse holidays</h1>${TEXT}${[1, 2].map((i) => around(`<img src="/${i}.jpg" width="400" height="300"${alt}>`)).join('')}`);
      expect((await audit('images-alt-present', images(''), images(' alt="Lighthouse holidays"'))).status).toBe('pass');
      const card = (image: string) => `<article>${image}<p>Folding bench</p></article>`;
      expect((await audit('images-alt-present', images('', card), images(' alt="Folding bench"', card))).status).toBe('pass');
      expect((await audit('images-alt-present', images(''), images(' alt="Media asset"'))).status).toBe('fail');
    });

    it('takes the same name on links to one address', async () => {
      const cart = (name: string) => page(`${TEXT}${`<a href="/basket"${name}><svg></svg></a>`.repeat(2)}`);
      expect((await audit('a11y-aria-labels', cart(''), cart(' aria-label="Cart"'))).status).toBe('pass');
    });
  });

  describe('of a page that says little', () => {
    const served = page('<main><h1>Orders</h1><a href="/cart"><svg></svg></a></main>');
    const named = (body: string, options = {}) => page(`${body}<a href="/cart">Cart</a>`, options);
    const read = (rendered: string, browser: Partial<AuditContext> = {}, first = served) => audit('a11y-aria-labels', first, rendered, {}, browser);

    it('counts where it is that page', async () => {
      expect((await read(named('<main><h1>Orders</h1></main>'))).status).toBe('pass');
      const url = 'https://shop.test/lamps/desk/blue';
      expect((await read(named('<main><h1>Orders</h1></main>'), { renderedUrl: `${url}#top`, renderedStatus: 200 })).status).toBe('pass');
      expect((await read(named('<main><h1>Orders</h1></main>', { head: `<link rel="canonical" href="${url}">` }))).status).toBe('pass');
    });

    it.each(['Something went wrong. Please try again later.', 'Application error: a client-side exception has occurred', '503 Service Unavailable', 'Access denied', 'Verify you are human', 'Bir hata oluştu.'])(
      'does not where it is an error or a check: %s',
      async (text) => {
        expect((await read(named(`<h1>${text.split('.')[0]}</h1>\n<p>${text}</p>\n`))).status).toBe('warn');
      }
    );

    it('counts where the served page says the same', async () => {
      const body = (link: string) => page(`<main><h1>Orders</h1><p>What to do when it says access denied.</p>\n${link}</main>`);
      expect((await read(body('<a href="/cart">Cart</a>'), {}, body('<a href="/cart"><svg></svg></a>'))).status).toBe('pass');
    });

    it('does not where the browser ended elsewhere', async () => {
      const same = named('<main><h1>Orders</h1></main>');
      expect((await read(same, { renderedUrl: 'https://shop.test/login' })).status).toBe('warn');
      expect((await read(same, { renderedStatus: 503 })).status).toBe('warn');
      expect((await read(named('<main><h1>Orders</h1></main>', { head: '<link rel="canonical" href="/login">' }))).status).toBe('warn');
      expect((await read(named('<main><h1>Sign in</h1></main>'))).status).toBe('warn');
    });
  });

  it('is one a paragraph of the page is missing from', async () => {
    const closing = '<p>The last of our lamps were sent to a small hotel on the coast, where they still light the stairs every evening.</p>';
    const rendered = page(`${TEXT}<a href="/cart">Cart</a>`);
    expect((await audit('a11y-aria-labels', page(`${TEXT}${closing}<a href="/cart"><svg></svg></a>`), rendered)).status).toBe('warn');
    expect((await audit('a11y-aria-labels', page(`${TEXT}<div hidden>${closing}</div><p>Loading</p><a href="/cart"><svg></svg></a>`), rendered)).status).toBe('pass');
    // Text came and one notice went: nothing says that the page is half there
    const more = page(`${TEXT}${'<h2>A lamp for every room of the house, and one for the garden</h2>'.repeat(5)}<a href="/cart">Cart</a>`);
    expect((await audit('a11y-aria-labels', page(`${TEXT}${closing}<a href="/cart"><svg></svg></a>`), more)).status).toBe('pass');
  });

  it.each([
    ['its classes all changed', '<div class="panel">', '<div class="x1 closed" style="display: none">'],
    ['it has no class', '<div>', '<div hidden>'],
    ['it was put around the page', '<div class="panel">', '<div aria-hidden="true"><div class="panel">'],
  ])('is one where the closed part cannot be told by its name: %s', async (_, open, closed) => {
    const fault = `${TEXT}<a href="/cart"><svg></svg></a></div>`;
    const dialog = `<div role="dialog"><p>${'Choose your country. '.repeat(60)}</p></div>`;
    const served = page(`<main>${TEXT}${open}${fault}</main>`);
    expect((await audit('a11y-aria-labels', served, page(`<main>${TEXT}${closed}${fault}</main>${dialog}`))).status).toBe('warn');
  });

  it('is one behind a dialog that says as much as the page', async () => {
    const field = `${TEXT}<form><input type="text"></form>`;
    const dialog = `<div role="dialog"><p>${'Choose your country. '.repeat(60)}</p></div>`;
    expect((await audit('a11y-form-labels', page(field), page(`<div aria-hidden="true">${field}</div>${dialog}`))).status).toBe('fail');
  });

  it('is one with less than half of the text, though no paragraph is missing', async () => {
    const list = `<ul>${'<li>A lamp made by hand</li>'.repeat(60)}</ul>`;
    const link = (name: string) => `<p>All lamps</p><a href="/cart">${name}</a>`;
    expect((await audit('a11y-aria-labels', page(list + link('<svg></svg>')), page(link('Cart')))).status).toBe('warn');
    expect((await audit('a11y-aria-labels', page(list + link('<svg></svg>')), page(list + link('Cart')))).status).toBe('pass');
  });

  it('is one where a closed part holds a fault that has no address', async () => {
    const part = (attributes: string) => `<main>${TEXT}<div class="panel"${attributes}><form><input type="text"></form></div></main>`;
    expect((await audit('a11y-form-labels', page(part('')), page(part(' style="display:none"')))).status).toBe('fail');
  });

  it('counts the page a script put into a dialog, and a name the served page has', async () => {
    const app = `<div role="dialog" id="app"><main>${TEXT}${PRIVACY}</main></div>`;
    expect((await audit('eeat-privacy-policy', page(TEXT), page(app))).status).toBe('pass');
    const table = (name: string, i: number) => `<table${name}><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue ${i}</td><td>20</td></tr></table>`;
    const grid = ' aria-label="Data grid"';
    expect((await audit('a11y-table-caption', page(TEXT + table(grid, 1) + table('', 2)), page(TEXT + table(grid, 1) + table(grid, 2)))).status).toBe('pass');
  });

  it('has figures read from the browser', async () => {
    const figure = (alt: string) => page(`${TEXT}<figure><img src="/a.jpg" alt="${alt}"></figure>`);
    expect((await audit('images-figure-captions', figure(''), figure('A blue desk lamp'))).status).toBe('pass');
    expect((await audit('images-figure-captions', figure(''), figure(''))).status).toBe('warn');
    expect((await audit('images-figure-captions', figure(''))).status).toBe('warn');
    const captioned = page(`${TEXT}<figure><img src="/a.jpg" alt=""><figcaption>A blue desk lamp</figcaption></figure>`);
    expect((await audit('images-figure-captions', figure(''), captioned)).status).toBe('pass');
  });

  it('reads a page of 6,000 closed parts in one walk', async () => {
    const items = (attributes: string) => page(`<main>${TEXT}${Array.from({ length: 6000 }, (_, i) => `<div class="item item-${i}"${attributes}><a class="k${i}" href="/p${i}">Item ${i}</a></div>`).join('')}<a href="/cart"><svg></svg></a></main>`);
    const started = performance.now();
    await audit('a11y-aria-labels', items(''), items(' style="display:none"').replace('<svg></svg>', 'Cart'));
    const closed = performance.now() - started;
    const again = performance.now();
    await audit('a11y-aria-labels', items(''), items('').replace('<svg></svg>', 'Cart'));
    expect(closed).toBeLessThan((performance.now() - again) * 5 + 1000);
  }, 120_000);

  it('is one that only seems to need no skip link', async () => {
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/lamps/${i}">Lamp ${i}</a>`).join('');
    const result = await audit('a11y-skip-link', page(`<nav>${links}</nav><main>${TEXT}</main>`), page(`<main>${TEXT}</main>`));
    expect(result.status).toBe('warn');
  });

  it('is one with a new fault in the cookie dialog', async () => {
    const served = page(`${TEXT}<a href="/cart"><svg></svg></a>`);
    const dialog = '<div id="cookie-banner"><a href="/cookies"><svg></svg></a></div>';
    expect((await audit('a11y-aria-labels', served, page(TEXT + dialog))).status).toBe('warn');
  });

  it.each<[string, string, string?, Record<string, string>?]>([
    ['empty', page('<a href="/privacy-policy"></a>'), page('<div id="app"></div>')],
    ['less than half of the page', page(`<p>Lamps</p>${FOOTER}`)],
    ['the page a slow refresh leads to', page(TEXT + FOOTER), page(TEXT, { head: '<meta http-equiv="refresh" content="5; url=/other">' })],
    ['an error', page(`<h1>Page not found</h1>${FOOTER}`), page('<p>Lamps</p>')],
    ['the page a refresh leads to', page(TEXT + FOOTER), page(TEXT, { head: '<meta http-equiv="refresh" content="0; url=/other">' })],
    ['the page a script leads to', page(TEXT + FOOTER), page(`${TEXT}<script>window.location.href = '/other';</script>`)],
  ])('is %s', async (_, rendered, served, headers) => {
    expect((await privacy(rendered, served, headers)).status).not.toBe('pass');
  });
});

it('asks no other rule again: what the server sends is what they judge', async () => {
  const image = (attributes: string) => page(`${TEXT}<img src="/a.jpg" alt="A lamp" ${attributes}>`);
  const served = await audit('images-dimensions', image(''));
  expect(served.status).not.toBe('pass');
  expect(await audit('images-dimensions', image(''), image('width="400" height="300"'))).toEqual(served);
});
