/** An address is shown with its letters, so every search over addresses has to find it by them */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareChangedPages } from '../dashboard/comparison.js';
import { listAuditLinks } from '../dashboard/links.js';
import { listAuditPages } from '../dashboard/pages.js';
import { listDuplicateGroups } from '../dashboard/site-views.js';
import type { PageLink } from '../site/page-links.js';
import type { PageRecord } from '../site/page-record.js';
import { makeAuditResult, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);

const SITE = 'https://shop.test/';
const BAG = `${SITE}${encodeURIComponent('çanta')}`;
const BLOG = `${SITE}${encodeURIComponent('ブログ')}`;
const record = (position: number, url: string, title: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: 1,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title, description: null, h1: null, canonical: null, lang: null, pageKind: null, wordCount: 1,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: null, metrics: {},
});
const link = (url: string): PageLink => ({ url, internal: true, type: 'link', anchor: 'x', nofollow: false, sponsored: false, ugc: false, navigation: false });
function save(title: string): string {
  const urls = [SITE, BAG, BLOG];
  return saveAuditToDatabase(makeAuditResult(SITE, { core: { 'core-title-present': urls.map((pageUrl) => ({ pageUrl, status: 'pass' as const })) } }), {
    db,
    pages: urls.map((url, i) => record(i, url, i ? title : 'Home')),
    links: {
      pages: new Map([[0, [link(BAG), link(BLOG)]], [1, []], [2, []]]),
      targets: [BAG, BLOG].map((url, i) => ({ url, internal: true, page: i + 1, check: 'ok' as const, status: 200, redirectsTo: null, reason: null })),
    },
  }).auditId;
}
let before: string;
let after: string;
beforeAll(() => {
  before = save('Old');
  after = save('New');
});

describe.each([
  ['the pages of an audit', (search: string) => listAuditPages(db, after, { search })!.rows.map(({ url }) => url)],
  ['the links of a page', (search: string) => listAuditLinks(db, after, SITE, { direction: 'out', search })!.rows.map(({ target }) => target.url)],
  ['the pages that changed', (search: string) => compareChangedPages(db, after, before, { search })!.pages.map(({ url }) => url)],
])('a search of %s', (_, find) => {
  it.each([
    ['çanta', [BAG]],
    ['ÇANTA', [BAG]],
    ['canta', [BAG]],
    ['ブログ', [BLOG]],
    ['%C3%A7anta', [BAG]],
    ['%c3%a7', [BAG]],
    ['%', [BAG, BLOG]],
    ['_', []],
  ])('finds %s', (search, urls) => {
    expect(find(search).sort()).toEqual(urls);
  });
});

it('a search of duplicate groups finds a group by the address of a page in it', () => {
  const found = (search: string) => listDuplicateGroups(db, after, { search })!.groups.map(({ kind }) => kind);
  expect(found('çanta')).toEqual(['title']);
  expect(found('%C3%A7anta')).toEqual(['title']);
  expect(found('şapka')).toEqual([]);
});
