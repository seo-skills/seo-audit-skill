/**
 * What a canonical's address answers when the crawl did not fetch it: a
 * canonical that redirects back to the page names the page itself.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor } from './auditor.js';

const SAME = 'The same description, long enough to be read as one, on three of the pages of this site.';
/** `/a` and `/b` name an old address that leads back, `/b` in two steps; `/c` names a page that is another one */
const CANONICAL: Record<string, string> = { '/a': '/a-old', '/b': '/b-older', '/c': '/elsewhere' };
const MOVED: Record<string, string> = { '/a-old': '/a', '/b-older': '/b-old', '/b-old': '/b' };
const PAGES = ['/', '/a', '/b', '/c'];

let server: http.Server;
let at: string;
let asked: string[];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? '';
    asked.push(url);
    if (url === '/robots.txt') return void res.end(`User-agent: *\nAllow: /\nSitemap: ${at}/sitemap.xml`);
    if (url === '/sitemap.xml') {
      return void res.writeHead(200, { 'content-type': 'application/xml' }).end(
        `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PAGES.map((path) => `<url><loc>${at}${path}</loc></url>`).join('')}</urlset>`
      );
    }
    if (MOVED[url]) return void res.writeHead(301, { location: MOVED[url] }).end();
    const known = PAGES.includes(url) || url === '/elsewhere';
    res.writeHead(known ? 200 : 404, { 'content-type': 'text/html' }).end(
      `<!doctype html><html lang="en"><head><title>Page ${url}</title>${url === '/' ? '' : `<meta name="description" content="${SAME}">`}${CANONICAL[url] ? `<link rel="canonical" href="${at}${CANONICAL[url]}">` : ''}</head><body>${url === '/' ? PAGES.map((path) => `<a href="${path}">Page ${path}</a>`).join('') : ''}<p>Page ${url}</p></body></html>`
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server?.close());
beforeEach(() => {
  asked = [];
});

const RULES = ['crawl-sitemap-non-canonical', 'content-duplicate-description'];
async function crawl(...more: string[]) {
  // The page limit is spent before the crawl comes to the canonicals
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, includePassed: true, enableRules: [...RULES, ...more] });
  const result = await auditor.auditWithCrawl(`${at}/`, PAGES.length, 1);
  const of = (id: string) => result.categoryResults.flatMap(({ results }) => results).filter(({ ruleId }) => ruleId === id);
  const targets = asked.filter((url) => MOVED[url] || url === '/elsewhere').sort();
  return { sitemap: of(RULES[0])[0], descriptions: of(RULES[1]), targets };
}

describe('a canonical whose address the crawl did not fetch', () => {
  it('names the page itself when it redirects back, and each address is asked once', async () => {
    const { sitemap, descriptions, targets } = await crawl('crawl-canonical-redirect');
    expect(targets).toEqual(['/a-old', '/b-old', '/b-older', '/elsewhere']);
    expect(sitemap).toMatchObject({ status: 'fail', details: { canonicalisedCount: 1, canonicalisedUrls: [{ url: `${at}/c` }] } });
    expect(sitemap.details).not.toHaveProperty('targetsNotAsked');
    expect(sitemap.details?.recommendation).not.toContain('was not asked');
    // Two pages share it; the third speaks for another page
    expect(descriptions.filter(({ status }) => status === 'warn' || status === 'fail').map(({ message }) => message)).toEqual(Array(2).fill('Duplicate description found on 2 pages'));
  }, 30_000);

  it('is not asked for these rules alone, and the finding says what is not known', async () => {
    const { sitemap, targets } = await crawl();
    expect(targets).toEqual([]);
    expect(sitemap).toMatchObject({ status: 'fail', details: { canonicalisedCount: 3, targetsNotAsked: 3 } });
    expect(sitemap.details?.recommendation).toContain('What the targets answer was not asked, so check that first');
  }, 30_000);
});
