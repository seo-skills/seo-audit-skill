// @vitest-environment jsdom
/** Which configuration a run reads, what it did to a report, and what a repeated run would leave out */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyRuleOverrides } from '../src/rules/overrides.js';
import { projectSettings } from '../src/dashboard/project-settings.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { shellPath } from './lib/run-options.js';
import { $, click, close, control, open, text, type, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db, (earlier) => projectSettings(undefined, earlier));
const home = mkdtempSync(join(tmpdir(), 'seomator-settings-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const settings = (value: object) => writeFileSync(join(home, 'settings.json'), JSON.stringify(value));
beforeEach(() => {
  localStorage.clear();
  settings({});
  vi.stubEnv('SEOMATOR_HOME', home);
});
afterEach(() => {
  close();
  vi.unstubAllEnvs();
});

const fail = (ruleId: string) => ({ [ruleId]: [{ pageUrl: SITE, status: 'fail' as const }] });
const result = applyRuleOverrides(makeAuditResult(SITE, { core: { ...fail('core-title-present'), ...fail('core-h1-present'), ...fail('core-description-present') } }, 40), {
  'core-title-present': { priority: 'ignore' },
  'core-h1-present': { priority: 'high' },
});
const run = {
  crawl: false, maxPages: 1, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000,
  config: { file: '~/shop/seomator.toml', settings: { 'crawler.exclude': 'aaaaaaaa', 'rules.override.core-title-present': 'bbbbbbbb' } },
};
const { auditId } = saveAuditToDatabase(result, { db, run });

it('names the file an audit used, marks a fix it moved and lists what it hides', async () => {
  await open(`/audits/${auditId}`);
  await until(() => $('#fix-queue'));
  expect(text('header.border-b')).toContain('settings from ~/shop/seomator.toml');
  expect(document.querySelector('.queue')!.textContent).toContain('Moved up by config');
  expect(document.querySelector('#fix-core-title-present')).toBeNull();
  const ignored = $<HTMLDetailsElement>('#ignored-by-config')!;
  expect(ignored.open).toBe(false);
  expect(ignored.textContent).toContain('Ignored by config (1)');
  await click(ignored.querySelector('button')!);
  await until(() => $('#rule-core-title-present'));
});

it('says on Run again which of its settings the new run leaves out', async () => {
  await open(`/audits/${auditId}`);
  await click((await until(() => control('Run again…')))!);
  await until(() => $('#lost-settings'));
  expect(text('#lost-settings')).toContain('used 2 settings this run will not apply.crawler.exclude, rules.override.core-title-present');
  expect($('#project-in-use')).toBeNull();
  await click((await until(() => control('Project settings and command')))!);
  expect(text('#project-settings')).toContain('None: every check on its defaults');
});

it('asks a development server typed without a scheme over http, and any other site over https', async () => {
  await open('/run');
  const field = await until(() => $<HTMLInputElement>('form input[type=text], form input[type=url], form input:not([type])'));
  await click((await until(() => control('Project settings and command')))!);
  await type(field, '127.0.0.1:8791');
  await until(() => text('[aria-label="Same run from the terminal"]')?.includes('audit http://127.0.0.1:8791'));
  await type(field, 'example.com');
  await until(() => text('[aria-label="Same run from the terminal"]')?.includes('audit https://example.com'));
});

it('shows what the next run reads, and why it would be refused', async () => {
  settings({ crawler: { exclude: ['/cart/*'] } });
  await open('/run');
  await until(() => text('#project-in-use')?.includes('crawler.exclude'));
  expect($('#lost-settings')).toBeNull();
  settings({ external_links: { concurrency: 900 } });
  await open('/run');
  await until(() => text('#project-in-use [role=alert]')?.includes('external_links.concurrency'));
});

it('quotes a path for the shell and leaves its ~ to it', () => {
  expect(shellPath('~/shop/seomator.toml')).toBe('~/shop/seomator.toml');
  expect(shellPath("~/my shop's/seomator.toml")).toBe("~/'my shop'\\''s/seomator.toml'");
  expect(shellPath('/srv/a b.toml')).toBe("'/srv/a b.toml'");
});
