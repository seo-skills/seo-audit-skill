/**
 * The answers a stored crawl has had from the site, for `audit --resume` and
 * the Resume button of the dashboard and the desktop app.
 *
 * One SQLite file for each running crawl, `$SEOMATOR_HOME/runs/<audit id>.db`,
 * beside the audit's row in audits.db: the run's settings, and each page's
 * response and render as they came. It is deleted when the crawl completes,
 * and kept for a week when it does not. A file of its own because it holds
 * whole pages: rows deleted from audits.db would leave it that much larger.
 *
 * Only answers that say something about the page are kept. An error, a rate
 * limit or a 5xx is asked for again, and so is a URL with credentials, which
 * are never written to disk. The file is readable by its owner alone.
 *
 * `seomator crawl`, which has no audit, keeps the same file beside its crawls
 * (`crawl-resume.ts`).
 *
 * Nothing here fails a run: a journal that cannot be written stops growing,
 * and a later `--resume` asks the site for the rest.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type Database from 'better-sqlite3';
import { openDatabase } from './open-database.js';
import type { FetchResult } from '../crawler/fetcher.js';
import type { PageRenderResult } from '../crawler/crawler.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import type { PageAnswers } from '../pages/page-answers.js';
import { AuditError, type AuditErrorCode } from '../shared/errors.js';
import type { AuditsDatabase } from './audits-db/index.js';
import { parseHtml } from '../pages/parse-html.js';

/** How long an interrupted crawl can be continued */
export const KEEP_JOURNAL_DAYS = 7;
/** How long an answer waits for the ones before it, should one never be asked for */
const OUT_OF_ORDER_AFTER_MS = 250;

type Kind = 'page' | 'render';

/** What a run was started with; `settings` is its caller's */
interface JournalHead {
  startedAt: number;
  settings: unknown;
}

function runsDir(db: AuditsDatabase): string {
  return path.join(path.dirname(db.path), 'runs');
}

/** Delete a journal with SQLite's own files beside it */
export function removeJournalFile(file: string): void {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
}

export class RunJournal implements PageAnswers {
  private readonly find;
  private readonly read;
  private readonly add;
  /** The kept answers not yet given out, in the order they came */
  private readonly order: number[];
  /** The last of them; later ones are this run's own */
  private readonly last: number;
  private position = 0;
  /** Where {@link nextPage} looks from: everything before was given out, or is a render */
  private ahead = 0;
  private readonly nameOf;
  private readonly waiting = new Map<number, () => void>();
  private timer: NodeJS.Timeout | undefined;
  private readonly given = new Set<number>();
  private broken = false;

  private constructor(
    private readonly file: string,
    private readonly db: Database.Database,
    /** When the run first started; "now" to every rule that reads a date */
    readonly startedAt: number,
    /** What the run was started with */
    readonly settings: unknown
  ) {
    this.find = db.prepare('SELECT seq FROM answers WHERE kind = ? AND url = ?').pluck();
    this.read = db.prepare('SELECT body FROM answers WHERE seq = ?').pluck();
    this.nameOf = db.prepare('SELECT kind, url FROM answers WHERE seq = ?');
    this.add = db.prepare('INSERT OR IGNORE INTO answers (kind, url, body) VALUES (?, ?, ?)');
    this.order = db.prepare('SELECT seq FROM answers ORDER BY seq').pluck().all() as number[];
    this.last = this.order.at(-1) ?? 0;
  }

  /**
   * Start the journal of a crawl stored as `auditId`.
   *
   * @param settings - What the run needs to be started again; stored as JSON
   * @returns null when the file cannot be written
   */
  static create(audits: AuditsDatabase, auditId: string, settings: unknown): RunJournal | null {
    return RunJournal.createAt(path.join(runsDir(audits), `${auditId}.db`), settings);
  }

  /** Start a journal at a path of its caller's */
  static createAt(file: string, settings: unknown): RunJournal | null {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      // Created here, so it is never readable by others, not even at first
      fs.closeSync(fs.openSync(file, 'wx', 0o600));
      const db = openDatabase(file);
      // Survives a killed process; a power cut may lose it, and the run asks again
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = OFF');
      db.exec(`
        CREATE TABLE head (json TEXT NOT NULL);
        CREATE TABLE answers (seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, url TEXT NOT NULL, body BLOB NOT NULL, UNIQUE (kind, url));
      `);
      const head: JournalHead = { startedAt: Date.now(), settings };
      db.prepare('INSERT INTO head (json) VALUES (?)').run(JSON.stringify(head));
      return new RunJournal(file, db, head.startedAt, settings);
    } catch {
      return null;
    }
  }

  /** The journal of an interrupted crawl; null when there is none to read */
  static open(audits: AuditsDatabase, auditId: string): RunJournal | null {
    return RunJournal.openAt(path.join(runsDir(audits), `${auditId}.db`));
  }

  /** The journal at a path; null when there is none to read */
  static openAt(file: string): RunJournal | null {
    if (!fs.existsSync(file)) return null;
    let db: Database.Database | undefined;
    try {
      db = openDatabase(file, { fileMustExist: true });
      db.pragma('synchronous = OFF');
      const head = JSON.parse(db.prepare('SELECT json FROM head').pluck().get() as string) as JournalHead;
      return new RunJournal(file, db, head.startedAt, head.settings);
    } catch {
      db?.close();
      return null;
    }
  }

  /**
   * Write new settings over the ones that were read.
   *
   * @returns False when another process changed them since
   */
  claim(settings: unknown): boolean {
    const head = (value: unknown) => JSON.stringify({ startedAt: this.startedAt, settings: value } satisfies JournalHead);
    try {
      return this.db.prepare('UPDATE head SET json = ? WHERE json = ?').run(head(settings), head(this.settings)).changes > 0;
    } catch {
      return false;
    }
  }

  /** How many pages the earlier run got */
  get pages(): number {
    return this.db.prepare("SELECT COUNT(*) FROM answers WHERE kind = 'page'").pluck().get() as number;
  }

  has(url: string): boolean {
    return this.seqOf('page', url) !== undefined;
  }

  nextPage(): string | undefined {
    for (; this.ahead < this.order.length; this.ahead++) {
      const seq = this.order[this.ahead]!;
      if (this.given.has(seq)) continue;
      const kept = this.nameOf.get(seq) as { kind: Kind; url: string };
      if (kept.kind === 'page') return kept.url;
    }
    return undefined;
  }

  async page(url: string, load: () => Promise<FetchResult>): Promise<FetchResult> {
    const kept = await this.take('page', url);
    if (kept) {
      const answer = JSON.parse(kept) as Omit<FetchResult, '$'>;
      return { ...answer, $: parseHtml(answer.html) };
    }
    const { $, ...answer } = await load();
    if (answer.statusCode !== 429 && answer.statusCode < 500) this.keep('page', url, answer);
    return { ...answer, $ };
  }

  async render(url: string, load: () => Promise<PageRenderResult>): Promise<PageRenderResult> {
    const kept = await this.take('render', url);
    if (kept) return JSON.parse(kept) as PageRenderResult;
    const render = await load();
    if (!render.problem) this.keep('render', url, render);
    return render;
  }

  /** The kept answer's place, unless it was given out or this run got it: a page asked for again is asked of the site */
  private seqOf(kind: Kind, url: string): number | undefined {
    if (this.last === 0) return undefined;
    const seq = this.find.get(kind, url) as number | undefined;
    return seq !== undefined && seq <= this.last && !this.given.has(seq) ? seq : undefined;
  }

  /** The kept answer, once every answer that came before it was given out */
  private async take(kind: Kind, url: string): Promise<string | undefined> {
    const seq = this.seqOf(kind, url);
    if (seq === undefined) return undefined;
    this.given.add(seq);
    await new Promise<void>((resolve) => {
      this.waiting.set(seq, resolve);
      this.release();
    });
    return zlib.gunzipSync(this.read.get(seq) as Buffer).toString('utf8');
  }

  /**
   * Let the next answer go, one at a time: the crawl queues a page's links
   * before it sees the next page, as it did the first time. An answer whose
   * turn it is may never be asked for (its page was found through one that
   * now answers differently), so the others wait for it a moment only.
   */
  private release(): void {
    const next = this.order[this.position];
    const resolve = next !== undefined ? this.waiting.get(next) : undefined;
    if (resolve) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.waiting.delete(next!);
      this.position++;
      resolve();
      if (this.waiting.size > 0) setImmediate(() => this.release());
    } else if (this.waiting.size > 0 && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        const first = Math.min(...this.waiting.keys());
        while (this.order[this.position] !== undefined && this.order[this.position]! < first) this.position++;
        // One passed over before, asked for after all
        if (this.order[this.position] !== first) this.order.splice(this.position, 0, first);
        this.release();
      }, OUT_OF_ORDER_AFTER_MS);
    }
  }

  private keep(kind: Kind, url: string, answer: unknown): void {
    if (this.broken || stripUserinfo(url) !== url) return;
    try {
      this.add.run(kind, url, zlib.gzipSync(JSON.stringify(answer), { level: 1 }));
    } catch {
      this.broken = true;
    }
  }

  /** Leave the file for a later `--resume` */
  close(): void {
    clearTimeout(this.timer);
    try {
      this.db.close();
    } catch {
      // Nothing more to write
    }
  }

  /** The crawl is complete: nothing to continue */
  remove(): void {
    this.close();
    removeJournalFile(this.file);
  }
}

/** Failures of the start page itself: asked again, it would end the run again */
const START_PAGE_FAILURES: ReadonlySet<string> = new Set<AuditErrorCode>(['http-error', 'non-html', 'redirect-loop', 'too-many-redirects']);

/**
 * Whether a run that `error` ended can go on from the answers its journal
 * kept. A start page with nothing to audit is an answer too: kept as an
 * interrupted crawl, every `--resume` would read it back and fail on it.
 */
export function canContinue(journal: RunJournal | null | undefined, error: unknown): boolean {
  if (error instanceof AuditError && START_PAGE_FAILURES.has(error.code)) return false;
  return (journal?.pages ?? 0) > 0;
}

/** An interrupted crawl with the journal to continue it from */
export interface InterruptedCrawl {
  id: number;
  auditId: string;
  journal: RunJournal;
}

/** The last interrupted crawl of a start URL that can be continued, whichever surface ran it */
export function findInterrupted(audits: AuditsDatabase, startUrl: string): InterruptedCrawl | null {
  const same = (url: string) => {
    try {
      return new URL(url).href;
    } catch {
      return url;
    }
  };
  const rows = audits
    .getDb()
    .prepare("SELECT id, audit_id AS auditId, start_url AS startUrl FROM audits WHERE status = 'interrupted' ORDER BY id DESC")
    .all() as Array<{ id: number; auditId: string; startUrl: string }>;
  for (const row of rows) {
    if (same(row.startUrl) !== same(stripUserinfo(startUrl))) continue;
    const journal = RunJournal.open(audits, row.auditId);
    if (journal) return { id: row.id, auditId: row.auditId, journal };
  }
  return null;
}

/** One interrupted crawl by its audit's id; null when it is not interrupted, or has no journal */
export function openInterrupted(audits: AuditsDatabase, auditId: string): InterruptedCrawl | null {
  const row = audits.getAudit(auditId);
  if (row?.status !== 'interrupted') return null;
  const journal = RunJournal.open(audits, auditId);
  return journal && { id: row.id, auditId, journal };
}

/** How many pages an interrupted crawl can go on from; null when it cannot be continued */
export function resumablePages(audits: AuditsDatabase, auditId: string): number | null {
  const found = openInterrupted(audits, auditId);
  if (!found) return null;
  try {
    return found.journal.pages;
  } finally {
    found.journal.close();
  }
}

/** The command that continues an interrupted crawl from a terminal */
export function resumeCommand(startUrl: string): string {
  return `${auditCommand(startUrl)} --crawl --resume`;
}

/** The command that audits a URL */
export function auditCommand(url: string): string {
  return `seomator audit ${shellWord(url)}`;
}

/** Text as one word of a command line: quoted when a shell would read something in it, as `?` and `&` in a URL */
export function shellWord(text: string): string {
  return /^[\w:/.,@%+~-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/** Delete the journals no `--resume` will ask for: of audits that completed, are gone, or stopped over a week ago */
export function pruneJournals(audits: AuditsDatabase): void {
  let names: string[];
  try {
    names = fs.readdirSync(runsDir(audits));
  } catch {
    return;
  }
  const status = audits.getDb().prepare('SELECT status FROM audits WHERE audit_id = ?').pluck();
  for (const name of names) {
    if (!name.endsWith('.db')) continue;
    const file = path.join(runsDir(audits), name);
    try {
      const state = status.get(name.slice(0, -3));
      const old = Date.now() - fs.statSync(file).mtimeMs > KEEP_JOURNAL_DAYS * 86_400_000;
      if (state === 'running' || (state === 'interrupted' && !old)) continue;
      removeJournalFile(file);
    } catch {
      // Looked at again by the next crawl
    }
  }
}
