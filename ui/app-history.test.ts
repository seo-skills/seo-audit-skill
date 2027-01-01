// @vitest-environment jsdom
/** The history by audit and by site: a change against an audit of the same kind, and nothing unknown written as 0 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../src/types.js';
import { againNote, againOptions, hadNoLimit } from './components/AuditAgain.js';
import { forgetEntries } from './lib/entry-store.js';
import { DEFAULTS } from './lib/run-options.js';
import { $, click, close, open, text, until, useApp } from './test-app.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const settings = (over: Partial<AuditRunOptions>) => ({ crawl: true, maxPages: 300, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000, ...over }) as AuditRunOptions;
function audited(domain: string, day: number, score: number, crawl: boolean, status = 'completed'): string {
  const site = `https://${domain}/`;
  const urls = status !== 'completed' ? [] : crawl ? [site, `${site}a`, `${site}b`] : [site];
  const spec: Parameters<typeof makeAuditResult>[1] = urls.length === 0 ? {} : { core: { 'core-title-length': urls.map((pageUrl) => ({ pageUrl, status: 'pass' as const })) } };
  const { auditId } = saveAuditToDatabase(makeAuditResult(site, spec, score), { db, run: settings({ crawl }) });
  db.getDb().prepare('UPDATE audits SET started_at = ?, status = ?, pages_audited = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, status, urls.length, auditId);
  return auditId;
}

let crawled: string;
let onePage: string;
let firstPage: string;
let stopped: string;
let small: string;
let large: string;
beforeAll(() => {
  audited('shop.test', 1, 70, true);
  firstPage = audited('shop.test', 2, 95, false);
  crawled = audited('shop.test', 3, 74, true);
  onePage = audited('shop.test', 4, 93, false);
  stopped = audited('shop.test', 5, 0, true, 'interrupted');
  audited('x.test', 1, 88, true);
  // Held against each other for want of another: 1 page, then 40, and 1 again
  const sized = (day: number, score: number, pages: number) => {
    const auditId = audited('example.com', day, score, true);
    db.getDb().prepare('UPDATE audits SET pages_audited = ? WHERE audit_id = ?').run(pages, auditId);
    return auditId;
  };
  sized(1, 90, 1);
  large = sized(2, 95, 40);
  small = sized(3, 97, 1);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const row = (auditId: string) => $(`a[href="/audits/${auditId}"]`)?.closest('tr');
const cell = (auditId: string, name: string) => row(auditId)!.querySelector(`[data-cell="${name}"]`)!;

describe('the history', () => {
  it('compares a crawl with a crawl and one page with one page', async () => {
    await open('/');
    await until(() => row(crawled));
    expect(cell(crawled, 'change').textContent).toContain('▲4');
    expect(cell(onePage, 'change').textContent).toContain('▼2');
    expect(row(onePage)!.textContent).toContain('One page');
    expect(row(crawled)!.textContent).not.toContain('One page');
  });

  it('has no colour for a change between crawls of very different size, whichever read less, and says why', async () => {
    await open('/');
    await until(() => row(small));
    const why = /one of the two crawls read less than half as many pages as the other/;
    for (const [auditId, moved] of [[large, '▲5'], [small, '▲2']] as const) {
      expect(cell(auditId, 'change').textContent).toContain(moved);
      expect(cell(auditId, 'change').textContent).toMatch(why);
      expect(cell(auditId, 'change').innerHTML).not.toMatch(/color-(pass|fail)/);
    }
    expect(cell(crawled, 'change').innerHTML).toContain('--color-pass');
    expect(cell(crawled, 'change').textContent).not.toMatch(why);
    await open('/?view=sites');
    const site = await until(() => [...document.querySelectorAll('.tbl-sites tbody tr')].find((one) => one.textContent!.includes('example.com')));
    expect(site.querySelector('[data-cell="change"]')!.textContent).toMatch(why);
    expect(site.querySelector('[data-cell="change"]')!.innerHTML).not.toMatch(/color-(pass|fail)/);
  });

  it('has a dash with words for what is not known, and 0 for what is none', async () => {
    await open('/');
    await until(() => row(stopped));
    for (const name of ['score', 'change', 'fails', 'warnings']) expect([name, cell(stopped, name).textContent!.slice(0, 1)]).toEqual([name, '–']);
    expect(cell(stopped, 'score').querySelector('[aria-label]')).not.toBeNull();
    expect(cell(firstPage, 'change').textContent).toMatch(/^–/);
    expect(cell(crawled, 'fails').textContent).toMatch(/^0/);
  });

  it('counts the audits and the sites it lists, by an address of its own', async () => {
    await open('/');
    await click(await until(() => [...document.querySelectorAll<HTMLElement>('#screen button, #screen a')].find((one) => one.textContent === 'Sites 3')));
    await until(() => $('.tbl-sites tbody tr'));
    expect(window.location.search).toBe('?view=sites');
    expect(document.querySelectorAll('.tbl-sites tbody tr')).toHaveLength(3);
    // The stopped one is in the site's list too, so it counts
    const shop = [...document.querySelectorAll('.tbl-sites tbody tr')].find((one) => one.textContent!.includes('shop.test'))!;
    const audits = shop.querySelector('[data-cell="audits"]')!;
    await until(() => audits.textContent!.startsWith('5'));
    await open('/?domain=shop.test');
    await until(() => document.querySelectorAll('.tbl-history tbody tr').length === 5);
    expect(text('h1')).toBe('Audits of shop.test');
  });
});

describe('audit again', () => {
  const detail = (run: AuditRunOptions | undefined, crawl = true) => ({ audit: { startUrl: 'https://shop.test/', crawl, run }, result: {} }) as never;

  it('starts with the settings of the last run, wherever they are stored', () => {
    const options = againOptions(detail(settings({ maxPages: 42, categories: ['core'], concurrency: 7 })));
    expect(options).toMatchObject({ crawl: true, maxPages: 42, categories: ['core'], concurrency: 7 });
  });

  it('starts with the crawl-delay, the time limit and the link checks of the last run', () => {
    const last = settings({ ignoreCrawlDelay: false, maxDuration: 1800, refresh: true });
    expect(againOptions(detail(last))).toMatchObject({ ignoreCrawlDelay: false, maxDuration: 1800, refresh: true });
    expect(againNote(detail(last))).toBeNull();
    expect(againOptions(detail(settings({ ignoreCrawlDelay: false, maxDuration: null, refresh: false }))).maxDuration).toBe(0);
    const endless = detail(settings({ ignoreCrawlDelay: false, maxDuration: null, refresh: false }));
    expect([againNote(endless), hadNoLimit(endless), hadNoLimit(detail(last))]).toEqual([null, true, false]);
  });

  it('says what an older run did not record', () => {
    expect(againNote(detail(settings({})))).toBe('Crawl-delay, time limit and checking links again were not recorded: these start at the defaults');
    expect(againNote(detail(settings({ crawl: false })))).toBe('Checking links again was not recorded: starts at the default');
    expect(againNote(detail(undefined))).toContain('settings were not recorded');
  });

  it('leads to the form, with the choice in sight, after a run that ignored the crawl-delay', async () => {
    const last = settings({ ignoreCrawlDelay: true, maxDuration: 600, refresh: false });
    const { auditId } = saveAuditToDatabase(makeAuditResult('https://delay.test/', { core: { 'core-title-length': [{ pageUrl: 'https://delay.test/', status: 'pass' }] } }), { db, run: last });
    await open('/run');
    const again = await until(() => [...document.querySelectorAll<HTMLButtonElement>('.again-row')].find((one) => one.title && one.textContent!.includes('delay.test')));
    expect(again.textContent).toContain('opens the form');
    await click(again);
    await until(() => window.location.search.includes('ignoreCrawlDelay=1'));
    const box = await until(() => [...document.querySelectorAll('label')].find((one) => one.textContent!.includes("Ignore the site's crawl-delay"))?.querySelector('input'));
    expect(box.checked).toBe(true);
    expect(box.closest('[hidden], details:not([open])')).toBeNull();
    expect(window.location.search).toContain(`again=${auditId}`);
  });

  it('starts at once and says "now", where the button of a report opens the form and says that', async () => {
    await open('/run');
    await until(() => $('.again-row'));
    expect(text('#audit-again')).toBe('Run again now');
    await open(`/audits/${crawled}`);
    const button = await until(() => [...document.querySelectorAll<HTMLAnchorElement>('#main .btn-primary')].find((one) => one.textContent === 'Run again…'));
    expect(button.title).toContain('nothing starts until you run it');
    await click(button);
    await until(() => window.location.pathname === '/run' && $('form'));
    expect(window.location.search).toContain(`again=${crawled}`);
  });

  it('starts with the defaults without a record, one page as one page', () => {
    expect(againOptions(detail(undefined))).toEqual({ ...DEFAULTS, crawl: true });
    expect(againOptions(detail(undefined, false))).toEqual({ ...DEFAULTS, crawl: false });
  });
});
