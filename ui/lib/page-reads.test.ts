/** What is read from a page's stored HTML, where a page is in a list, and a page's links as a file: the shared reads, their routes and the browser's calls of them */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { httpApi } from './http-api.js';
import { HtmlRecorder } from '../../src/storage/html-recorder.js';
import { saveLinkedAudit, tempDatabase } from '../../src/storage/audits-db/test-fixtures.js';
import { createLinkRoutes } from '../../src/dashboard/links-api.js';
import { getPageContents } from '../../src/dashboard/page-contents.js';
import { getPageSchema } from '../../src/dashboard/page-schema.js';
import { issueRows } from '../../src/structured-data/model.js';
import { createPageRoutes } from '../../src/dashboard/pages-api.js';
import { getPageDetail, getPagePlace } from '../../src/dashboard/pages.js';
import { createServer } from '../../src/dashboard/server.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
const HTML = `<html><head><base href="/assets/">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Shoe","offers":{"@type":"Offer"}},{"@type":["Organization","https://schema.org/Brand"],"name":"Shop"}]}</script>
  <script type="application/ld+json">[{"@type":"BreadcrumbList"}]</script>
  <script type="application/ld+json">{"@type":"Broken",}</script></head>
  <body><img src="a.png" alt="A" width="10" height="20" loading="lazy"><img src="/b.png" alt=""><img src="c.png"><img data-src="d.png"><img src="data:image/png;base64,AAAA"><img>
  <div itemscope itemtype="https://schema.org/Recipe"><span itemprop="name">x</span><div itemprop="author" itemscope itemtype="https://schema.org/Person"><b itemprop="email">y</b></div></div>
  <p typeof="schema:Event"><i property="startDate">z</i></p></body></html>`;

let auditId: string;
let bare: string;
/** A page with more items than are read */
let long: string;
let server: Server;
beforeAll(async () => {
  bare = saveLinkedAudit(db, SITE);
  auditId = saveLinkedAudit(db, SITE);
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: true, crawlsPerSite: 5, maxBytes: 1024 ** 3 }, { auditId, url: SITE, crawl: true })!;
  recorder.add(SITE, () => ({ source: HTML, rendered: '<img src="z.png" alt="Z">' }));
  recorder.finish();
  long = saveLinkedAudit(db, SITE);
  const things = Array.from({ length: 5001 }, () => ({ '@type': 'Thing', name: 'x' }));
  const more = HtmlRecorder.begin(db.html, { save: true, rendered: true, crawlsPerSite: 5, maxBytes: 1024 ** 3 }, { auditId: long, url: SITE, crawl: true })!;
  more.add(SITE, () => ({ source: `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': things })}</script>` }));
  more.finish();
  const deps = { db: () => db };
  ({ server } = createServer({ routes: [...createPageRoutes(deps), ...createLinkRoutes(deps)], token: 'token' }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => real(base + path, { ...init, headers: { 'x-seomator-token': 'token', connection: 'close' } }));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise((done) => server.close(done));
  cleanup();
});

describe('what a stored page holds', () => {
  it('lists its images with the alt text they have, not the ones inside the HTML', () => {
    const { images } = getPageContents(db, auditId, SITE)!;
    expect(images).toMatchObject({ total: 4, inline: 1 });
    expect(images.rows).toEqual([
      { src: `${SITE}assets/a.png`, alt: 'A', width: '10', height: '20', lazy: true },
      { src: `${SITE}b.png`, alt: '', width: null, height: null, lazy: false },
      { src: `${SITE}assets/c.png`, alt: null, width: null, height: null, lazy: false },
      { src: `${SITE}assets/d.png`, alt: null, width: null, height: null, lazy: true },
    ]);
  });

  it('lists every node, and the script that is not valid JSON', () => {
    const { structured } = getPageContents(db, auditId, SITE)!;
    expect(structured.rows.map(({ format, types, fields }) => [format, types.join(), fields.join()])).toEqual([
      ['json-ld', 'Product', 'name,offers'],
      ['json-ld', 'Organization,Brand', 'name'],
      ['json-ld', 'BreadcrumbList', ''],
      ['json-ld', '', ''],
      ['microdata', 'Recipe', 'name,author'],
      ['rdfa', 'Event', 'startDate'],
    ]);
    expect(structured.rows[3]).toMatchObject({ error: expect.any(String), source: '{"@type":"Broken",}' });
    expect(structured.rows[0]!.source).toContain('"name": "Shoe"');
  });

  it('says when the HTML is not there, which is not a page without images', () => {
    expect(getPageContents(db, bare, SITE)).toMatchObject({ stored: false, message: expect.any(String), images: { total: 0 } });
    expect(getPageContents(db, 'nope', SITE)).toBeNull();
  });

  it('is the same over HTTP', async () => {
    expect(await httpApi.getPageContents(auditId, SITE)).toEqual(getPageContents(db, auditId, SITE));
    expect((await httpApi.getPageContents(auditId, SITE, 'rendered'))!.images.rows[0]!.alt).toBe('Z');
    expect(await httpApi.getPageContents('2020-01-01-abcdef', SITE)).toBeNull();
    await expect(httpApi.getPageContents(auditId, SITE, 'other' as 'source')).rejects.toThrow('document');
  });
});

describe('the structured data of a stored page', () => {
  it('has as many items as the page contents say, and a row for each issue it counts', async () => {
    const page = (await getPageSchema(db, auditId, SITE))!;
    expect(page.total).toBe(getPageContents(db, auditId, SITE)!.structured.total);
    expect(page.entries).toHaveLength(page.total);
    const rows = issueRows(page.entries).filter(({ level }) => level !== 'note');
    expect(rows).toHaveLength(page.counts['schema.org'] + page.counts.google + page.counts.unread);
    expect(page.counts.unread).toBe(1);
  });

  it('says how many items were read when there are more, and nothing when all were', async () => {
    expect(await getPageSchema(db, long, SITE)).toMatchObject({ stored: true, cutAt: 5000, total: 5000 });
    expect((await getPageSchema(db, auditId, SITE))!.cutAt).toBeNull();
  });

  it('says when the HTML is not there', async () => {
    expect(await getPageSchema(db, bare, SITE)).toMatchObject({ stored: false, message: expect.any(String), total: 0, entries: [] });
    expect(await getPageSchema(db, 'nope', SITE)).toBeNull();
  });

  it('is the same over HTTP', async () => {
    expect(await httpApi.getPageSchema(auditId, SITE)).toEqual(await getPageSchema(db, auditId, SITE));
    expect(await httpApi.getPageSchema(auditId, SITE, 'rendered')).toMatchObject({ stored: true, total: 0 });
    expect(await httpApi.getPageSchema('2020-01-01-abcdef', SITE)).toBeNull();
  });
});

describe('the place of a page in a list', () => {
  it('has the pages beside it, in the order and with the filters of the list', async () => {
    expect(getPagePlace(db, auditId, SITE)).toEqual({ url: SITE, total: 2, position: 0, previous: null, next: `${SITE}a` });
    expect(getPagePlace(db, auditId, SITE, { sort: '-url' })).toMatchObject({ position: 1, previous: `${SITE}a`, next: null });
    expect(getPagePlace(db, auditId, SITE, { search: '/a' })).toEqual({ url: SITE, total: 1, position: null, previous: null, next: null });
    const query = { filters: ['depth<5'], sort: '-url', search: 'shop' };
    expect(await httpApi.getPagePlace(auditId, `${SITE}a`, { ...query, limit: 1, offset: 7 })).toEqual(getPagePlace(db, auditId, `${SITE}a`, query));
  });
});

describe('the links of a page as a file', () => {
  it('has every matching link, and is refused with a reason when there is no list', async () => {
    const answer = await fetch(`/api/audits/${auditId}/links.csv?url=${encodeURIComponent(SITE)}&direction=out&check=broken&delimiter=semicolon`);
    expect(answer.headers.get('content-disposition')).toContain(`links-out-${auditId}.csv`);
    const lines = (await answer.text()).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`${SITE}gone;`);
    expect((await fetch(`/api/audits/${auditId}/links.csv?url=${SITE}&direction=sideways`)).status).toBe(400);
    expect((await fetch(`/api/audits/${auditId}/links.csv?url=${SITE}never`)).status).toBe(404);
  });
});

it("a page's history counts what is never scored apart", () => {
  const [row] = getPageDetail(db, auditId, SITE)!.history;
  expect(row!.page).toMatchObject({ advisoryFails: 0, advisoryWarns: 0, redirects: 0, state: 'audited' });
});
