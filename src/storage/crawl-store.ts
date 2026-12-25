import * as fs from 'fs';
import * as path from 'path';
import type { PartialSeomatorConfig } from '../config/schema.js';
import type { CoreWebVitals } from '../types.js';
import { getCrawlsDir, generateId } from './paths.js';

/**
 * Stored page data from a crawl
 */
export interface StoredPage {
  url: string;
  status: number;
  html: string;
  headers: Record<string, string>;
  depth: number;
  loadTime: number;
  cwv?: CoreWebVitals;
}

/**
 * Stored crawl data
 */
export interface StoredCrawl {
  id: string;
  url: string;
  project: string;
  timestamp: string;
  config: PartialSeomatorConfig;
  pages: StoredPage[];
  stats: {
    totalPages: number;
    duration: number;
    errorCount: number;
  };
}

/** A stored crawl without its pages */
export type StoredCrawlHeader = Omit<StoredCrawl, 'pages'>;

/**
 * A stored crawl opened for reading. Its pages are read one at a time, so a
 * crawl larger than one JavaScript string can hold is read as easily as a
 * small one.
 */
export interface OpenedCrawl extends StoredCrawlHeader {
  /** Pages stored */
  pageCount: number;
  /** The stored pages, read from disk in crawl order */
  pages(): Generator<StoredPage>;
}

/**
 * Crawl summary for listing
 */
export interface CrawlSummary {
  id: string;
  url: string;
  project: string;
  timestamp: string;
  totalPages: number;
}

/*
 * The file format. `seomator crawl` writes `<id>.jsonl`: one JSON record per
 * line, so no single string has to hold every page's HTML (V8 caps a string
 * at about 512 MB, which a crawl of some 1,300 heavy pages passes).
 *
 *   {"kind":"crawl","version":2,"id":…,"url":…,"project":…,"timestamp":…,"config":{…}}
 *   {"kind":"page", …StoredPage}
 *   …
 *   {"kind":"end","stats":{"totalPages":…,"duration":…,"errorCount":…}}
 *
 * The file is written as `<id>.jsonl.partial` and renamed when the end
 * record is in, so a crawl that died is never read as a finished one.
 * Crawls stored before this format, one JSON document in `<id>.json`, are
 * still read.
 */
const LINES = '.jsonl';
const LEGACY = '.json';
const FORMAT_VERSION = 2;

interface HeaderRecord extends Omit<StoredCrawlHeader, 'stats'> {
  kind: 'crawl';
  version: number;
}

/**
 * Ensure crawls directory exists
 */
function ensureCrawlsDir(baseDir: string): string {
  const crawlsDir = getCrawlsDir(baseDir);
  if (!fs.existsSync(crawlsDir)) {
    fs.mkdirSync(crawlsDir, { recursive: true });
  }
  return crawlsDir;
}

/** Writes one crawl, a page at a time */
export interface CrawlWriter {
  /** Append one page */
  writePage(page: StoredPage): void;
  /** Close the file with its totals and make it readable; returns the crawl id */
  finish(stats: StoredCrawl['stats']): string;
  /** Close and remove the unfinished file */
  abort(): void;
}

/**
 * Start writing a crawl to `<crawls dir>/<id>.jsonl`. Nothing is readable
 * until {@link CrawlWriter.finish}.
 */
export function openCrawlWriter(baseDir: string, crawl: Omit<StoredCrawlHeader, 'stats'>): CrawlWriter {
  const crawlsDir = ensureCrawlsDir(baseDir);
  const finalPath = path.join(crawlsDir, `${crawl.id}${LINES}`);
  const partial = `${finalPath}.partial`;
  // Exclusive create: a file already at this path is never written through
  const fd = fs.openSync(partial, 'wx');
  let open = true;
  const line = (record: unknown) => fs.writeSync(fd, `${JSON.stringify(record)}\n`, null, 'utf-8');
  const header: HeaderRecord = {
    kind: 'crawl',
    version: FORMAT_VERSION,
    id: crawl.id,
    url: crawl.url,
    project: crawl.project,
    timestamp: crawl.timestamp,
    config: crawl.config,
  };
  line(header);
  return {
    writePage(page) {
      line({ kind: 'page', ...page });
    },
    finish(stats) {
      line({ kind: 'end', stats });
      fs.closeSync(fd);
      open = false;
      fs.renameSync(partial, finalPath);
      return crawl.id;
    },
    abort() {
      if (open) fs.closeSync(fd);
      open = false;
      fs.rmSync(partial, { force: true });
    },
  };
}

/**
 * Save a crawl to disk
 */
export function saveCrawl(baseDir: string, crawl: StoredCrawl): string {
  const writer = openCrawlWriter(baseDir, crawl);
  try {
    for (const page of crawl.pages) writer.writePage(page);
    return writer.finish(crawl.stats);
  } catch (error) {
    writer.abort();
    throw error;
  }
}

/**
 * The lines of a file, decoded one at a time. Split on the newline byte, so
 * no string ever holds more than one line (a UTF-8 sequence never contains
 * that byte).
 */
function* readLines(file: string): Generator<string> {
  const fd = fs.openSync(file, 'r');
  const chunk = Buffer.alloc(1 << 20);
  let parts: Buffer[] = [];
  try {
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(0x0a, start);
        if (newline === -1 || newline >= read) {
          // The chunk is reused for the next read: keep a copy of the rest
          if (start < read) parts.push(Buffer.from(chunk.subarray(start, read)));
          break;
        }
        parts.push(chunk.subarray(start, newline));
        const text = Buffer.concat(parts).toString('utf-8');
        parts = [];
        start = newline + 1;
        if (text.length > 0) yield text;
      }
    }
    const last = Buffer.concat(parts).toString('utf-8');
    if (last.length > 0) yield last;
  } finally {
    fs.closeSync(fd);
  }
}

/** The last line of a file, read from its tail; the end record is small */
function lastLine(file: string): string | null {
  const size = fs.statSync(file).size;
  const length = Math.min(size, 64 * 1024);
  const tail = Buffer.alloc(length);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, tail, 0, length, size - length);
  } finally {
    fs.closeSync(fd);
  }
  const lines = tail.toString('utf-8').split('\n').filter((text) => text.length > 0);
  return lines.at(-1) ?? null;
}

/** One record of a stored crawl, or undefined when the text is not one whole JSON value */
function parseRecord<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** Open a `.jsonl` crawl: its header and totals now, its pages as they are read */
function openLines(file: string): OpenedCrawl {
  const name = path.basename(file);
  const lines = readLines(file);
  const first = lines.next();
  lines.return(undefined);
  if (first.done) throw new Error(`${name} is empty`);
  const header = parseRecord<HeaderRecord>(first.value);
  if (header?.kind !== 'crawl') throw new Error(`${name} does not start with a crawl record`);
  if (header.version !== FORMAT_VERSION) {
    throw new Error(`${name} is stored in format ${String(header.version)}; this version of seomator reads format ${FORMAT_VERSION}`);
  }
  const end = lastLine(file);
  const endRecord = end ? parseRecord<{ kind?: string; stats?: StoredCrawl['stats'] }>(end) : undefined;
  if (endRecord?.kind !== 'end' || !endRecord.stats) {
    throw new Error(`${name} has no end record: the crawl did not finish writing, or the file was cut short`);
  }
  const stats = endRecord.stats;
  return {
    id: header.id,
    url: header.url,
    project: header.project,
    timestamp: header.timestamp,
    config: header.config,
    stats,
    pageCount: stats.totalPages,
    *pages() {
      let line = 0;
      for (const text of readLines(file)) {
        line++;
        const record = parseRecord<{ kind?: string } & StoredPage>(text);
        if (!record) throw new Error(`${name} is damaged at line ${line}`);
        if (record.kind !== 'page') continue;
        const { kind: _kind, ...page } = record;
        yield page;
      }
    },
  };
}

/** Open a crawl stored as one JSON document, before the line format */
function openLegacy(file: string): OpenedCrawl {
  const crawl = parseRecord<StoredCrawl>(fs.readFileSync(file, 'utf-8'));
  if (!crawl || !Array.isArray(crawl.pages)) throw new Error(`${path.basename(file)} is damaged: it is not one whole stored crawl`);
  const { pages, ...header } = crawl;
  return {
    ...header,
    pageCount: pages.length,
    *pages() {
      yield* pages;
    },
  };
}

/** The file a crawl is stored in, in either format; null when there is none */
function crawlFile(baseDir: string, id: string): string | null {
  const crawlsDir = getCrawlsDir(baseDir);
  for (const extension of [LINES, LEGACY]) {
    const file = path.join(crawlsDir, `${id}${extension}`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/**
 * Open a stored crawl file of either format. Exported for the migration to
 * the project database.
 */
export function openCrawlFile(file: string): OpenedCrawl {
  return file.endsWith(LINES) ? openLines(file) : openLegacy(file);
}

/** Whether a file name is a stored crawl, in either format */
export function isCrawlFile(name: string): boolean {
  return name.endsWith(LINES) || name.endsWith(LEGACY);
}

/**
 * Open a stored crawl for reading page by page
 */
export function openCrawl(baseDir: string, id: string): OpenedCrawl | null {
  const file = crawlFile(baseDir, id);
  return file ? openCrawlFile(file) : null;
}

/**
 * Load a crawl from disk, every page in memory. For a large crawl, read it
 * with {@link openCrawl}.
 */
export function loadCrawl(baseDir: string, id: string): StoredCrawl | null {
  const opened = openCrawl(baseDir, id);
  if (!opened) return null;
  const { pageCount: _count, pages, ...header } = opened;
  return { ...header, pages: [...pages()] };
}

/** A stored crawl file that could not be read, and why */
export interface UnreadableCrawl {
  file: string;
  reason: string;
}

/**
 * List all crawls. A file that cannot be read (cut short, damaged, or in a
 * format this version does not read) is left out and passed to
 * `onUnreadable`, so it never hides the others.
 */
export function listCrawls(baseDir: string, onUnreadable?: (crawl: UnreadableCrawl) => void): CrawlSummary[] {
  const crawlsDir = getCrawlsDir(baseDir);

  if (!fs.existsSync(crawlsDir)) {
    return [];
  }

  const files = fs.readdirSync(crawlsDir).filter(isCrawlFile);
  const summaries: CrawlSummary[] = [];

  for (const file of files) {
    let crawl: OpenedCrawl;
    try {
      crawl = openCrawlFile(path.join(crawlsDir, file));
    } catch (error) {
      onUnreadable?.({ file, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }

    summaries.push({
      id: crawl.id,
      url: crawl.url,
      project: crawl.project,
      timestamp: crawl.timestamp,
      totalPages: crawl.stats.totalPages,
    });
  }

  // Sort by timestamp descending
  return summaries.sort((a, b) =>
    new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

/**
 * Open the most recent crawl that can be read, page by page; see
 * {@link listCrawls} for `onUnreadable`. A damaged page line shows only when
 * it is read, so the crawl chosen is read through once first, a line at a
 * time: one damaged part way is passed over like one cut short.
 */
export function openLatestCrawl(baseDir: string, onUnreadable?: (crawl: UnreadableCrawl) => void): OpenedCrawl | null {
  for (const summary of listCrawls(baseDir, onUnreadable)) {
    try {
      const crawl = openCrawl(baseDir, summary.id);
      if (!crawl) continue;
      for (const _page of crawl.pages()) {
        // Read through: each line is parsed and dropped
      }
      return crawl;
    } catch (error) {
      const file = crawlFile(baseDir, summary.id);
      onUnreadable?.({ file: file ? path.basename(file) : summary.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return null;
}

/**
 * Get the most recent crawl
 */
export function getLatestCrawl(baseDir: string): StoredCrawl | null {
  const list = listCrawls(baseDir);
  if (list.length === 0) {
    return null;
  }
  return loadCrawl(baseDir, list[0].id);
}

/**
 * Create a new crawl record
 */
export function createCrawl(
  url: string,
  project: string,
  config: PartialSeomatorConfig
): StoredCrawl {
  return {
    id: generateId(),
    url,
    project,
    timestamp: new Date().toISOString(),
    config,
    pages: [],
    stats: {
      totalPages: 0,
      duration: 0,
      errorCount: 0,
    },
  };
}
