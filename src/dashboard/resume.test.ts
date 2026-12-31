/**
 * A crawl cut short, continued: stored with its whole run profile from the
 * start, and resumable whichever surface ran it and whichever resumes it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { runProfileOf, type AuditorOptions } from '../audit/auditor.js';
import { auditorOptionsOf, runSettingsOf, type RunSettings } from '../config/run-settings.js';
import { getDefaultConfig } from '../config/defaults.js';
import { SCORING_VERSION } from '../scoring/scoring.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/audits-db/index.js';
import { openInterrupted, resumeCommand } from '../storage/run-journal.js';
import { storeCrawl } from '../storage/stored-crawl.js';
import { AuditSession, type AuditSessionOptions } from './audit-session.js';
import { compareRunProfiles } from '../storage/audits-db/run-profile.js';
import { getAuditDetail } from './queries.js';

const PAGES = 12;
let server: http.Server;
let base: string;
let delay = 0;
let asked: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const match = /^\/(?:p\/(\d+))?$/.exec(req.url ?? '');
    if (!match) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>');
    if (req.method === 'GET' && String(req.headers.accept).startsWith('text/html')) asked.push(`${req.url} ${req.headers['user-agent']}`);
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ');
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Page ${match[1]}</title></head><body><main><h1>Page</h1>${links}</main></body></html>`);
    }, delay);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  closeAuditsDatabase();
  server?.close();
});
afterEach(() => {
  delay = 0;
  asked = [];
  for (const { audit_id } of getAuditsDatabase().getDb().prepare('SELECT audit_id FROM audits').all() as Array<{ audit_id: string }>) {
    getAuditsDatabase().deleteAudit(audit_id);
  }
});

const engine: AuditorOptions = { externalLinks: { enabled: false }, disableRules: ['geo-*'], ruleOptions: { 'core-title-length': { max: 70 } } };

/** Start a crawl in a session and cancel it once some pages are in */
async function cutShort(options: Partial<AuditSessionOptions> = {}): Promise<{ session: AuditSession; auditId: string }> {
  delay = 40;
  const session = new AuditSession({ source: 'dashboard', auditorOptions: engine, ...options });
  const stop = session.subscribe((state) => {
    if (state.status === 'running' && (state.crawl?.crawled ?? 0) >= 4) session.cancel();
  });
  await expect(session.start({ url: base, crawl: true, maxPages: PAGES, concurrency: 1, crawlSitemapUrls: false })).rejects.toThrow();
  stop();
  delay = 0;
  return { session, auditId: session.getState().auditId! };
}

describe('the run profile of an audit cut short', () => {
  it('is whole from the moment its row exists, whoever starts it', () => {
    const run = runProfileOf(engine, { crawl: true, maxPages: PAGES, concurrency: 2 });
    const { writer, journal } = storeCrawl(base, { run }, runSettingsOf(engine, { maxPages: PAGES, concurrency: 2, saveHtml: true }));
    expect(getAuditsDatabase().getAudit(writer.auditId)!.run).toMatchObject({
      crawl: true,
      scoringVersion: SCORING_VERSION,
      enableRules: [],
      disableRules: ['geo-*'],
      checkSitemapUrls: true,
      crawlSitemapUrls: true,
    });
    writer.interrupt(true);
    journal!.close();
  });

  it('is the profile the finished run would have had', async () => {
    const { session, auditId } = await cutShort();
    const cut = getAuditsDatabase().getAudit(auditId)!.run;
    await session.start({ url: base, crawl: true, maxPages: PAGES, concurrency: 1, crawlSitemapUrls: false });
    const whole = getAuditsDatabase().getAudit(session.getState().auditId!)!.run;
    expect(compareRunProfiles(cut, whole)).toEqual([]);
    expect(cut).toEqual(whole);
  }, 60_000);
});

describe('what a run records of how it was asked for', () => {
  it('says on or off for the crawl-delay, the time limit and the link checks, whoever starts it', () => {
    const at = { crawl: true, maxPages: PAGES, concurrency: 1 };
    expect(runProfileOf(engine, at)).toMatchObject({ ignoreCrawlDelay: false, maxDuration: null, refresh: false });
    const asked = auditorOptionsOf({ config: getDefaultConfig(), flags: { ignoreCrawlDelay: true, maxDuration: 90 } }, true);
    expect(runProfileOf(asked, at)).toMatchObject({ ignoreCrawlDelay: true, maxDuration: 90, refresh: true });
    // A single page waits for nothing and has no limit
    const page = runProfileOf(asked, { ...at, crawl: false });
    expect(page.refresh).toBe(true);
    expect(page).not.toHaveProperty('ignoreCrawlDelay');
    expect(page).not.toHaveProperty('maxDuration');
    // They are for starting it again: Compare makes no difference of them
    expect(compareRunProfiles(runProfileOf(engine, at), { ...runProfileOf(engine, at), ignoreCrawlDelay: true, maxDuration: 90, refresh: true })).toEqual([]);
  });

  it('keeps them in the audit of a dashboard crawl, and through a resume', async () => {
    delay = 40;
    const session = new AuditSession({ source: 'dashboard', auditorOptions: engine });
    const stop = session.subscribe((state) => {
      if (state.status === 'running' && (state.crawl?.crawled ?? 0) >= 4) session.cancel();
    });
    await expect(session.start({ url: base, crawl: true, maxPages: PAGES, concurrency: 1, ignoreCrawlDelay: true, maxDuration: 900, refresh: true })).rejects.toThrow();
    stop();
    delay = 0;
    const auditId = session.getState().auditId!;
    const recorded = { ignoreCrawlDelay: true, maxDuration: 900, refresh: true };
    expect(getAuditsDatabase().getAudit(auditId)!.run).toMatchObject(recorded);
    await session.resume(auditId);
    expect(getAuditsDatabase().getAudit(auditId)).toMatchObject({ status: 'completed', run: recorded });
  }, 60_000);
});

describe('run settings', () => {
  it('come back as the engine options they were written from', () => {
    const options: AuditorOptions = {
      ...engine,
      categories: ['core'],
      measureCwv: true,
      phoneLayout: true,
      staging: true,
      hosts: ['a.test'],
      excludeHosts: ['b.test'],
      includeSubdomains: true,
      maxPagesPerHost: 5,
      maxDurationMs: 60_000,
      respectCrawlDelay: false,
      checkSitemapUrls: false,
      perHostDelayMs: 700,
      urlFilter: { exclude: ['/x/**'] },
    };
    const settings = JSON.parse(JSON.stringify(runSettingsOf(options, { maxPages: 9, concurrency: 2, saveHtml: true }))) as RunSettings;
    const back = auditorOptionsOf(settings);
    const { externalLinks: links, urlFilter, ...rest } = options;
    expect(back).toMatchObject({ ...rest, urlFilter, delayMs: 0, externalLinks: { enabled: links!.enabled, cacheTtlDays: 0 } });
    const at = { crawl: true, maxPages: 9, concurrency: 2 };
    expect(runProfileOf(back, at)).toEqual(runProfileOf(options, at));
  });
});

describe('resuming', () => {
  it('is offered on the page of a run whose process was killed while the database was open', () => {
    const db = getAuditsDatabase();
    const run = runProfileOf(engine, { crawl: true, maxPages: PAGES, concurrency: 1 });
    const { writer, journal } = storeCrawl(base, { run }, runSettingsOf(engine, { maxPages: PAGES, concurrency: 1, saveHtml: false }));
    expect(getAuditDetail(db, writer.auditId)!.audit.status).toBe('running');
    // No process has this pid: the writer is gone and never said so
    db.getDb().prepare('UPDATE audits SET writer_pid = 2147483646 WHERE audit_id = ?').run(writer.auditId);
    expect(getAuditDetail(db, writer.auditId)!.audit.status).toBe('interrupted');
    journal!.close();
  });

  it('goes on from the pages a dashboard, desktop or MCP crawl had, in the same audit', async () => {
    const { session, auditId } = await cutShort();
    expect(session.getState()).toMatchObject({ status: 'cancelled', auditId, resumable: true });
    const db = getAuditsDatabase();
    const { resume } = getAuditDetail(db, auditId)!;
    expect(resume).toEqual({ pages: expect.any(Number), command: resumeCommand(base) });
    // The journal says what `audit --resume` needs
    const found = openInterrupted(db, auditId)!;
    expect((found.journal.settings as RunSettings).config.crawler.max_pages).toBe(PAGES);
    found.journal.close();

    asked = [];
    const outcome = await session.resume(auditId);
    expect(outcome.saved?.auditId).toBe(auditId);
    expect(outcome.result.crawledPages).toBe(PAGES);
    // At most the page in flight is asked for again
    expect(asked.length).toBeLessThanOrEqual(PAGES - resume!.pages);
    const audit = getAuditDetail(db, auditId)!;
    expect(audit.audit).toMatchObject({ status: 'completed', pagesAudited: PAGES, source: 'dashboard' });
    expect(audit.audit.run).toMatchObject({ disableRules: ['geo-*'], crawlSitemapUrls: false });
    expect(audit.resume).toBeUndefined();
    expect(() => session.resume(auditId)).toThrow(/no interrupted crawl/);
  }, 60_000);

  it('continues a crawl the CLI started, with its settings and past the form limits', async () => {
    const config = getDefaultConfig();
    config.crawler.max_pages = 3000;
    config.crawler.per_host_delay_ms = 0;
    config.crawler.delay_ms = 0;
    config.crawler.user_agent = 'FirstRun/1.0';
    config.external_links.enabled = false;
    const settings: RunSettings = { config, flags: { categories: ['core'] } };
    const run = runProfileOf(auditorOptionsOf(settings), { crawl: true, maxPages: 3000, concurrency: 3 });
    const { writer, journal } = storeCrawl(base, { source: 'cli', run }, settings);
    writer.interrupt(true);
    journal!.close();
    const session = new AuditSession({ source: 'desktop' });
    const done = session.resume(writer.auditId);
    expect(session.getState().args).toMatchObject({ maxPages: 3000, categories: ['core'], maxDuration: null });
    await done;
    expect(getAuditsDatabase().getAudit(writer.auditId)).toMatchObject({ status: 'completed', source: 'cli', pagesAudited: PAGES + 1 });
    expect(asked.every((request) => request.endsWith('FirstRun/1.0'))).toBe(true);
  }, 60_000);

  it('says what this app cannot do, and the command that can', () => {
    const settings: RunSettings = { config: getDefaultConfig(), flags: { cwv: true, mobile: true } };
    const run = runProfileOf(auditorOptionsOf(settings), { crawl: true, maxPages: 10, concurrency: 3 });
    const { writer, journal } = storeCrawl(base, { run }, settings);
    writer.interrupt(true);
    journal!.close();
    const session = new AuditSession({ source: 'desktop', capabilities: { mobileParity: false } });
    let refused: { message?: string; hint?: string } = {};
    try {
      void session.resume(writer.auditId);
    } catch (error) {
      refused = error as typeof refused;
    }
    expect(refused.message).toContain('second render as a phone');
    expect(refused.hint).toContain(resumeCommand(base));
    expect(session.isRunning()).toBe(false);
  });

  it('quotes a URL a shell would take apart', () => {
    expect(resumeCommand('https://a.test/x')).toBe('seomator audit https://a.test/x --crawl --resume');
    expect(resumeCommand('https://a.test/?a=1&b=2')).toBe("seomator audit 'https://a.test/?a=1&b=2' --crawl --resume");
  });
});
