/**
 * Which rules answer for the site. Decided by running all of them over two
 * crawls of a small site, one with nothing wrong and one with everything the
 * site has one of broken, and holding their answers on the pages against each
 * other. A new rule that reads site data fails here until it is classified.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { Auditor } from './auditor.js';
import { getAllRules, getRuleById } from '../rules/registry.js';
import { SITE_FINDINGS, isSiteFinding, namedBy } from './site-findings.js';
import { SITE_FIELDS, SITE_ON_SOME_PAGES, SITE_RULES } from './site-rules.js';
import type { AuditContext, RuleResult } from '../types.js';

/** What a page carries that is the site's or the host's, beside {@link SITE_FIELDS} */
const HOST_FIELDS = ['robotsTxt', 'robotsTxtStatus', 'robotsTxtContent', 'tls'] as const;

/** Reads site data and answers for the page it runs on all the same */
const ABOUT_THE_PAGE: Record<string, readonly string[]> = {
  'the page against the other pages': [
    'content-duplicate-description', 'content-duplicate-exact', 'content-duplicate-h1', 'content-duplicate-near', 'content-thin-vs-site', 'content-title-pattern',
    'core-title-unique', 'social-duplicate-og',
  ],
  'where the canonical and the hreflang of the page lead, and who names it': [
    'core-canonical-loop', 'crawl-canonical-chain', 'crawl-canonical-loop', 'crawl-canonical-redirect', 'crawl-canonical-to-disallowed', 'crawl-canonical-to-noindex',
    'crawl-hreflang-disallowed-target', 'crawl-hreflang-incoming-conflict', 'crawl-hreflang-reciprocity', 'crawl-hreflang-target-canonicalized', 'crawl-hreflang-to-disallowed', 'crawl-hreflang-to-noindex',
    'i18n-hreflang', 'i18n-hreflang-incoming-invalid', 'i18n-hreflang-lang-mismatch', 'i18n-hreflang-to-broken', 'i18n-hreflang-to-redirect',
  ],
  "the page's own text, which the crawl decides only whether to measure": [...SITE_ON_SOME_PAGES],
  "the page's own entry in the sitemap, or that it has none": ['crawl-indexable-not-in-sitemap', 'crawl-noindex-in-sitemap', 'crawl-sitemap-date-drift', 'crawl-sitemap-hreflang'],
  'the links on the page, or to it': [
    'a11y-identical-links-purpose', 'crawl-isolated-url', 'crawl-pagination-isolated', 'crawl-pdf-size', 'links-avoidable-redirect', 'links-broken-internal', 'links-chrome-inbound', 'links-depth', 'links-external-redirect', 'links-external-valid', 'links-nofollow-internal',
    'links-inbound-all-nofollow', 'links-inbound-anchor-text', 'links-inbound-low-quality', 'links-inbound-mixed-follow', 'links-orphan-pages', 'links-redirect-chains', 'links-unreachable-pages', 'links-weak-inbound',
  ],
  'the images and scripts of the page': [
    'perf-download-weight', 'redirect-resource-once', 'crawl-blocked-images', 'images-broken', 'images-modern-format', 'images-oversized-delivery', 'images-responsive', 'images-size', 'js-blocked-resources', 'js-failed-requests', 'social-og-image-reachable',
  ],
  "the page's directives against robots.txt": ['crawl-indexability-conflict'],
  'the address of the page: its own Markdown, AMP or mobile version, and its redirects': ['geo-markdown-page', 'mobile-separate-urls', 'redirect-broken', 'redirect-type', 'technical-amp-pairing'],
  'what one page says for every page of the crawl': ['i18n-hreflang-x-default-missing'],
  "the host of the page's canonical, before what www. answers": ['technical-www-redirect'],
  'only the @ids and names this page declares or refers to': ['schema-entity-conflict', 'schema-entity-dangling', 'schema-entity-split', 'schema-entity-type-drift'],
};

const TEXT = 'Widgets come in many sizes, and every size has its own use around the house and in the garden. ';
let server: http.Server;
let base: string;
let broken = false;

const org = (n: number) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Organization', '@id': `${base}#org${broken ? n % 2 : ''}`, name: 'Widgets Ltd', url: base,
    telephone: broken && n % 2 ? '+1 555 0100' : '+1 555 0199', address: '1 Main Street',
  })}</script>`;

/** Four pages that differ in all they hold: text, links, images, directives */
function pageHtml(n: number): string {
  const canonical = `${base}${n === 0 ? '' : `p${broken && n === 2 ? '1' : n}`}${broken && n >= 2 ? '/' : ''}`;
  return (
    `<!doctype html><html lang="en"><head><title>${n === 1 ? '' : `Widget guide number ${n}`}</title><meta name="description" content="Guide ${n} ${TEXT}">` +
    `<link rel="canonical" href="${canonical}">${n === 2 ? '<link rel="next" href="/p3">' : ''}<link rel="alternate" hreflang="en" href="${base}p${n}">${org(n)}</head>` +
    `<body><nav>${[0, 1, 2, 3].map((to) => `<a href="/${to ? `p${to}` : ''}">Guide ${to}</a>`).join(' ')}</nav><main><h1>Guide ${n}</h1><p>${TEXT.repeat(4 + n * 3)}</p>` +
    `${'<img src="/a.png" alt="">'.repeat(n)}<script src="/s${n}.js"></script></main></body></html>`
  );
}

function answer(req: http.IncomingMessage, res: http.ServerResponse): void {
  const path = new URL(req.url ?? '/', base).pathname;
  const send = (status: number, type: string, body: string, headers = {}) => void res.writeHead(status, { 'content-type': type, ...headers }).end(body);
  if (path === '/robots.txt') {
    return send(200, 'text/plain', broken
      ? `Nonsense\nContent-Signal: ai-train=maybe\nLicense: ${base}nothing\nUser-agent: Claude-SearchBot\nDisallow: /\n\nUser-agent: *\nDisallow: /css/\nDisallow: /private\n\nUser-agent: bingbot\nCrawl-delay: 30\n`
      : `User-agent: *\nDisallow: /private\n\nSitemap: ${base}sitemap.xml\n`);
  }
  if (path === '/sitemap.xml') {
    const urls = ['', 'p1', 'p2', 'p3', ...(broken ? ['p1', 'missing', 'moved', 'private', 'lonely'] : [])].map((name) => `${base}${name}`);
    if (broken) urls.push('https://elsewhere.example/x');
    return send(200, 'application/xml', `<urlset ${broken ? '' : 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'}>${urls.map((url) => `<url><loc>${url}</loc>${broken ? '<lastmod>yesterday</lastmod>' : ''}</url>`).join('')}</urlset>`);
  }
  if (path === '/moved') return send(301, 'text/html', '', { location: '/p1' });
  if (path === '/lonely') return send(200, 'text/html', '<html><title>Lonely</title><h1>Lonely</h1></html>');
  if (path === '/llms.txt' && !broken) return send(200, 'text/plain', '# Widgets');
  const page = /^\/(?:p([1-3])\/?)?$/.exec(path);
  if (page) return send(200, 'text/html; charset=utf-8', pageHtml(Number(page[1] ?? 0)), page[1] === '2' ? { 'x-frame-options': 'DENY' } : {});
  return send(broken ? 200 : 404, 'text/html', '<html><title>Not found</title></html>');
}

/** What every rule said on every page, and which fields of the page it read */
interface Seen {
  reads: Set<string>;
  answers: Map<string, RuleResult>;
}

async function crawl(): Promise<Map<string, Seen>> {
  const seen = new Map<string, Seen>();
  const rules = getAllRules();
  const runs = new Map(rules.map((rule) => [rule, rule.run]));
  for (const rule of rules) {
    const record: Seen = { reads: new Set(), answers: new Map() };
    seen.set(rule.id, record);
    rule.run = async (context, options) => {
      const watched = new Proxy(context, {
        get(target, field) {
          if (typeof field === 'string') record.reads.add(field);
          return Reflect.get(target, field) as unknown;
        },
      });
      const result = await runs.get(rule)!.call(rule, watched, options);
      record.answers.set(context.url, result);
      return result;
    };
  }
  try {
    await new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false } }).auditWithCrawl(base, 20, 3);
  } finally {
    for (const [rule, run] of runs) rule.run = run;
  }
  return seen;
}

const crawls: Array<Map<string, Seen>> = [];

beforeAll(async () => {
  server = http.createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  crawls.push(await crawl());
  broken = true;
  crawls.push(await crawl());
}, 60_000);

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

const said = ({ status, message, details }: RuleResult) => JSON.stringify([status, message, details ?? null]);
const answersOf = (id: string) => crawls.map((rules) => [...rules.get(id)!.answers.values()].map(said));
const readsOf = (id: string) => new Set(crawls.flatMap((rules) => [...rules.get(id)!.reads]));

describe('rules that answer for the site', () => {
  const pageRules = Object.values(ABOUT_THE_PAGE).flat();

  it('classifies every rule that reads the site, its robots.txt or its certificate', () => {
    const fields: ReadonlySet<string> = new Set([...SITE_FIELDS, ...HOST_FIELDS]);
    const reading = getAllRules().map(({ id }) => id).filter((id) => SITE_RULES.has(id) || [...readsOf(id)].some((field) => fields.has(field)));
    expect(reading.length).toBeGreaterThan(80);
    const unclassified = reading.filter((id) => !isSiteFinding(id) && !pageRules.includes(id));
    expect(unclassified, 'the same answer whatever page it runs on? Add it to SITE_FINDINGS. About the page? To ABOUT_THE_PAGE here').toEqual([]);
    expect(pageRules.filter((id) => isSiteFinding(id)), 'classified twice').toEqual([]);
    expect([...Object.keys(SITE_FINDINGS), ...pageRules].filter((id) => !getRuleById(id)), 'no such rule').toEqual([]);
  });

  it('gives the same status, message and details on every page', () => {
    for (const id of Object.keys(SITE_FINDINGS)) {
      for (const answers of answersOf(id)) {
        expect(answers.length, id).toBeGreaterThanOrEqual(4);
        expect(new Set(answers).size, `${id}: ${[...new Set(answers)].join('\n')}`).toBe(1);
      }
    }
  });

  it('is not only silent there: most of them have an issue on the broken site', () => {
    const issues = Object.keys(SITE_FINDINGS).filter((id) => ['warn', 'fail'].includes([...crawls[1]!.get(id)!.answers.values()][0]!.status));
    // Not on this server: an answer about http:// (it is on this computer), a certificate, a missing or endlessly redirected robots.txt, a missing sitemap, a sitemap past its limits, and one in two sitemap files
    expect(Object.keys(SITE_FINDINGS).filter((id) => !issues.includes(id)).sort()).toEqual([
      'crawl-sitemap-cross-duplicates', 'crawl-sitemap-size-limit', 'crawl-sitemap-url-limit', 'security-https-redirect', 'security-ssl-expiry', 'security-ssl-protocol', 'technical-robots-txt-exists', 'technical-robots-txt-redirects', 'technical-sitemap-exists',
    ]);
  });

  it('reads nothing of the page but its address, apart from the two files a page may name', () => {
    const site: ReadonlySet<string> = new Set([...SITE_FIELDS, ...HOST_FIELDS, 'url', 'finalUrl', 'signal', 'now', 'staging', 'isInternalHost', 'then']);
    const reading = Object.keys(SITE_FINDINGS).filter((id) => [...readsOf(id)].some((field) => !site.has(field)));
    expect(reading).toEqual(['geo-llms-txt', 'geo-well-known']);
  });

  it('gives one answer about the certificate of a host', async () => {
    const DAY = 86_400_000;
    const tls = { host: 'x.test', checkedAt: 100 * DAY, validFrom: 11 * DAY, validTo: 101 * DAY, altNames: ['x.test'], issuer: {}, subject: 'x.test', protocol: 'TLSv1.1' };
    for (const id of ['security-ssl-expiry', 'security-ssl-protocol']) {
      const on = (url: string) => getRuleById(id)!.run({ url, finalUrl: url, tls } as unknown as AuditContext);
      const [one, other] = [await on('https://x.test/'), await on('https://x.test/a?b=1')];
      expect(one.status).toBe('fail');
      expect(said(one)).toBe(said(other));
    }
  });
});

it('names the URLs a finding is about, and what is wrong with each', () => {
  expect(namedBy('crawl-sitemap-non-200', { clientErrors: [{ url: 'https://x.test/a', statusCode: 404 }], redirects: [{ url: 'https://x.test/b', statusCode: 301 }], timedOutUrls: ['https://x.test/c'] })).toEqual([
    { value: 'https://x.test/a', note: 'answers 404' },
    { value: 'https://x.test/b', note: 'answers 301' },
    { value: 'https://x.test/c' },
  ]);
  expect(namedBy('crawl-sitemap-non-canonical', { canonicalisedUrls: [{ url: 'https://x.test/a', canonical: 'https://x.test/b' }] })).toEqual([{ value: 'https://x.test/a', note: 'canonical https://x.test/b' }]);
  expect(namedBy('crawl-sitemap-non-200', null)).toEqual([]);
  expect(namedBy('links-broken-internal', { broken: ['https://x.test/a'] })).toEqual([]);
});
