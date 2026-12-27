/**
 * What `seomator crawl --resume` goes on from.
 *
 * `crawl` writes its pages when it ends, so one that was stopped left nothing.
 * While it runs, each page's answer is kept in a {@link RunJournal}, as for
 * `audit --crawl`, but beside the crawls it belongs to:
 * `.seomator/crawls/<crawl id>.resume.db`. Not in `$SEOMATOR_HOME/runs/`: a
 * crawl has no row in audits.db, and what is there without one is deleted.
 *
 * The file goes when the crawl completes, and a week after a stopped one last
 * wrote to it.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { SeomatorConfig } from '../config/schema.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { getCrawlsDir } from './paths.js';
import { KEEP_JOURNAL_DAYS, RunJournal, removeJournalFile } from './run-journal.js';

const SUFFIX = '.resume.db';
/** Silence after which a crawl on another machine is taken for dead; a process here can be asked */
const SILENT_AFTER_MS = 10 * 60_000;

/** What the first run was started with; a resumed one takes all of it */
export interface CrawlSettings {
  id: string;
  /** When the crawl started: stays the stored crawl's time */
  timestamp: string;
  url: string;
  maxPages: number;
  config: SeomatorConfig;
}

interface Owned extends CrawlSettings {
  /** The process that is writing, so two never write one journal */
  pid: number;
  host: string;
}

export interface CrawlJournal {
  journal: RunJournal;
  settings: CrawlSettings;
}

const owned = (settings: CrawlSettings): Owned => ({ ...settings, pid: process.pid, host: os.hostname() });

/** Start keeping a new crawl's answers; null when the file cannot be written, and the crawl then goes on without */
export function startCrawlJournal(baseDir: string, settings: CrawlSettings): RunJournal | null {
  const dir = getCrawlsDir(baseDir);
  try {
    // With the usual mode, as the crawl itself would: only the journal is private
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return null;
  }
  for (const file of journalFiles(dir)) {
    if (Date.now() - lastWrite(file) > KEEP_JOURNAL_DAYS * 86_400_000) removeJournalFile(file);
  }
  return RunJournal.createAt(path.join(dir, `${settings.id}${SUFFIX}`), owned(settings));
}

/** Take over the last stopped crawl of `url` stored under `baseDir`; null when there is none */
export function resumeCrawlJournal(baseDir: string, url: string): CrawlJournal | null {
  const dir = getCrawlsDir(baseDir);
  const found: Array<{ journal: RunJournal; settings: Owned }> = [];
  for (const file of journalFiles(dir)) {
    const journal = RunJournal.openAt(file);
    if (!journal) continue;
    const settings = journal.settings as Owned;
    if (sameUrl(settings.url, url) && !isRunning(settings, file)) found.push({ journal, settings });
    else journal.close();
  }
  found.sort((a, b) => b.journal.startedAt - a.journal.startedAt);
  let taken: CrawlJournal | null = null;
  for (const { journal, settings } of found) {
    // Fails when another process took it between the look and now
    if (!taken && journal.claim(owned(settings))) {
      const { pid: _pid, host: _host, ...first } = settings;
      // A crawl killed while it wrote its pages left half a file under this name
      fs.rmSync(path.join(dir, `${settings.id}.jsonl.partial`), { force: true });
      taken = { journal, settings: first };
    } else journal.close();
  }
  return taken;
}

function journalFiles(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((name) => name.endsWith(SUFFIX)).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

/** New answers are in the write-ahead log until it is folded in */
function lastWrite(file: string): number {
  return Math.max(...[file, `${file}-wal`].map((name) => fs.statSync(name, { throwIfNoEntry: false })?.mtimeMs ?? 0));
}

function isRunning({ pid, host }: Owned, file: string): boolean {
  if (host !== os.hostname()) return Date.now() - lastWrite(file) < SILENT_AFTER_MS;
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it is there, and another user's
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function sameUrl(a: string, b: string): boolean {
  const normal = (url: string) => (URL.canParse(url) ? new URL(url).href : url);
  return normal(stripUserinfo(a)) === normal(stripUserinfo(b));
}
