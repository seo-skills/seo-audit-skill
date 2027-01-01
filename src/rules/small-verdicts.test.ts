/**
 * Verdicts and messages that were wrong in a small way: a sentence about
 * something the page does not have, a count of the wrong things, one letter
 * charged twice. Beside each corrected case stands the fault the rule is
 * there for, so a correction that silenced the rule fails here too.
 */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createAuditContext } from '../crawler/fetcher.js';
import type { AuditContext, RuleResult, SiteContext, SitePageInfo } from '../types.js';
import { getRuleById } from './registry.js';
import './loader.js';

const HOME = 'https://example.com/';
const POST = 'https://example.com/blog/post';
type Extra = { url?: string; headers?: Record<string, string>; context?: Partial<AuditContext> };

async function run(ruleId: string, html: string, { url = HOME, headers = {}, context = {} }: Extra = {}): Promise<RuleResult> {
  const page = createAuditContext(url, { html, $: cheerio.load(html), headers, statusCode: 200, responseTime: 100 }, {});
  return await getRuleById(ruleId)!.run(Object.assign(page, context));
}

const doc = (body: string, head = '') => `<!doctype html><html lang="en"><head><title>Example page</title>${head}</head><body>${body}</body></html>`;

type Case = [rule: string, what: string, html: string, status: RuleResult['status'], message: RegExp, extra?: Extra];
const at = (path: string): Extra => ({ url: `https://example.com${path}` });
const csp = (value: string): Extra => ({ headers: { 'content-security-policy': value } });
const LOCKED = "object-src 'none'; base-uri 'none'";
const robots = (text: string): Extra => ({ url: POST, context: { robotsTxtContent: text } });
const IMAGE = doc('<img src="/images/a.jpg" alt="A">');

const cases = (list: Case[]) =>
  it.each(list)('%s: %s', async (rule, _what, html, status, message, extra) => {
    const result = await run(rule, html, extra);
    expect(result.message).toMatch(message);
    expect(result.status).toBe(status);
  });

describe('addresses', () => {
  it('url-stop-words reads an acronym as one word', async () => {
    const words = async (path: string) => (await run('url-stop-words', doc(''), at(path))).details!.words;
    expect(await words('/docs/Define_terms_with_HTML')).toEqual(['docs', 'define', 'terms', 'with', 'html']);
    expect(await words('/HTMLElement/innerText')).toEqual(['html', 'element', 'inner', 'text']);
  });
  cases([
    ['url-stop-words', 'IT and WHO in a path of mixed case', doc(''), 'pass', /1 stop word\b/, at('/Guides/IT-for-WHO-offices')],
    ['url-stop-words', 'a slug made of stop words', doc(''), 'warn', /this, is, not, the/, at('/this-is-not-the-end')],
    ['technical-url-structure', 'an uppercase letter, which url-uppercase reports', doc(''), 'pass', /best practices/, at('/Guides')],
    ['url-uppercase', 'an uppercase letter', doc(''), 'warn', /1 uppercase/, at('/Guides')],
    ['technical-url-structure', 'an underscore', doc(''), 'fail', /^URL has structural issues: URL contains underscores \(use hyphens instead\)$/, at('/My_guides')],
    ['technical-url-structure', 'a server-side extension', doc(''), 'warn', /extension/, at('/Page.php')],
  ]);
});

describe('fonts', () => {
  const preload = '<link rel="preload" as="font" href="/a.woff2">';
  const google = (query: string) => `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter${query}">`;
  cases([
    ['perf-font-loading', 'a preloaded font and no Google Fonts', doc('', preload), 'pass', /^Font loading is optimized \(1 preloaded\)$/],
    ['perf-font-loading', 'preconnects beside a stylesheet with display=swap', doc('', `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>${google('&display=swap')}`), 'pass', /display set on Google Fonts/],
    ['perf-font-loading', 'display=optional', doc('', google('&display=optional')), 'pass', /optimized/],
    ['perf-font-loading', 'a Google Fonts stylesheet without display', doc('', google('')), 'warn', /1 Google Fonts URL missing display/],
  ]);
});

describe('security', () => {
  const hsts = (value: string, url: string): Extra => ({ url, headers: { 'strict-transport-security': value } });
  const ONLY_SUB = 'max-age=31536000; includeSubDomains';
  cases([
    ['security-password-http', 'no password field over HTTPS', doc('<p>Hi</p>'), 'pass', /^No password input fields found on this HTTPS page$/],
    ['security-password-http', 'a password field over HTTPS', doc('<input type="password">'), 'pass', /its 1 password input are served over HTTPS/],
    ['security-password-http', 'a password field over HTTP', doc('<input type="password">'), 'fail', /plaintext/, { url: 'http://example.com/' }],
    ['security-brand-impersonation', 'no brand sign-in', doc('<a href="/">Home</a>'), 'pass', /^No brand sign-in links on this page$/],
    ['security-brand-impersonation', 'one on its own host', doc('<a href="/auth/google">Sign in with Google</a>'), 'pass', /^1 brand sign-in control points at/],
    ['security-brand-impersonation', 'one on another host', doc('<a href="https://evil.example.net/">Sign in with Google</a>'), 'warn', /unexpected host/],
    ['security-csp', 'one directive', doc(''), 'pass', /with 1 directive$/, { headers: { 'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY' } }],

    ['security-hsts-directives', 'a subdomain without preload', doc(''), 'pass', /preload is for a registered domain \(example\.com\)/, hsts(ONLY_SUB, 'https://www.example.com/')],
    ['security-hsts-directives', 'a registered domain without preload', doc(''), 'warn', /no preload/, hsts(ONLY_SUB, 'https://example.co.uk/')],
    ['security-hsts-directives', 'a subdomain without includeSubDomains', doc(''), 'warn', /no includeSubDomains$/, hsts('max-age=31536000', 'https://www.example.com/')],

    ['security-csp-xss', 'a list of hosts', doc(''), 'warn', /trusts scripts by address \(https:\/\/cdn\.example\.net\)/, csp(`script-src 'self' https://cdn.example.net; ${LOCKED}`)],
    ['security-csp-xss', 'hosts beside a nonce', doc(''), 'warn', /by address/, csp(`script-src 'nonce-abc' cdn.example.net; ${LOCKED}`)],
    ['security-csp-xss', "'self' alone", doc(''), 'pass', /meaningfully/, csp(`script-src 'self'; ${LOCKED}`)],
    ['security-csp-xss', "web.dev's strict policy, with fallbacks for old browsers", doc(''), 'pass', /meaningfully/, csp(`script-src 'nonce-abc' 'strict-dynamic' https: 'unsafe-inline'; ${LOCKED}`)],
    ['security-csp-xss', 'any https host', doc(''), 'fail', /any host/, csp(`script-src 'self' https:; ${LOCKED}`)],
  ]);
});

describe('links', () => {
  const link = (href: string) => doc(`<a href="${href}">x</a>`);
  cases([
    ['links-localhost', 'a public host on port 8080', link('https://ci.example.net:8080/job'), 'pass', /No localhost/],
    ['links-localhost', 'the site itself on a development port', link('https://www.example.com:3000/a'), 'fail', /1 localhost/],
    ['links-localhost', 'a machine of the private network', link('http://192.168.1.20:5173/'), 'fail', /1 localhost/],
    ['links-localhost', 'a container name', link('http://web:8000/'), 'fail', /1 localhost/],
    ['links-localhost', 'a site that is itself served on 8080', link('https://example.com:8080/b'), 'pass', /No localhost/, { url: 'https://example.com:8080/' }],

    ['a11y-identical-links-purpose', 'an element and a word', doc('<a href="/title-element">&lt;title&gt;</a><a href="/title">title</a>'), 'pass', /share/],
    ['a11y-identical-links-purpose', 'C, C++ and C#', doc('<a href="/c">C</a><a href="/cpp">C++</a><a href="/cs">C#</a>'), 'pass', /share/],
    ['a11y-identical-links-purpose', 'the same words, punctuated', doc('<a href="/a">Read more</a><a href="/b">Read more…</a><a href="/c">Read more &gt;</a><a href="/d">“Read more”</a>'), 'warn', /"read more" \(4 targets\)/i],
  ]);

  const external = (answers: Record<string, { status: number; verdict: string }>): Extra => ({
    context: {
      externalLinks: {
        enabled: true,
        results: new Map(Object.entries(answers).map(([url, answer]) => [url, { ...answer, finalUrl: url }])),
        notChecked: new Set(),
      } as unknown as AuditContext['externalLinks'],
    },
  });
  const two = doc('<a href="https://a.example.net/">A</a><a href="https://b.example.net/">B</a>');
  const OK = { status: 200, verdict: 'ok' };
  cases([
    ['links-external-valid', 'one of two links refused the check', two, 'pass', /^The 1 checked external link is reachable \(1 could not be verified\)$/, external({ 'https://a.example.net/': OK, 'https://b.example.net/': { status: 403, verdict: 'unverified' } })],
    ['links-external-valid', 'one of two links was not asked', two, 'not-measured', /1 not checked/, external({ 'https://a.example.net/': OK })],
    ['links-external-valid', 'both answered', two, 'pass', /^All 2 checked external links are reachable$/, external({ 'https://a.example.net/': OK, 'https://b.example.net/': OK })],
    ['links-external-valid', 'a broken one beside one not asked', two, 'warn', /1 broken/, external({ 'https://a.example.net/': { status: 404, verdict: 'broken' } })],
  ]);
});

describe('trust and authorship', () => {
  const privacy = async (body: string) => (await run('eeat-privacy-policy', doc(body))).status;
  const terms = async (body: string) => (await run('eeat-terms-of-service', doc(`<a href="/cart">Cart</a><span class="product-price">$5</span>${body}`))).status;
  it.each([
    ['<a href="/en-US/docs/Web/Privacy">Privacy</a>', 'warn'],
    ['<a href="/differential-privacy-explained">Noise</a>', 'warn'],
    ['<a href="/privacy">Privacy</a>', 'pass'],
    ['<a href="/legal/website-privacy.html">Data</a>', 'pass'],
    ['<a href="/index.php?page=privacy">Data</a>', 'pass'],
    ['<a href="https://privacy.example.com/">Data</a>', 'pass'],
    ['<footer><a href="/docs/privacy">Privacy</a></footer>', 'pass'],
  ])('eeat-privacy-policy: %s', async (body, status) => expect(await privacy(body)).toBe(status));
  it.each([
    ['<a href="/docs/Learn/Howto/Define_terms_with_HTML">Define terms</a>', 'warn'],
    ['<a href="/Define_terms_with_HTML">Define terms</a>', 'warn'],
    ['<a href="/midterms">Exams</a><a href="/tostadas">Lunch</a>', 'warn'],
    ['<a href="/terms">Terms</a>', 'pass'],
    ['<a href="/tos">Rules</a>', 'pass'],
    ['<a href="/terms-conditions">Rules</a>', 'pass'],
  ])('eeat-terms-of-service: %s', async (body, status) => expect(await terms(body)).toBe(status));

  cases([
    ['eeat-author-byline', 'a group credited in the text', doc('<p>This page was last modified on Mar 1 by <a href="/c">MDN contributors</a>.</p>'), 'pass', /1 signal/, { url: POST }],
    ['eeat-author-byline', 'contributors nobody is credited as', doc('<p>Maintained by many contributors.</p>', '<script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script>'), 'warn', /finds no author/, { url: POST }],
    ['eeat-editorial-policy', 'writing guidelines', doc('<a href="/docs/MDN/Writing_guidelines">Writing guidelines</a>'), 'pass', /policy page found/, { url: POST }],
    ['eeat-editorial-policy', 'an article about writing', doc('<a href="/writing-tips">Writing tips</a>', '<script type="application/ld+json">{"@type":"BlogPosting","publisher":{"@type":"NewsMediaOrganization","name":"The Example"}}</script>'), 'warn', /knows for an editorial policy/, { url: POST }],
    ['eeat-trust-signals', 'words that only contain a trust word', doc('<label class="remember-me">Keep me</label><div class="preview wordpress compressed">x</div>'), 'pass', /No trust signals/],
    ['eeat-trust-signals', 'member logos and a camel-case review', doc('<div class="member-logos">x</div><div class="customerReviews">y</div>'), 'pass', /reviews, professional/],
  ]);
});

describe('crawling', () => {
  cases([
    ['crawl-blocked-images', "blocked for SEOmator's own group only", IMAGE, 'pass', /No images are/, robots('User-agent: SEOmatorBot\nDisallow: /images/\n\nUser-agent: *\nAllow: /')],
    ['crawl-blocked-images', 'blocked for Googlebot', IMAGE, 'fail', /Googlebot-Image/, robots('User-agent: Googlebot\nDisallow: /images/')],
    ['crawl-blocked-images', 'blocked for Googlebot, allowed for its image crawler', IMAGE, 'pass', /No images are/, robots('User-agent: Googlebot\nDisallow: /images/\n\nUser-agent: Googlebot-Image\nAllow: /')],
    ['crawl-blocked-images', 'blocked for the image crawler alone', IMAGE, 'fail', /1 image URL is/, robots('User-agent: Googlebot-Image\nDisallow: /')],
  ]);

  it('crawl-sitemap-duplicate-urls names the entries as the file has them', async () => {
    const result = await run('crawl-sitemap-duplicate-urls', doc(''), {
      context: { sitemapUrls: ['https://example.com/a', 'https://example.com/a/', 'https://example.com/%c3%bc', 'https://example.com/%C3%BC', 'https://example.com/c'] },
    });
    expect(result).toMatchObject({ status: 'warn', message: 'Sitemap contains 2 duplicate URLs' });
    expect(result.details).toMatchObject({
      uniqueUrls: 3,
      duplicates: ['https://example.com/a/', 'https://example.com/%C3%BC'],
      otherForms: [{ url: 'https://example.com/a/', alsoListedAs: 'https://example.com/a' }, { alsoListedAs: 'https://example.com/%c3%bc' }],
    });
  });

  it.each([
    ['crawl-pagination-canonical', '<link rel="canonical" href="/%C3%BC/page/2"><link rel="prev" href="/%C3%BC">', 'pass'],
    ['crawl-pagination-loop', '<link rel="next" href="/%C3%BC/page/2">', 'fail'],
    ['social-og-url-canonical', '<link rel="canonical" href="https://example.com/%C3%BC"><meta property="og:url" content="https://example.com/%c3%bc">', 'pass'],
  ])('%s reads %%c3 and %%C3 as one address', async (rule, head, status) => {
    expect((await run(rule, doc('', head), at('/%c3%bc/page/2'))).status).toBe(status);
  });

  const drift = async (canonicals: Record<string, string>) => {
    const pages = new Map(Object.entries(canonicals).map(([url, canonical]) => [url, { statusCode: 200, canonical, hreflangOut: {} } as unknown as SitePageInfo]));
    const site = { pageCount: pages.size, pages, normalize: (url: string) => url } as unknown as SiteContext;
    return run('crawl-canonical-form-drift', doc(''), { context: { site } });
  };
  it('crawl-canonical-form-drift lets two paths end differently', async () => {
    expect(await drift({ 'https://example.com/en-US/': 'https://example.com/en-US/', 'https://example.com/docs/a': 'https://example.com/docs/a' })).toMatchObject({ status: 'pass' });
  });
  it('crawl-canonical-form-drift reports one address named both ways', async () => {
    const result = await drift({ 'https://example.com/a': 'https://example.com/a', 'https://example.com/a?ref=1': 'https://example.com/a/' });
    expect(result.status).toBe('warn');
    expect(result.message).toContain('the trailing slash of one address (example.com/a)');
  });
});

describe('source maps', () => {
  const page = doc('', '<script src="/app.js"></script>');
  const js = (url: string, sourceMap?: string) => ({ coverage: { js: [{ url, totalBytes: 9, unusedBytes: 0, ...(sourceMap && { sourceMap }) }], css: [] }, renderedHtml: page });
  cases([
    ['perf-source-maps', 'a script nobody read', page, 'not-measured', /1 script file of the site was not read/],
    ['perf-source-maps', 'a script the render read', page, 'pass', /No source map/, { context: js('https://example.com/app.js') }],
    ['perf-source-maps', 'a map named by a script the render read', page, 'warn', /app\.js\.map \(\/app\.js\)/, { context: js('https://example.com/app.js', 'app.js.map') }],
    ['perf-source-maps', "another company's script", doc('', '<script src="https://widget.example.net/w.js"></script>'), 'pass', /No source map/],
    ['perf-source-maps', 'a map named by an inline script', doc('', '<script src="/app.js"></script><script>go()\n//# sourceMappingURL=in.js.map</script>'), 'warn', /in\.js\.map/],
    ['perf-source-maps', 'a page without scripts', doc(''), 'pass', /No source map/],
  ]);
});

describe('accessibility', () => {
  const table = (rows: string) => doc(`<table>${rows}</table>`);
  const TWO_TIER = `<tr><td rowspan="2"></td><th colspan="2" scope="colgroup">Mars</th><th colspan="2" scope="colgroup">Venus</th></tr>
    <tr><th scope="col">Made</th><th scope="col">Sold</th><th scope="col">Made</th><th scope="col">Sold</th></tr>
    <tr><th scope="row">Bears</th><td>5</td><td>3</td><td>1</td><td>8</td></tr>`;
  const nav = '<nav><a href="/a">A</a><a href="/b">B</a></nav>';
  const main = '<main id="main"><h1>Title</h1><p>Text of the page.</p></main>';
  cases([
    ['a11y-table-headers', 'two tiers of headers, each with a scope', table(TWO_TIER), 'pass', /proper headers/],
    ['a11y-table-headers', 'the same without a scope on the rows', table(TWO_TIER.replace(' scope="row"', '')), 'warn', /issue/],
    ['a11y-table-headers', 'column headers that start again below the data', table(`${TWO_TIER}<tr><th scope="col">Region</th><th scope="col" colspan="4">Total</th></tr><tr><th scope="row">All</th><td colspan="4">17</td></tr>`), 'warn', /1 table accessibility issue/],
    ['a11y-table-headers', 'a table with no headers', table('<tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr>'), 'fail', /missing header cells/],

    ['a11y-skip-link', "the page's address before the fragment", doc(`<a href="https://example.com/#main">Skip to content</a>${nav}${main}`), 'pass', /present/],
    ['a11y-skip-link', "another page's fragment", doc(`<a href="/other#main">Skip to content</a>${nav}${main}`), 'warn', /"Skip to content" \(\/other#main\) does not lead/],
    ['a11y-skip-link', 'a target that is not there', doc(`<a href="#content">Skip to content</a>${nav}${main}`), 'warn', /"Skip to content" \(#content\) does not lead/],
    ['a11y-skip-link', 'no skip link', doc(`${nav}${main}`), 'warn', /^No skip link found/],
  ]);
});
