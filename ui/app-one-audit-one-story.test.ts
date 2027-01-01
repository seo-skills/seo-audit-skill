// @vitest-environment jsdom
/**
 * What two screens say of one audit: the same number with what it counts, the
 * same name for an issue, and a page opened from an issue that stays in it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getMenuCounts } from '../src/dashboard/menu-counts.js';
import { compareStored } from '../src/dashboard/comparison.js';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { changeOf } from './lib/site-reports.js';
import { urlsWords } from './lib/url-counts.js';
import { $, back, click, close, control, exported, csvColumn, inMenu, open, press, settle, text, type, until, useApp } from './test-app.js';
import { called, pageLink, linkTarget, store } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const SITE = 'https://shop.test/';
const EXTERNAL = 'links-external-valid', IMAGES = 'perf-image-encoding', TITLE = 'core-title-length';
/** Only the finding says which of the check's two issues this is */
const LARGE = 'Compress the images transferred at over 100KB';
const pages = ['', 'çanta/bir', 'çanta/iki', 'blog/a', 'blog/b', 'blog/c'].map((path) => encodeURI(SITE + path));
const files = ['one.pdf', 'two.pdf', 'three.pdf'].map((name) => SITE + name);
const [HOME, BAG] = pages as [string, string];
const on = (failing: readonly string[]) => pages.map((pageUrl) => ({ pageUrl, status: failing.includes(pageUrl) ? ('fail' as const) : ('pass' as const) }));
const IN_ISSUE = pages.slice(1, 4);
let id: string, before: string;
beforeAll(() => {
  const site = {
    site: SITE,
    pages: [
      ...pages.map((url, i): [string, object] => [url, { title: i < 2 ? 'Same' : `Page ${i}`, inlinks: 2 }]),
      ...files.map((url): [string, object] => [url, { state: 'not-html', contentType: 'application/pdf', title: null, indexability: null }]),
    ],
    links: { [HOME]: [pageLink(BAG, 'One'), pageLink(BAG, 'Two'), pageLink(BAG, 'Three')], [pages[2]!]: [pageLink(BAG, 'Four')] },
    targets: [linkTarget(BAG)],
    details: { [IMAGES]: { [BAG]: { legacyCount: 0, oversizedCount: 2 } } },
  };
  before = store(db, { ...site, day: 3, rules: { links: { [EXTERNAL]: on(IN_ISSUE.slice(0, 2)) }, perf: { [IMAGES]: on([]) }, core: { [TITLE]: on([HOME]) } } });
  id = store(db, { ...site, day: 9, rules: { links: { [EXTERNAL]: on(IN_ISSUE) }, perf: { [IMAGES]: on([BAG]) }, core: { [TITLE]: on([HOME]) } } });
  // The heading counts pages, as a crawl stores them
  db.getDb().prepare('UPDATE audits SET pages_audited = 6').run();
});

const screen = async (address: string, ready: () => unknown) => {
  await open(address);
  await until(ready);
  await settle();
  return text('body')!;
};
const rows = (table: string) => document.querySelectorAll(`${table} tbody tr`).length;

describe('pages and files', () => {
  const WORDS = '9 URLs: 6 pages, 3 files';

  it('says the larger number with what it is made of, and only where there are files', () => {
    expect([urlsWords({ total: 169, files: 93 }), urlsWords({ total: 359, files: 0 }), urlsWords({ total: 2, files: 1 })]).toEqual(['169 URLs: 76 pages, 93 files', '359 pages', '2 URLs: 1 page, 1 file']);
  });

  it('has the same two numbers on every screen, and as many rows as it says', async () => {
    const list = await screen(`/audits/${id}/pages`, () => rows('.tbl-pages') > 0);
    expect(rows('.tbl-pages')).toBe(9);
    expect(text('#screen h1 + *')).toContain(WORDS);
    expect(list).toContain('All 9');
    const inTheMenu = inMenu('All pages')!.querySelector<HTMLElement>('.figure')!;
    expect([inTheMenu.textContent!.trim(), inTheMenu.title]).toEqual(['9 URLs', WORDS]);
    // One of the filters keeps some of them: of URLs, not of pages
    await screen(`/audits/${id}/pages?f=${encodeURIComponent('state=not-html')}`, () => rows('.tbl-pages') === 3);
    expect(text('#screen')).toContain('3 of 9 URLs');
    expect(await screen(`/audits/${id}/overview?section=pages`, () => text('#screen')?.includes('crawled'))).toContain(WORDS);
    expect(await screen(`/audits/${id}/folders`, () => $('#folder-table'))).toContain(`These folders have ${WORDS}.`);
    expect(await screen(`/audits/${id}`, () => text('#screen')?.includes('Status of'))).toContain(`Status of ${WORDS}`);
    // The heading stays what the history says too
    expect(text('body')).toContain('6 pages');
  });

  it('calls what is new in a crawl URLs where files are among it', async () => {
    const grown = 'https://grown.test/';
    const crawl = (day: number, urls: Array<[string, object]>, audited: number) => {
      const auditId = store(db, { site: grown, day, pages: urls, rules: { core: { [TITLE]: [{ pageUrl: grown, status: 'pass' }] } } });
      db.getDb().prepare('UPDATE audits SET pages_audited = ? WHERE audit_id = ?').run(audited, auditId);
      return auditId;
    };
    const page = (name: string): [string, object] => [grown + name, {}], file = (name: string): [string, object] => [grown + name, { state: 'not-html', contentType: 'application/pdf' }];
    crawl(3, [page(''), page('a')], 2);
    const withFile = crawl(5, [page(''), page('a'), page('b'), file('c.pdf')], 3);
    expect(await screen(`/audits/${withFile}`, () => text('#screen')?.includes(' new '))).toContain('2 new URLs');
    const without = crawl(7, [page(''), page('a'), page('b'), page('d')], 4);
    expect(await screen(`/audits/${without}`, () => text('#screen')?.includes(' new '))).toContain('1 new page');
    // The score is what it was: a 0 beside the grade would not say of what
    expect([text('[data-moved]'), $('[data-moved]')!.className]).toEqual(['no change in score', 'sr-only']);
  });

  it('keeps `pages` what it was in the answer the menu reads, with the parts beside it', () => {
    expect(getMenuCounts(db, id)).toMatchObject({ pages: 9, urls: { total: 9, files: 3 }, openDuplicateGroups: 1, duplicateGroups: 1 });
  });
});

describe('the name of an issue', () => {
  const NAME = called(EXTERNAL);

  it('is what the fix queue calls it, wherever it is counted', async () => {
    expect(NAME).not.toBe(EXTERNAL);
    await screen(`/audits/${id}`, () => $('.queue-title'));
    const queue = [...document.querySelectorAll('.queue-title')].map((one) => one.textContent!.replace(/\s+/g, ' ').trim());
    for (const name of [NAME, LARGE]) expect(queue.some((one) => one.includes(name)), name).toBe(true);
    for (const address of [`/compare/${id}/${before}`, `/audits/${id}/folders`, `/audits/${id}/history`, `/audits/${id}/pages?page=${encodeURIComponent(BAG)}`]) {
      const words = await screen(address, () => text('body')!.includes(NAME));
      // Of what this audit found: a check with two kinds of findings has two names
      expect(words, address).toContain(LARGE);
      expect(words, address).not.toContain('BMP');
    }
    expect(await screen(`/audits/${id}/history?check=${EXTERNAL}`, () => text('#screen h1')?.includes(':'))).toContain(`Issue history: ${NAME}`);
  });

  it('leaves the check to be found by its own name and its id', async () => {
    const only = () => [...document.querySelectorAll('#history-table tbody tr')].map((row) => row.textContent!);
    for (const words of [EXTERNAL.toUpperCase(), NAME.slice(0, 12)]) {
      await screen(`/audits/${id}/history`, () => rows('#history-table') === 3);
      await type($<HTMLInputElement>('[aria-label="Find a check by name or id"]')!, words);
      await until(() => rows('#history-table') === 1, words);
      expect(only()[0]).toContain(EXTERNAL);
      // The file has what the screen has
      expect([...new Set(csvColumn(await exported('Export CSV'), 'Rule ID'))]).toEqual([EXTERNAL]);
    }
  });

  it('stands beside the old fields in the comparison, which keep their values', () => {
    const rule = compareStored(db, id, before)!.rules.regressed.find(({ ruleId }) => ruleId === IMAGES)!;
    expect(rule.ruleName).toBe(IMAGES);
    expect(rule.issueName).toContain(LARGE);
  });
});

describe('a page opened from an issue', () => {
  const issue = () => `/audits/${id}/issues/${EXTERNAL}`;
  const place = () => text('.page-panel')?.match(/(\d+) of (\d+)/)?.slice(1);
  const opened = () => new URLSearchParams(window.location.search).get('page');

  const openFirst = async () => {
    await screen(issue(), () => rows('.issue-pages') === IN_ISSUE.length);
    await click(document.querySelector<HTMLElement>('.issue-pages [data-page]')!);
    await until(() => place());
    expect(place()).toEqual(['1', '3']);
  };
  const backAtTheIssue = async (how: string) => {
    await until(() => !$('.page-panel'), how);
    expect(window.location.pathname + window.location.search).toBe(issue());
    expect(rows('.issue-pages')).toBe(IN_ISSUE.length);
  };

  it('goes through the pages with the issue and no others, and Esc leads back to it from any of them', async () => {
    await openFirst();
    const seen = [opened()];
    for (let i = 0; i < 2; i++) {
      await click(control('Next page')!);
      await until(() => opened() !== seen.at(-1) && place()?.[0] === String(i + 2));
      seen.push(opened());
    }
    expect([...seen].sort()).toEqual([...IN_ISSUE].sort());
    await press('Escape');
    await backAtTheIssue('Esc');
  });

  it('leads back to the issue by one Back', async () => {
    await openFirst();
    await back();
    await backAtTheIssue('Back');
  });

  it('is where a page named in the full report opens', async () => {
    await screen(`/audits/${id}#rule-${EXTERNAL}`, () => $(`a[href*="/issues/${EXTERNAL}?page="]`));
    await click($(`a[href*="/issues/${EXTERNAL}?page="]`)!);
    await until(() => place());
    expect([window.location.pathname, place()![1]]).toEqual([issue(), '3']);
  });

  it('is opened by its address too, at the check, in the same list', async () => {
    await screen(`${issue()}?page=${encodeURIComponent(IN_ISSUE[1]!)}`, () => place());
    expect(place()).toEqual(['2', '3']);
    expect($('.panel-tab[aria-current]')!.textContent).toContain('Issues');
    await press('Escape');
    await until(() => !$('.page-panel'));
    expect(window.location.pathname).toBe(issue());
  });
});

describe('small words', () => {
  it('says that pages linking in are pages, where the panel counts links', async () => {
    await screen(`/audits/${id}/issues/${EXTERNAL}`, () => rows('.issue-pages') === 3);
    const head = $('.issue-pages th[data-cell=inlinks]')!;
    expect([head.textContent, head.title]).toEqual(['Pages linking in', expect.stringContaining('the panel counts them all')]);
    const file = await exported('Export CSV of the pages with this issue');
    expect(() => csvColumn(file, 'URL')).not.toThrow();
  });

  it('writes a folder as a reader does, and not as its address is sent', async () => {
    await screen(`/audits/${id}/issues/${EXTERNAL}`, () => text('#main')?.includes('/çanta'));
    // The message of the check is its own; the bars are ours
    const bars = [...document.querySelectorAll('#main [aria-label*="older"] li, #main [aria-label*="older"] tr')].map((one) => one.textContent!).filter((words) => /anta/.test(words));
    expect(bars.length).toBeGreaterThan(0);
    for (const words of bars) expect(words).not.toContain('%C3');
  });

  it('writes nothing where nothing changed, and says it to a screen reader', () => {
    expect(changeOf(3, 3, 'fail')).toMatchObject({ short: '', words: 'no change' });
    expect(changeOf(4, 3, 'fail')).toMatchObject({ short: '▲1' });
  });

  it('says of the duplicate groups what the screen says', async () => {
    const words = await screen(`/audits/${id}/duplicates`, () => $('#groups'));
    await until(() => inMenu('Duplicate groups')?.querySelector('.figure'));
    const beside = inMenu('Duplicate groups')!.querySelector<HTMLElement>('.figure')!;
    expect(words).toContain(beside.title);
  });
});

it('has a name that contains the words on it, for every control', async () => {
  const wrong: string[] = [];
  for (const address of ['/', `/audits/${id}`, `/audits/${id}/pages`, `/audits/${id}/folders`, `/audits/${id}/history?check=${EXTERNAL}`, `/audits/${id}/issues/${EXTERNAL}`, `/audits/${id}/overview`]) {
    await screen(address, () => $('#main h1') ?? $('#screen h1') ?? $('h1'));
    await settle(200);
    for (const one of document.querySelectorAll<HTMLElement>('button[aria-label], a[aria-label]')) {
      const said = one.cloneNode(true) as HTMLElement;
      for (const hidden of said.querySelectorAll('[aria-hidden=true], .sr-only')) hidden.remove();
      const plain = (words: string) => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!plain(one.getAttribute('aria-label')!).includes(plain(said.textContent!))) wrong.push(`${address}: "${said.textContent}" is called "${one.getAttribute('aria-label')}"`);
    }
  }
  expect(wrong).toEqual([]);
});
