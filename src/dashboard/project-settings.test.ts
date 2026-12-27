/** A run started in the dashboard reads the project's configuration, and the session keeps its own protections. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditSession, SESSION_MAX_DURATION_MS, type AuditRunArgs } from './audit-session.js';
import { projectRun, projectSettings, settingsLost } from './project-settings.js';
import { getUserAgent } from '../crawler/user-agent.js';
import type { Auditor, AuditorOptions } from '../audit/auditor.js';
import type { AuditResult } from '../types.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seomator-project-'));
  file = join(dir, 'seomator.toml');
  vi.stubEnv('SEOMATOR_HOME', dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const TOML = `
[crawler]
exclude = ["/private/*"]
max_pages = 5000
max_duration_s = 80000
timeout_ms = 300000
user_agent = "ProjectBot/1.0"
include_subdomains = true
[rules]
disable = ["perf-*"]
[rules.override.core-title-present]
priority = "ignore"
[external_links]
enabled = false
[rule_options.core-description-length]
min_length = 77
[[custom.search]]
name = "Tracking"
text = "gtag("
`;

/** Starts a run and gives back what the engine and the store were handed */
async function started(toml: string | null, args: Partial<AuditRunArgs> = {}, auditorOptions = {}) {
  if (toml !== null) writeFileSync(file, toml);
  let engine: AuditorOptions = {};
  let saved: any;
  let userAgent = '';
  const result: AuditResult = {
    url: 'https://p.test/',
    overallScore: 50,
    categoryResults: [{ categoryId: 'core', score: 0, passCount: 0, warnCount: 0, failCount: 1, notMeasuredCount: 0, results: [{ ruleId: 'core-title-present', status: 'fail', score: 0, message: 'none', weight: 1 }] }],
    timestamp: '2026-01-01T00:00:00.000Z',
    crawledPages: 1,
  };
  const run = async () => {
    userAgent = getUserAgent();
    return result;
  };
  const session = new AuditSession({
    source: 'dashboard',
    project: () => projectRun(toml === null ? undefined : file),
    auditorOptions,
    createAuditor: (options) => {
      engine = options;
      return { audit: run, auditWithCrawl: run } as unknown as Auditor;
    },
    saveAudit: ((_result: unknown, options: unknown) => {
      saved = options;
      return { auditId: '2026-01-01-aaaaaa', domain: 'p.test' };
    }) as never,
  });
  await session.start({ url: 'https://p.test/', ...args });
  return { engine, saved, userAgent, result, args: session.getState().args! };
}

describe('a run started with a seomator.toml', () => {
  it('applies its rules, options, overrides, custom checks and link settings, and keeps which it was', async () => {
    const before = getUserAgent();
    const { engine, saved, userAgent, result } = await started(TOML);
    expect(engine).toMatchObject({
      urlFilter: { exclude: ['/private/*'] },
      disableRules: ['perf-*'],
      ruleOptions: { 'core-description-length': { min_length: 77 } },
      externalLinks: { enabled: false },
      custom: { search: [{ name: 'Tracking' }] },
    });
    expect(result.categoryResults[0]!.results[0]!.overridden).toEqual({ priority: 'ignore' });
    expect(userAgent).toBe('ProjectBot/1.0');
    expect(getUserAgent()).toBe(before);
    expect(saved.run.config.file).toMatch(/seomator\.toml$/);
    expect(Object.keys(saved.run.config.settings)).toEqual([
      'crawler.exclude',
      'crawler.user_agent',
      'rules.disable',
      'rules.override.core-title-present',
      'external_links.enabled',
      'rule_options.core-description-length',
      'custom.search "Tracking"',
    ]);
    // Names and fingerprints: what the file holds stays in the file
    expect(JSON.stringify(saved.run.config)).not.toMatch(/private|gtag|ProjectBot/);
  });

  it('cannot raise the bounds of a session, nor touch its network policy', async () => {
    const network = { mode: 'strict' as const };
    const { engine, args } = await started(`${TOML}\n[network]\nmode = "open"\n`, { crawl: true }, { network });
    expect(args).toMatchObject({ maxPages: 1000, timeout: 120_000, maxDuration: 3600 });
    expect(engine.maxDurationMs).toBeLessThanOrEqual(SESSION_MAX_DURATION_MS);
    expect(engine.network).toBe(network);
    expect((await started(TOML, { crawl: true })).engine.network).toBeUndefined();
  });

  it('gives way to what the run asks for, off as much as on', async () => {
    expect((await started(TOML, { crawl: true })).args.includeSubdomains).toBe(true);
    const { args } = await started(TOML, { crawl: true, includeSubdomains: false, maxPages: 7, timeout: 9000 });
    expect(args.includeSubdomains).toBeUndefined();
    expect(args).toMatchObject({ maxPages: 7, timeout: 9000 });
  });

  it('is refused, by the file\'s name, when the file does not mean what it says', async () => {
    await expect(started('[rules.override.no-such-rule]\npriority = "high"\n')).rejects.toThrow(/Invalid configuration \(.*seomator\.toml\).*no-such-rule/);
    await expect(started('[rules\n')).rejects.toThrow(/Failed to parse/);
    expect(projectSettings(file).problem).toContain('Failed to parse');
  });

  it('changes nothing where there is no file and no setting', async () => {
    const { engine, saved } = await started(null);
    expect(engine).not.toHaveProperty('urlFilter');
    expect(engine).not.toHaveProperty('delayMs');
    expect(saved.run).not.toHaveProperty('config');
  });
});

describe('what a run now would not apply of an earlier audit', () => {
  it('names a setting that is missing and one with another value', async () => {
    const { saved } = await started(TOML);
    const same = projectSettings(file, { run: saved.run });
    expect(same.lost).toEqual([]);
    writeFileSync(file, TOML.replace('"/private/*"', '"/other/*"').replace('priority = "ignore"', 'priority = "low"').replace('[external_links]\nenabled = false', ''));
    expect(projectSettings(file, { run: saved.run }).lost).toEqual([
      'crawler.exclude (another value now)',
      'rules.override.core-title-present (another value now)',
      'external_links.enabled',
    ]);
  });

  it('reads what an audit from before the configuration was kept still says', () => {
    const run = { enableRules: ['*'], disableRules: ['perf-*'], ruleOptions: { 'core-description-length': { min_length: 77 } } } as never;
    const extras = { overrides: { 'core-title-present': { priority: 'ignore' }, 'core-h1': { failCi: true } }, custom: { searches: [{ name: 'Tracking' }], extractions: [] } };
    expect(settingsLost({ run, extras }, undefined)).toEqual(['rules.disable', 'rules.override.core-title-present', 'rule_options.core-description-length', 'custom.search "Tracking"']);
    writeFileSync(file, TOML);
    expect(projectSettings(file, { run, extras }).lost).toEqual([]);
    expect(settingsLost({ run: null }, undefined)).toEqual([]);
  });
});
