/** Two audits of one minute show their seconds wherever they are named together; all others read as before */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { sharesMinute } from '@core/shared/shared-minute.js';
import { formatDate as cliDate } from '@core/commands/compare.js';
import { printHistory } from '@core/commands/site-views.js';
import { summaryOf } from '@core/dashboard/queries.js';
import { getRuleHistory } from '@core/dashboard/site-views.js';
import { HtmlRecorder } from '@core/storage/html-recorder.js';
import { saveLinkedAudit, tempDatabase } from '@core/storage/audits-db/test-fixtures.js';
import { AuditPickers } from './components/compare/AuditPickers.js';
import { drawSection } from './components/page-panel/test-panel.js';
import { shortDate } from './components/source/SourceTools.js';
import { whyMissing } from './components/source/useSource.js';
import { formatDate } from './lib/format.js';
import { readingsOf } from './lib/issue-history.js';
import { CheckHistory } from './pages/IssueHistoryPage.js';

const SITE = 'https://minute.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);

const [first, second] = ['<h1>Old</h1>', '<h1>New</h1>'].map((source) => {
  const auditId = saveLinkedAudit(db, SITE);
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: false, crawlsPerSite: 5, maxBytes: 1024 ** 3 }, { auditId, url: SITE, crawl: true })!;
  recorder.add(SITE, () => ({ source }));
  recorder.finish();
  return auditId;
}) as [string, string];
const at = (time: string) => new Date(`2026-12-27T${time}`).toISOString();
const start = (...times: [string, string]) =>
  times.forEach((time, i) => db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(at(time), [first, second][i]));
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** What each place says of the two audits */
const places: Record<string, () => string> = {
  'Compare header': () => {
    const [previous, current] = [first, second].map((id) => summaryOf(db, db.getAudit(id)!));
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AuditPickers, { current: current!, previous: previous! })));
  },
  'page Changes': () => words(drawSection(db, second, SITE, 'changes')),
  'page History': () => words(drawSection(db, second, SITE, 'history')),
  'Issue history': () => {
    const history = getRuleHistory(db, second)!;
    const rule = history.rules[0]!;
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CheckHistory, { auditId: second, history, readings: readingsOf(history, rule), ruleId: rule.ruleId, by: 'pages' })));
  },
};

describe('sharesMinute', () => {
  it('asks for another audit in the same minute, not for the audit itself', () => {
    const own = at('10:15:12');
    expect(sharesMinute(own, [own])).toBe(false);
    expect(sharesMinute(own, [own, at('10:15:40'), null, undefined])).toBe(true);
    // Less than a minute apart, and still told apart by the minute
    expect(sharesMinute(own, [at('10:14:59'), at('10:16:00')])).toBe(false);
    expect(sharesMinute(new Date(own), [at('10:15:40')])).toBe(true);
  });
});

describe('two audits named together', () => {
  it.each(Object.keys(places))('%s shows seconds on both when they share a minute', (place) => {
    start('10:15:12', '10:15:40');
    expect(places[place]!()).toContain('10:15:12 AM');
    expect(places[place]!()).toContain('10:15:40 AM');
  });

  it.each(Object.keys(places))('%s keeps the format of today in different minutes', (place) => {
    start('10:15:12', '10:16:40');
    const said = places[place]!();
    expect(said).toContain('Dec 27, 2026, 10:15 AM');
    expect(said).toContain('Dec 27, 2026, 10:16 AM');
    expect(said).not.toMatch(/10:1\d:\d\d/);
  });

  it('formatDate, the short date of the source view and its reasons', () => {
    const [a, b, later] = [at('10:15:12'), at('10:15:40'), at('10:16:40')];
    expect(formatDate(a)).toBe('Dec 27, 2026, 10:15 AM');
    expect(formatDate(a, [a, later])).toBe('Dec 27, 2026, 10:15 AM');
    expect(formatDate(a, [b])).toBe('Dec 27, 2026, 10:15:12 AM');
    const now = new Date('2026-12-28T12:00:00');
    expect(shortDate(a, [a, b], now)).toMatch(/10:15:12/);
    expect(shortDate(a, [a, later], now)).toMatch(/10:15(?!:)/);
    const missing = { side: { startedAt: a }, removedReason: null, known: true, which: 'before' } as unknown as Parameters<typeof whyMissing>[0];
    expect(JSON.stringify(whyMissing({ ...missing, shown: [a, b] }))).toContain('10:15:12 AM');
    expect(JSON.stringify(whyMissing(missing))).toContain('10:15 AM');
  });
});

describe('the command line', () => {
  it('shows seconds on the two of one minute and pads the others under them', () => {
    const [a, b, later] = [at('10:15:12'), at('10:15:40'), at('10:16:40')].map((time) => new Date(time)) as [Date, Date, Date];
    expect(cliDate(a, [b])).toBe('2026-12-27 10:15:12');
    expect(cliDate(a, [a, later])).toBe('2026-12-27 10:15');
    expect([a, b, later].map((date) => cliDate(date, [a, b, later]))).toEqual(['2026-12-27 10:15:12', '2026-12-27 10:15:40', '2026-12-27 10:16   ']);
  });

  it('does so in the history of one check', () => {
    const lines = () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const history = getRuleHistory(db, second)!;
      printHistory({ ...history, rules: history.rules.slice(0, 1) }, { one: true }, cliDate);
      const said = log.mock.calls.flat().join('\n');
      log.mockRestore();
      return said;
    };
    start('10:15:12', '10:15:40');
    expect(lines()).toMatch(/10:15:12[\s\S]*10:15:40/);
    start('10:15:12', '10:16:40');
    expect(lines()).not.toMatch(/10:1\d:\d\d/);
  });
});
