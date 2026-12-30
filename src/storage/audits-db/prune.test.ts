/**
 * `seomator db prune` deletes a user's history, so what it leaves alone is
 * tested as closely as what it takes. Temporary databases only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AuditsDatabase, closeAuditsDatabase } from './index.js';
import { compactAudits, pruneAudits, selectPrunable } from './prune.js';
import { RunJournal } from '../run-journal.js';
import { parseAge, runDbPrune, type DbPruneOptions } from '../../commands/db-prune.js';

const DAY = 86_400_000;
const NOW = Date.now();
const cleanups: Array<() => void> = [];
const home = process.env.SEOMATOR_HOME;
afterEach(() => {
  vi.restoreAllMocks();
  cleanups.splice(0).forEach((cleanup) => cleanup());
  if (home === undefined) delete process.env.SEOMATOR_HOME;
  else process.env.SEOMATOR_HOME = home;
  process.exitCode = undefined;
});

function open(): AuditsDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-prune-'));
  const db = AuditsDatabase.open(path.join(dir, 'audits.db'));
  cleanups.push(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

/** An audit that ended `daysAgo` days ago, with one page of HTML */
function add(db: AuditsDatabase, auditId: string, daysAgo: number | null, status = 'completed', domain = 'a.com'): string {
  db.createAudit({ auditId, domain, startUrl: `https://${domain}/` });
  const at = daysAgo === null ? null : new Date(NOW - daysAgo * DAY).toISOString().slice(0, 19).replace('T', ' ');
  db.getDb().prepare('UPDATE audits SET status = ?, started_at = ?, completed_at = ? WHERE audit_id = ?').run(status, at, at, auditId);
  const crawl = db.html.begin(auditId, domain);
  db.html.write(crawl, `https://${domain}/`, db.html.prepare(`<p>${auditId}</p>`));
  return auditId;
}
const ids = (audits: Array<{ auditId: string }>) => audits.map((a) => a.auditId);
const stored = (db: AuditsDatabase) => db.getDb().prepare('SELECT audit_id FROM audits ORDER BY audit_id').pluck().all();

describe('what is selected', () => {
  it('is by age, by number for each domain, or both', () => {
    const db = open();
    for (const [id, days] of [['a1', 1], ['a2', 40], ['a3', 50], ['a4', 60]] as const) add(db, id, days);
    add(db, 'b1', 100, 'completed', 'b.com');

    expect(ids(selectPrunable(db, { olderThanMs: 45 * DAY }, NOW).remove)).toEqual(['a4', 'a3', 'b1']);
    expect(ids(selectPrunable(db, { keepLatest: 1 }, NOW).remove)).toEqual(['a4', 'a3', 'a2']);
    expect(ids(selectPrunable(db, { olderThanMs: 45 * DAY, keepLatest: 3 }, NOW).remove)).toEqual(['a4']);
    expect(() => selectPrunable(db, {}, NOW)).toThrow();
    expect(stored(db)).toHaveLength(5);
  });

  it('is never a running audit, nor an interrupted one that can go on', () => {
    const db = open();
    add(db, 'running', 400, 'running');
    add(db, 'resumable', 400, 'interrupted');
    RunJournal.create(db, 'resumable', {})!.close();
    add(db, 'stuck', 400, 'interrupted');

    const { remove, inUse } = selectPrunable(db, { olderThanMs: DAY }, NOW);
    expect(ids(remove)).toEqual(['stuck']);
    expect(ids(inUse).sort()).toEqual(['resumable', 'running']);
  });

  it('does not let interrupted crawls push out complete ones', () => {
    const db = open();
    add(db, 'done', 30);
    add(db, 'cut-1', 2, 'interrupted');
    add(db, 'cut-2', 1, 'interrupted');
    expect(ids(selectPrunable(db, { keepLatest: 1 }, NOW).remove)).toEqual(['cut-1']);
  });

  it('is not an audit whose date is unknown, when age decides', () => {
    const db = open();
    add(db, 'undated', null);
    expect(selectPrunable(db, { olderThanMs: DAY }, NOW).remove).toEqual([]);
  });
});

describe('removing', () => {
  it('takes the audit and its HTML, and nothing else', () => {
    const db = open();
    add(db, 'old', 90);
    add(db, 'new', 1);
    expect(ids(pruneAudits(db, selectPrunable(db, { olderThanMs: 30 * DAY }, NOW).remove))).toEqual(['old']);
    expect(stored(db)).toEqual(['new']);
    expect(db.html.pages('old')).toEqual([]);
    expect(db.html.page('new', 'https://a.com/')?.html).toBe('<p>new</p>');
  });

  it('leaves one that was resumed after the list was read', () => {
    const db = open();
    add(db, 'old', 90, 'interrupted');
    const { remove } = selectPrunable(db, { olderThanMs: DAY }, NOW);
    db.getDb().prepare("UPDATE audits SET status = 'running'").run();
    expect(pruneAudits(db, remove)).toEqual([]);
    expect(stored(db)).toEqual(['old']);
  });
});

describe('giving the space back', () => {
  it('makes the file smaller, but not while an audit runs', () => {
    const db = open();
    add(db, 'old', 90);
    db.getDb().exec("CREATE TABLE filler (x); INSERT INTO filler VALUES (zeroblob(500000)); DROP TABLE filler;");
    add(db, 'busy', 0, 'running');
    expect(compactAudits(db)).toBeNull();

    db.getDb().prepare("UPDATE audits SET status = 'completed'").run();
    expect(compactAudits(db)).toBeGreaterThan(400_000);
    expect(stored(db)).toEqual(['busy', 'old']);
  });

  it('is left for later when another process is writing', () => {
    const db = open();
    const other = AuditsDatabase.open(db.getDb().name);
    other.getDb().exec('BEGIN IMMEDIATE');
    expect(compactAudits(db)).toBeNull();
    other.getDb().exec('ROLLBACK');
    other.close();
  });
});

describe('the command', () => {
  async function run(options: Partial<DbPruneOptions>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-prune-home-'));
    process.env.SEOMATOR_HOME = dir;
    const seed = AuditsDatabase.open(path.join(dir, 'audits.db'));
    add(seed, 'old', 90);
    add(seed, 'new', 1);
    seed.close();
    const text: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...line) => void text.push(line.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...line) => void text.push(line.join(' ')));
    const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      closeAuditsDatabase();
      await runDbPrune({ dryRun: false, yes: false, ...options });
    } finally {
      if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
    }
    const after = AuditsDatabase.open(path.join(dir, 'audits.db'));
    const left = stored(after);
    after.close();
    fs.rmSync(dir, { recursive: true, force: true });
    return { text: text.join('\n'), left, exitCode: process.exitCode };
  }

  it('needs a criterion', async () => {
    const { left, exitCode } = await run({ yes: true });
    expect(exitCode).toBe(2);
    expect(left).toEqual(['new', 'old']);
  });

  it('deletes nothing without --yes when there is nobody to ask', async () => {
    const { text, left, exitCode } = await run({ olderThan: 30 * DAY });
    expect(exitCode).toBe(2);
    expect(text).toContain('--yes');
    expect(left).toEqual(['new', 'old']);
  });

  it('lists what it would delete on a dry run, --yes or not', async () => {
    const { text, left } = await run({ olderThan: 30 * DAY, dryRun: true, yes: true });
    expect(text).toContain('Would remove 1 audit');
    expect(text).toMatch(/old .*https:\/\/a\.com\//);
    expect(left).toEqual(['new', 'old']);
  });

  it('deletes with --yes', async () => {
    const { text, left, exitCode } = await run({ olderThan: 30 * DAY, yes: true });
    expect(text).toContain('Removed 1 audit.');
    expect(left).toEqual(['new']);
    expect(exitCode).toBeUndefined();
  });

  it('reads ages in hours, days and weeks only', () => {
    expect([parseAge('48h'), parseAge('90d'), parseAge('2w')]).toEqual([2 * DAY, 90 * DAY, 14 * DAY]);
    for (const wrong of ['90', '6m', '0d', '-1d', '1.5d', '', 'd']) expect(() => parseAge(wrong)).toThrow();
  });
});
