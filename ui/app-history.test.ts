// @vitest-environment jsdom
/** The history by audit and by site: a change against an audit of the same kind, and nothing unknown written as 0 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../src/types.js';
import { againOptions } from './components/AuditAgain.js';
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
beforeAll(() => {
  audited('shop.test', 1, 70, true);
  firstPage = audited('shop.test', 2, 95, false);
  crawled = audited('shop.test', 3, 74, true);
  onePage = audited('shop.test', 4, 93, false);
  stopped = audited('shop.test', 5, 0, true, 'interrupted');
  audited('x.test', 1, 88, true);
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
    await click(await until(() => [...document.querySelectorAll<HTMLElement>('#screen button, #screen a')].find((one) => one.textContent === 'Sites 2')));
    await until(() => $('.tbl-sites tbody tr'));
    expect(window.location.search).toBe('?view=sites');
    expect(document.querySelectorAll('.tbl-sites tbody tr')).toHaveLength(2);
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

  it('starts with the defaults without a record, one page as one page', () => {
    expect(againOptions(detail(undefined))).toEqual({ ...DEFAULTS, crawl: true });
    expect(againOptions(detail(undefined, false))).toEqual({ ...DEFAULTS, crawl: false });
  });
});
