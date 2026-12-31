/**
 * What came of every file a run's pages use.
 *
 * Three sources, the cheapest first: the image checks have asked the images,
 * a browser that rendered pages has loaded their files, and only a script or
 * stylesheet neither knows is requested, once however many pages use it.
 *
 * That request is a GET, and its body is counted as it arrives. A HEAD would
 * be lighter, but most servers state no length for a file they compress, so a
 * second request would have to follow for the size.
 */
import type { AssetInfo, FileAnswer, FileCheck, FileKind, ImageCheck, PageFile, UrlInfo, UrlRequester } from '../types.js';
import { verdictFor } from '../net/url-service.js';
import { brokenReason, unverifiedReason } from './external-links.js';
import { askWithin, isBrokenImage, Window, type ImageBudget } from './image-checks.js';
import { askedFile, pageFiles } from './page-files.js';
import { decodedSize, isCompressed, isSuccess } from './resources.js';

/** A file larger than this is counted up to here: the most the engine reads of a page, too */
export const MAX_COUNTED_BYTES = 10 * 1024 * 1024;

/** What limits the requests for scripts and stylesheets: the options of the image checks */
export type FileBudget = Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'budgetMs' | 'deadline' | 'hostDelayMs' | 'signal' | 'onStart'>;

type FilePage = Parameters<typeof pageFiles>[0];

const NOT_ASKED = 'not asked in this run';
export const OUT_OF_BUDGET = 'not asked: past the limit of the file checks (max_per_page, max_urls or max_seconds of images-broken)';

const unknownAnswer = (url: string, reason: string): FileAnswer => ({
  url, check: 'not-checked', status: null, bytes: null, transferBytes: null, contentType: null, redirectsTo: null, redirects: null, redirectStatus: null, reason,
});

const withoutFragment = (url: string): string => url.split('#', 1)[0]!;

/** What a request learned about a file */
export function answerOfInfo({ url, kind }: PageFile, info: UrlInfo): FileAnswer {
  if (info.failure === 'replay-miss' || info.failure === 'time-limit') return unknownAnswer(url, unverifiedReason(info));
  const broken = kind === 'image' ? isBrokenImage(info) : info.verdict === 'broken';
  const check = broken ? 'broken' : info.verdict === 'ok' ? 'ok' : 'unverified';
  const loaded = check === 'ok' && info.status >= 200 && info.status < 300;
  const redirected = withoutFragment(info.finalUrl) !== withoutFragment(url);
  // What a server states of a compressed file is what it sends, not the file's size
  const compressed = /\S/.test((info.headers['content-encoding'] ?? '').replace(/identity/i, ''));
  return {
    url,
    check,
    status: info.status || null,
    bytes: loaded ? (info.bodyBytes ?? (compressed ? null : info.contentLength)) : null,
    transferBytes: loaded ? (info.contentLength ?? (compressed ? null : (info.bodyBytes ?? null))) : null,
    contentType: info.contentType,
    redirectsTo: redirected ? info.finalUrl : null,
    redirects: info.redirects ?? (redirected ? null : 0),
    redirectStatus: info.redirectStatus ?? null,
    reason: check === 'ok' ? null : broken ? brokenReason(info) : unverifiedReason(info),
  };
}

/** What a browser learned about a file it loaded */
export function answerOfAsset({ url, kind }: PageFile, asset: AssetInfo): FileAnswer {
  const status = asset.statusCode;
  const verdict = asset.redirectLoop || (kind === 'image' && status === 400) ? 'broken' : verdictFor(status);
  const check = verdict === 'ok' || verdict === 'broken' ? verdict : 'unverified';
  const loaded = isSuccess(asset);
  const stated = Number(asset.headers['content-length'] ?? NaN);
  const size = loaded ? decodedSize(asset) : null;
  // 0 is an answer from the browser's own cache
  const sent = asset.transferBytes || (Number.isFinite(stated) ? stated : isCompressed(asset) ? null : size);
  const hops = asset.redirectChain.length;
  return {
    url,
    check,
    status: status || null,
    bytes: size,
    transferBytes: loaded ? sent : null,
    contentType: asset.headers['content-type'] ?? null,
    redirectsTo: hops > 0 ? asset.url : null,
    redirects: hops,
    redirectStatus: asset.redirectChain[0]?.statusCode ?? null,
    reason: check === 'ok' ? null : asset.redirectLoop ? 'redirects in a loop' : check === 'broken' ? brokenReason({ status }) : unverifiedReason({ status }),
  };
}

/** Of two readings of one file, the one that says more: it loaded, then its size is known */
function better(known: FileAnswer | undefined, next: FileAnswer): FileAnswer {
  if (!known) return next;
  const worth = ({ check, bytes }: FileAnswer) => (check === 'ok' ? 2 : 0) + (bytes === null ? 0 : 1);
  return worth(next) > worth(known) ? next : known;
}

/** The files browsers loaded on these pages, by the address asked for */
function loadedFiles(pages: Iterable<FilePage>): Map<string, FileAnswer> {
  const answers = new Map<string, FileAnswer>();
  for (const { assets } of pages) {
    for (const asset of assets ?? []) {
      const file = askedFile(asset);
      if (file) answers.set(file.url, better(answers.get(file.url), answerOfAsset(file, asset)));
    }
  }
  return answers;
}

/** An image's answer: the image checks' own, as `images-broken` reads it, with what only the browser learned */
function imageAnswer(file: PageFile, images: ImageCheck | undefined, seen: FileAnswer | undefined): FileAnswer {
  const info = images?.results.get(file.url);
  if (!info) return seen ?? unknownAnswer(file.url, images?.notChecked.has(file.url) ? OUT_OF_BUDGET : NOT_ASKED);
  const asked = answerOfInfo(file, info);
  if (!seen) return asked;
  if (asked.check === 'unverified' || asked.check === 'not-checked') return seen.check === 'ok' ? seen : asked;
  if (asked.check === 'broken') return asked;
  return {
    ...asked,
    bytes: asked.bytes ?? seen.bytes,
    transferBytes: asked.transferBytes ?? seen.transferBytes,
    contentType: asked.contentType ?? seen.contentType,
    redirects: asked.redirects ?? seen.redirects,
    redirectStatus: asked.redirectStatus ?? seen.redirectStatus,
  };
}

/**
 * What came of every file of `pages`.
 *
 * @param images - The run's image checks, when it made any
 * @param ask.refuse - Why a script or stylesheet must not be requested; null when it may
 */
export async function checkFiles(
  pages: ReadonlyArray<FilePage>,
  images: ImageCheck | undefined,
  ask: { service: UrlRequester; budget: FileBudget; refuse?: (url: string) => string | null }
): Promise<FileCheck> {
  const { service, budget, refuse } = ask;
  const seen = loadedFiles(pages);
  const results = new Map<string, FileAnswer>();
  /** Scripts and stylesheets nobody has asked for yet, to the number of pages using them */
  const wanted = new Map<string, { file: PageFile; pages: number; past: boolean }>();
  for (const page of pages) {
    let onPage = 0;
    for (const file of pageFiles(page)) {
      const { url, kind } = file;
      if (kind === 'image') {
        if (!results.has(url)) results.set(url, imageAnswer(file, images, seen.get(url)));
        continue;
      }
      const past = ++onPage > budget.maxPerPage;
      const loaded = seen.get(url);
      if (loaded) {
        results.set(url, loaded);
        continue;
      }
      const known = wanted.get(url);
      if (known) {
        known.pages++;
        known.past &&= past;
      } else wanted.set(url, { file, pages: 1, past });
    }
  }

  const targets: PageFile[] = [];
  // The files on most pages first; the sort keeps page order among equals
  for (const { file, past } of [...wanted.values()].sort((a, b) => b.pages - a.pages)) {
    // One address may be an image on another page
    if (results.has(file.url)) continue;
    const refused = refuse?.(file.url) ?? null;
    results.set(file.url, unknownAnswer(file.url, refused ?? OUT_OF_BUDGET));
    if (refused === null && !past && targets.length < budget.maxUrls) targets.push(file);
  }
  await request(targets, images, service, budget, results);
  return { results };
}

async function request(targets: PageFile[], images: ImageCheck | undefined, service: UrlRequester, budget: FileBudget, results: Map<string, FileAnswer>): Promise<void> {
  if (targets.length === 0) return;
  const kinds = new Map<string, FileKind>(targets.map(({ url, kind }) => [url, kind]));
  let answered = 0;
  budget.onStart?.(targets.length, () => answered, () => [...kinds.keys()]);
  // A host that still refuses after its retries is left alone, as the image checks left it
  const refusedBy = new Set([...(images?.results.values() ?? [])].filter((info) => info.rateLimited).map((info) => new URL(info.url).host));
  const window = new Window(budget, Promise.resolve());
  try {
    await askWithin(targets.map(({ url }) => url), window, refusedBy, budget, async (url, stop) => {
      const info = await service.get(url, { method: 'GET', countBody: MAX_COUNTED_BYTES }, stop);
      results.set(url, answerOfInfo({ url, kind: kinds.get(url)! }, info));
      kinds.delete(url);
      answered++;
      return info;
    });
  } finally {
    window.close();
  }
}
