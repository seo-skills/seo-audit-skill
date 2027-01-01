/** Answers that are no page of the site, and pages that only look like one */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createAuditContext } from '../crawler/fetcher.js';
import { runRules } from '../testing/run-rules.js';
import type { AuditContext } from '../types.js';
import { noPage } from './no-page.js';
import { saysNoPage } from './no-page-messages.js';

const URL_ = 'https://shop.test/Blue_Packages';
const TEXT = `<p>${'Words of a page that anybody can read. '.repeat(20)}</p>`;
/** Each asks for something else of a page: a canonical, a charset, a place for the title, a link, a name */
const ASK = ['core-canonical-present', 'core-h1-present', 'htmlval-missing-charset', 'htmlval-missing-doctype', 'links-dead-end-pages', 'links-internal-present', 'url-uppercase', 'url-underscores', 'url-slug-keywords'];

function read(html: string, more: Partial<AuditContext> = {}): AuditContext {
  const page = createAuditContext(more.url ?? URL_, { html, $: cheerio.load(html), headers: more.headers ?? {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]);
  return { ...page, ...more };
}

const meta = (content: string, body = TEXT) => `<html><head><meta http-equiv="refresh" content="${content}"></head><body>${body}</body></html>`;
const script = (code: string, body = '', head = '') => `<html><head>${head}<script>${code}</script></head><body>${body}</body></html>`;
const PASSWORD = '<form action="/s"><input type="password" name="p"></form>';
const EMAIL = '<form action="/s"><input type="email" name="email"></form>';
const LED = { finalUrl: 'https://shop.test/login' };
const ERROR = `<html><head><title>Page not found | Shop</title></head><body><h1>Page not found</h1><p>Sorry, we could not find it.</p></body></html>`;

it('knows the sentence by its end too: a check may begin one of its own in the same way', () => {
  expect(saysNoPage('Not judged: the URL answered 200, and no title was asked for')).toBe(false);
  expect(saysNoPage('Not judged: the page answered 200 but shows an error ("x"), and so on')).toBe(false);
});

describe('an answer that is no page', () => {
  it.each<[string, string, Partial<AuditContext>, string, string]>([
    ['the body of a redirect', `<html><body>${TEXT}</body></html>`, { statusCode: 308 }, 'redirect', '308'],
    ['a redirect without a body', '', { statusCode: 302 }, 'redirect', '302'],
    ['a meta refresh of no delay', meta('0; url=/community/packages'), {}, 'sends-on', '/community/packages'],
    ['a Refresh header of no delay', '', { headers: { refresh: '0; url=https://social.test/login' } }, 'sends-on', 'https://social.test/login'],
    ['a script alone that changes the address', script("location.replace('/new')"), {}, 'sends-on', 'redirect-javascript'],
    ['an RSS feed', '\uFEFF<?xml version="1.0"?>\n<!-- made by hand -->\n<rss version="2.0"><channel><title>News</title></channel></rss>', {}, 'feed', 'feed'],
    ['an Atom feed', `<feed xmlns="http://www.w3.org/2005/Atom"><title>News</title><summary>${TEXT}</summary></feed>`, {}, 'feed', 'feed'],
    ['a sitemap', '<?xml version="1.0"?><urlset><url><loc>https://shop.test/</loc></url></urlset>', {}, 'feed', 'XML'],
    ['a list of sitemaps', '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://shop.test/a.xml</loc></sitemap></sitemapindex>', {}, 'feed', 'XML'],
    ['a list of feeds', '<opml version="2.0"><body><outline text="News"/></body></opml>', {}, 'feed', 'XML'],
    ['a sign-in form in place of the page', `<html><body>${PASSWORD}${TEXT}</body></html>`, { finalUrl: 'https://shop.test/account/login?next=/packages' }, 'sign-in', 'sign-in form'],
    ['a sign-in form of the own elements of a site', `<html><body><x-form><x-input type="password"></x-input></x-form>${TEXT}</body></html>`, LED, 'sign-in', 'sign-in form'],
    ['a sign-in form that asks for the email first', `<html><head><title>Shop Club: Sign in</title></head><body>${EMAIL}${TEXT}</body></html>`, LED, 'sign-in', 'sign-in form'],
    ['a sign-in form whose H1 goes on', `<html><body><h1>Sign in to your account</h1>${EMAIL}${TEXT}</body></html>`, LED, 'sign-in', 'sign-in form'],
    ['a sign-in form in capitals of another language', `<html><body><h1>GİRİŞ YAP</h1>${EMAIL}${TEXT}</body></html>`, LED, 'sign-in', 'sign-in form'],
    ['a sign-in form that a script draws', `<html><body><div id="root"></div>${TEXT}</body></html>`, { ...LED, rendered$: cheerio.load(PASSWORD) }, 'sign-in', 'sign-in form'],
    ['an error shown with status 200', ERROR, {}, 'error-screen', 'technical-soft-404 reports'],
    ['the file that proves who owns the site', 'google-site-verification: google72a.html', {}, 'ownership-file', 'who owns the site'],
  ])('%s is asked for nothing a page has', async (_what, html, more, kind, says) => {
    const context = read(html, more);
    expect(noPage(context)?.kind).toBe(kind);
    expect(saysNoPage(noPage(context)!.message)).toBe(true);
    const results = await runRules(context, ASK);
    // A visitor meets these two, in the character set and the layout the document asks for
    const asked = ['sign-in', 'error-screen'].includes(kind) ? ASK.filter((id) => !id.startsWith('htmlval-')) : ASK;
    for (const id of asked) expect(results[id], id).toMatchObject({ status: 'not-measured', reason: 'not-applicable', weight: 0, message: expect.stringContaining(says) });
  });

  it.each<[string, string, Partial<AuditContext>]>([
    ['a refresh after five seconds', meta('5; url=/community/packages'), {}],
    ['a refresh header after five seconds', `<html><body>${TEXT}</body></html>`, { headers: { refresh: '5; url=/new' } }],
    ['a page that reloads itself', meta('0'), {}],
    ['a refresh for those without scripts', `<html><head><noscript><meta http-equiv="refresh" content="0; url=/plain"></noscript></head><body>${TEXT}</body></html>`, {}],
    ['a page without links', `<html><body>${TEXT}</body></html>`, {}],
    ['a page about feeds', `<html><body>${TEXT}<code>&lt;rss&gt;</code><pre><rss></rss></pre></body></html>`, {}],
    ['a page with an XML declaration', `<?xml version="1.0"?><html><body>${TEXT}</body></html>`, {}],
    ['a sign-in page itself', `<html><body>${TEXT}</body></html>`, { url: 'https://shop.test/Blue_Packages/login' }],
    ['an introduction at an address that also means sign-in', `<html><body><h1>Giriş</h1>${TEXT}</body></html>`, { finalUrl: 'https://shop.test/books/giris' }],
    ['such a page with a newsletter form', `<html><body><h1>Giriş</h1>${TEXT}${EMAIL}</body></html>`, { finalUrl: 'https://shop.test/books/giris' }],
    ...['<header>*</header>', '<div role="dialog">*</div>', '<div hidden>*</div>', '<footer>*</footer>'].map(
      (box): [string, string, Partial<AuditContext>] => [`such a page with the sign-in box of every page in ${box}`, `<html><body>${box.replace('*', PASSWORD)}<h1>Giriş</h1>${TEXT}</body></html>`, { finalUrl: 'https://shop.test/books/giris' }]
    ),
    ['a page called sign-in with no form on it', `<html><head><title>Sign in</title></head><body>${TEXT}</body></html>`, LED],
    ['a page that redirects to another page', `<html><body>${TEXT}</body></html>`, { finalUrl: 'https://shop.test/All_Packages' }],
    ['a page with a script that changes the address', script("location.replace('/new')", TEXT), {}],
    ['an empty page whose script of a file may draw it', script("location.replace('/new')", '', '<script src="/app.js"></script>'), {}],
    ['an empty page that waits for a click', script("document.onclick = function () { location.href = '/new'; }"), {}],
    ...['<img src="/a.png" alt="Lamp">', '<svg><path d="M0 0"/></svg>', '<canvas></canvas>', '<video src="/a.mp4"></video>', '<iframe src="/map"></iframe>', '<form action="/s"><input name="q"></form>'].map(
      (shown): [string, string, Partial<AuditContext>] => [`a page without words that shows ${shown}`, script("location.replace('/new')", shown), {}]
    ),
    ['an empty application', script("location.replace('/new')", '<div id="root"></div>'), {}],
    ['an article about the error', `<html><head><title>404 Not Found: How to Fix It</title></head><body><h1>404 Not Found: How to Fix It</h1>${TEXT}</body></html>`, {}],
  ])('%s is still judged', async (_what, html, more) => {
    const context = read(html, more);
    expect(noPage(context)).toBeNull();
    const results = await runRules(context, ASK);
    expect(results['core-canonical-present'].status).toBe('fail');
    expect(results['url-uppercase'].status).toBe('warn');
    for (const id of ['links-dead-end-pages', 'links-internal-present']) expect(['warn', 'not-measured']).toContain(results[id].status);
  });

  it('is still reported by the rules about the answer', async () => {
    const speaking = async (context: AuditContext, id: string) => (await runRules(context, [id]))[id].status;
    expect(await speaking(read(ERROR), 'technical-soft-404')).toBe('fail');
    expect(await speaking(read(ERROR, { url: 'http://shop.test/x' }), 'security-https')).toBe('fail');
    expect(await speaking(read(ERROR), 'security-hsts')).toBe('fail');
    expect(await speaking(read(ERROR.replace('<p>', '<a href="http://shop.test/a b ">x</a><a href="tel:">y</a><p>')), 'links-tel-mailto')).toBe('warn');
    expect(await speaking(read(meta('0; url=/new')), 'redirect-meta-refresh')).toBe('warn');
    expect(await speaking(read(script("location.replace('/new')")), 'redirect-javascript')).toBe('warn');
    expect(await speaking(read(ERROR.replace('<title>', '<meta name="robots" content="noindex"><title>')), 'core-robots-meta')).toBe('warn');
  });

  const FORM = `<form method="get" action="/s"><input type="email" name="email"><input type="password" name="password"><button></button></form>`;
  it.each<[string, AuditContext]>([
    ['a sign-in form in place of the page', read(`<html><body>${FORM}${TEXT}</body></html>`, { finalUrl: 'https://shop.test/account/login' })],
    ['an error shown with status 200', read(ERROR.replace('<p>', `${FORM}<p>`))],
  ])('%s is a screen that somebody uses: what fails there is said, what search asks is not', async (_what, context) => {
    const spoken = { 'technical-form-get-method': 'warn', 'a11y-form-labels': 'fail', 'a11y-button-name': 'warn', 'htmlval-missing-doctype': 'fail', 'core-viewport-present': 'fail' };
    const silent = ['core-title-present', 'core-canonical-present', 'content-word-count', 'schema-present', 'social-og-title', 'eeat-privacy-policy', 'legal-cookie-consent'];
    const results = await runRules(context, [...Object.keys(spoken), ...silent]);
    for (const [id, status] of Object.entries(spoken)) expect(results[id].status, id).toBe(status);
    for (const id of silent) expect(results[id], id).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('marks an advisory rule as one, and names no password', async () => {
    const context = read('', { statusCode: 302 });
    expect((await runRules(context, ['core-title-present', 'core-title-length']))['core-title-length'].advisory).toBe(true);
    const secret = read('', { headers: { refresh: '0; url=https://me:hunter2@shop.test/new' } });
    expect((await runRules(secret, ['core-h1-present']))['core-h1-present'].message).not.toContain('hunter2');
  });
});
