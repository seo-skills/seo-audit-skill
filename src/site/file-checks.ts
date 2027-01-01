/**
 * What came of every file a run's pages use.
 *
 * Three sources, the cheapest first: the image checks have asked the images,
 * a browser that rendered pages has loaded their files, and only a file
 * neither knows is requested, once however many pages use it: scripts,
 * stylesheets, and the images that are no `<img>`.
 *
 * All of them together have one time limit, so those on most pages come first.
 * Each host is asked as many at once as the crawl asks of a host, with its
 * Crawl-delay, and with a gap only where the settings ask for more than the
 * default one. A host that gives no answer to three files in a row is left
 * alone, so that a broken one costs seconds and not the whole limit; one that answers 429 gets a pause first (`file-hosts.ts`).
 *
 * A script or a stylesheet is asked for with GET, and its body is counted as it
 * arrives: most servers state no length for a file they compress, so a HEAD
 * would need a second request for the size. A picture gets a HEAD, and a GET only
 * when that is refused or names no size. Redirects are followed one at a time:
 * each address has to be one robots.txt lets this crawler ask for.
 */
import type { FileAnswer, FileCheck, ImageCheck, PageFile, UrlInfo, UrlRequester } from '../types.js';
import { REDIRECTS, RequestAbandonedError, verdictFor } from '../net/url-service.js';
import { DEFAULT_PER_HOST_DELAY_MS } from '../crawler/crawl-limits.js';
import { parseRetryAfter } from '../crawler/rate-limit.js';
import { waitUnlessAborted } from '../shared/errors.js';
import { brokenReason, unverifiedReason } from './external-links.js';
import { FileHosts, LONGEST_PAUSE_MS, PAUSE_MS } from './file-hosts.js';
import { cutShortReason, HOST_REFUSED, HOST_STOPPED, listen, MAX_COUNTED_BYTES, NOT_ASKED, OUT_OF_BUDGET, OUT_OF_TIME, type Heard } from './file-words.js';
import { ALWAYS_CHECKED, byHost, isBrokenImage, Window, type ImageBudget } from './image-checks.js';
import { browserFiles, pageFiles } from './page-files.js';
import type { ResourceRequest } from './resource-requests.js';
import { decodedSize, isCompressed, isSuccess } from './resources.js';

/** What limits the requests: the options of the image checks, and a time limit for all of them together */
export type FileBudget = Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'budgetMs' | 'deadline' | 'hostDelayMs' | 'signal' | 'onStart'> & {
  /** Most time for one request, its body included (default: the service's own) */
  requestMs?: number;
  /** When a host that has answered nothing is left alone (default: with the others) */
  unansweredMs?: number;
};

type FilePage = Parameters<typeof pageFiles>[0];

/** Most redirects followed for one file: each is a request of its own */
const MAX_REDIRECTS = 5;
/** Addresses of one form in a chain that say it makes a new one each time */
const SAME_FORM = 5;
/** Files of a host asked for before one it refused is tried again */
const OTHERS_BEFORE = 5;
/** Most times one file is asked for while it is told to come back later */
const TRIES = 3;

/** Why a loop's file is not said to work; the browser's word for it and the list's are one */
const LOOP = 'redirects in a loop';
const NEW_EACH_TIME = 'redirects in a loop, to a new address each time';
const TOO_MANY = `redirects more than ${MAX_REDIRECTS} times, so where it ends is not known`;

/** An address without what a counter or a token changes in it: `/a/7?t=3` and `/a/8?t=4` are one form */
function formOf(address: string): string {
  const { origin, pathname, searchParams } = new URL(address);
  return `${origin}${pathname.replace(/[0-9a-f]{8,}|\d+/gi, '#')}?${[...searchParams.keys()].sort().join('&')}`;
}

/** Failures that mean no request was made, and why in the list's words; null where the failure has its own */
const NEVER_ASKED: ReadonlyMap<string | undefined, string | null> = new Map([
  ['replay-miss', null],
  ['time-limit', OUT_OF_TIME],
  ['host-refused', HOST_REFUSED],
  ['host-silent', HOST_STOPPED],
]);

const unknownAnswer = (url: string, reason: string): FileAnswer => ({
  url, check: 'not-checked', status: null, bytes: null, transferBytes: null, contentType: null, redirectsTo: null, redirects: null, redirectStatus: null, reason,
});

const withoutFragment = (url: string): string => url.split('#', 1)[0]!;

/** What a request learned about a file */
export function answerOfInfo({ url, kind }: PageFile, info: UrlInfo): FileAnswer {
  if (NEVER_ASKED.has(info.failure)) return unknownAnswer(url, NEVER_ASKED.get(info.failure) ?? unverifiedReason(info));
  const broken = kind === 'image' ? isBrokenImage(info) : info.verdict === 'broken';
  // A redirect that was not followed names no address: there is no file behind it
  const leadsNowhere = REDIRECTS.has(info.status);
  const cut = info.bodyCut === true;
  const check = broken ? 'broken' : info.verdict === 'ok' && !leadsNowhere && !cut ? 'ok' : 'unverified';
  const loaded = check === 'ok' && info.status >= 200 && info.status < 300;
  const redirected = withoutFragment(info.finalUrl) !== withoutFragment(url);
  // What a server states of a compressed file is what it sends, not the file's size
  const compressed = /\S/.test((info.headers['content-encoding'] ?? '').replace(/identity/i, ''));
  // Of a file too large to count to its end, the server may still state the size
  const stated = compressed ? null : info.contentLength;
  const bytes = loaded ? (info.bodyCapped ? (stated ?? info.bodyBytes ?? null) : (info.bodyBytes ?? stated)) : null;
  const atLeast = loaded && info.bodyCapped === true && stated === null;
  return {
    url,
    check,
    status: info.status || null,
    bytes,
    ...(atLeast && { bytesAtLeast: true }),
    transferBytes: loaded ? (info.contentLength ?? (compressed || atLeast ? null : bytes)) : null,
    contentType: info.contentType,
    redirectsTo: redirected ? info.finalUrl : null,
    // Without an answer at the end, or with a redirect seen and not counted, how many is not known
    redirects: info.redirects ?? (redirected || info.status === 0 || info.redirectStatus !== undefined ? null : 0),
    redirectStatus: info.redirectStatus ?? null,
    reason:
      check === 'ok' ? null
      : broken ? brokenReason(info)
      : leadsNowhere ? `answers HTTP ${info.status} and names no address to go to`
      : cut ? `asked, answered HTTP ${info.status}, and its body broke off or did not end in time`
      : unverifiedReason(info),
  };
}

/** What a browser learned about a file it loaded */
export function answerOfBrowser({ url, kind }: PageFile, { asset, loop, redirects, redirectStatus }: ResourceRequest): FileAnswer {
  const status = asset.statusCode;
  const unended = !loop && REDIRECTS.has(status);
  const verdict = loop || (kind === 'image' && status === 400) ? 'broken' : verdictFor(status);
  const check = unended ? 'unverified' : verdict === 'ok' || verdict === 'broken' ? verdict : 'unverified';
  const loaded = check === 'ok' && isSuccess(asset);
  const stated = Number(asset.headers['content-length'] ?? NaN);
  const size = loaded ? decodedSize(asset) : null;
  // 0 is an answer from the browser's own cache
  const sent = asset.transferBytes || (Number.isFinite(stated) ? stated : isCompressed(asset) ? null : size);
  return {
    url,
    check,
    status: status || null,
    bytes: size,
    transferBytes: loaded ? sent : null,
    contentType: asset.headers['content-type'] ?? null,
    redirectsTo: redirects ? asset.url : null,
    redirects,
    redirectStatus,
    reason:
      check === 'ok' ? null
      : loop ? LOOP
      : unended ? 'redirects, and the browser got no answer from where it leads'
      : check === 'broken' ? brokenReason({ status })
      : unverifiedReason({ status }),
  };
}

const loops = ({ check, reason }: FileAnswer): boolean => check === 'broken' && reason === LOOP;

/** Of two readings of one file, the one that says more: it loops, as a rule reports it; else it loaded; then its size is known */
function better(known: FileAnswer | undefined, next: FileAnswer): FileAnswer {
  if (!known) return next;
  const worth = (answer: FileAnswer) => (loops(answer) ? 4 : 0) + (answer.check === 'ok' ? 2 : 0) + (answer.bytes === null ? 0 : 1);
  return worth(next) > worth(known) ? next : known;
}

/** The files browsers loaded on these pages, by the address asked for */
function loadedFiles(pages: Iterable<FilePage>): Map<string, FileAnswer> {
  const answers = new Map<string, FileAnswer>();
  for (const { assets } of pages) {
    for (const { file, request } of browserFiles(assets)) answers.set(file.url, better(answers.get(file.url), answerOfBrowser(file, request)));
  }
  return answers;
}

/** An image's answer: the image checks' own, as `images-broken` reads it, with what only the browser learned */
function imageAnswer(file: PageFile, info: UrlInfo, seen: FileAnswer | undefined): FileAnswer {
  const asked = answerOfInfo(file, info);
  if (!seen) return asked;
  if (loops(seen)) return seen;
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

/** Images the image checks read; the others a document names are asked here */
const readByImageChecks = ({ kind, source, unasked }: PageFile): boolean => kind === 'image' && !unasked && (source === undefined || source === 'img' || source === 'srcset' || source === 'browser');

/** A file nobody has asked for yet */
interface Wanted {
  file: PageFile;
  /** Pages that use it */
  pages: number;
  /** Among the first files of some page */
  first: boolean;
  /** Past the limit of every page it is on */
  past: boolean;
}

export interface FileRequests {
  service: UrlRequester;
  budget: FileBudget;
  /** Why an address must not be requested, a redirect's target included; null when it may */
  refuse?: (url: string) => string | null;
  /** What the image checks had heard of the images they dropped */
  heard?: Heard;
}

/**
 * What came of every file of `pages`.
 *
 * @param images - The run's image checks, when it made any
 */
export async function checkFiles(pages: ReadonlyArray<FilePage>, images: ImageCheck | undefined, ask: FileRequests): Promise<FileCheck> {
  const { service, budget, refuse } = ask;
  const seen = loadedFiles(pages);
  const results = new Map<string, FileAnswer>();
  const wanted = new Map<string, Wanted>();
  /** Images named and left alone, unless another page shows them */
  const leftAlone = new Map<string, string>();
  for (const page of pages) {
    let onPage = 0;
    for (const file of pageFiles(page)) {
      const { url } = file;
      if (results.has(url)) continue;
      const info = file.kind === 'image' ? images?.results.get(url) : undefined;
      const loaded = seen.get(url);
      if (info || loaded) results.set(url, info ? imageAnswer(file, info, loaded) : loaded!);
      else if (readByImageChecks(file)) results.set(url, imageNotRead(url, images, ask.heard));
      else if (file.unasked) leftAlone.set(url, file.unasked);
      else {
        const place = onPage++;
        const known = wanted.get(url) ?? { file, pages: 0, first: false, past: true };
        known.pages++;
        known.first ||= place < Math.min(ALWAYS_CHECKED, budget.maxPerPage);
        known.past &&= place >= budget.maxPerPage;
        wanted.set(url, known);
      }
    }
  }
  for (const [url, reason] of leftAlone) if (!results.has(url) && !wanted.has(url)) results.set(url, unknownAnswer(url, reason));

  const asked: PageFile[] = [];
  let past20 = 0;
  // The files on most pages first, so that those left out matter least; the sort keeps page order among equals
  for (const { file, past, first: among } of [...wanted.values()].sort((a, b) => b.pages - a.pages)) {
    // One address may be an image on another page
    if (results.has(file.url)) continue;
    const refused = refuse?.(file.url) ?? null;
    results.set(file.url, unknownAnswer(file.url, refused ?? OUT_OF_BUDGET));
    if (refused !== null || past) continue;
    // `max_urls` does not count the first files of a page of the site
    if (among && service.isSite(file.url)) asked.push(file);
    else if (past20 < budget.maxUrls) {
      past20++;
      asked.push(file);
    }
  }
  if (asked.length > 0) await request(asked, asked.length - past20 + budget.maxUrls, images, ask, results);
  const leftFor = (...why: string[]) => [...results.values()].filter(({ reason }) => reason !== null && why.includes(reason)).length;
  return { results, notAsked: { pastLimit: leftFor(OUT_OF_BUDGET), outOfTime: leftFor(OUT_OF_TIME), hostStopped: leftFor(HOST_STOPPED, HOST_REFUSED) } };
}

/** An image the image checks have no answer for: past their limits, or dropped at them */
function imageNotRead(url: string, images: ImageCheck | undefined, heard: Heard | undefined): FileAnswer {
  if (!images?.notChecked.has(url)) return unknownAnswer(url, NOT_ASKED);
  const status = heard?.get(url);
  return status === undefined ? unknownAnswer(url, OUT_OF_BUDGET) : droppedAnswer(url, status);
}

/** A request that went out and was dropped: asked, with what is known of it */
const droppedAnswer = (url: string, status: number): FileAnswer => ({ ...unknownAnswer(url, cutShortReason(status)), check: 'unverified', status: status || null });

/** No answer to go by: silence, a server error, or a body that did not end. A host that does not exist says so at once */
const isFailure = ({ status, failure, bodyCut }: UrlInfo): boolean => (status === 0 ? failure !== 'dns' && failure !== 'refused' : status >= 500 || bodyCut === true);

async function request(asked: PageFile[], limit: number, images: ImageCheck | undefined, ask: FileRequests, results: Map<string, FileAnswer>): Promise<void> {
  const { budget, service } = ask;
  const files = new Map(asked.map((file) => [file.url, file]));
  const left = new Set(files.keys());
  budget.onStart?.(files.size, () => files.size - left.size, () => [...left]);
  const until = Math.min(Date.now() + budget.budgetMs, budget.deadline ?? Infinity);
  const window = new Window(budget, Promise.resolve());
  const hosts = new FileHosts((url) => ({
    over: window.signal,
    ...(budget.signal && { cancelled: budget.signal }),
    until,
    lanes: service.requestsAtOnce(url),
    gapMs: service.isSite(url) ? 0 : askedGap(budget, new URL(url).host),
  }));
  // A host that still refused the images after their retries is left alone
  for (const info of images?.results.values() ?? []) if (info.rateLimited) hosts.of(info.url).leave(HOST_REFUSED);
  const run: Run = { ...ask, hosts, heard: new Map(), results, requests: limit };

  const askHost = async (own: string[]): Promise<void> => {
    const host = hosts.of(own[0]!);
    const lanes = Math.min(own.length, service.requestsAtOnce(own[0]!));
    const tries = new Map<string, number>();
    const notBefore = new Map<string, number>();
    const lane = async () => {
      while (!host.stopped && !host.signal.aborted && run.requests > 0) {
        const url = own.shift();
        if (url === undefined) return;
        await waitUnlessAborted((notBefore.get(url) ?? 0) - Date.now(), budget.signal, host.signal);
        const again = await follow(files.get(url)!, run, tries.has(url)).catch((error: unknown) => {
          if (!(error instanceof RequestAbandonedError)) throw error;
          return null;
        });
        const tried = (tries.get(url) ?? 0) + 1;
        tries.set(url, tried);
        if (again !== null && tried < TRIES) {
          notBefore.set(url, again);
          // Soon, to learn whether it was the file or the host, but not as the next probe
          own.splice(tried === 1 ? OTHERS_BEFORE : own.length, 0, url);
        } else if (results.get(url)!.reason !== OUT_OF_BUDGET) left.delete(url);
      }
    };
    await Promise.all(Array.from({ length: lanes }, lane));
  };
  const queues = [...byHost([...files.keys()]).values()];
  for (const [url] of queues) hosts.of(url!);
  const { unansweredMs } = budget;
  const early = unansweredMs === undefined ? undefined : setTimeout(() => hosts.leaveUnanswered(), unansweredMs);
  try {
    await Promise.all(queues.map(askHost));
  } finally {
    clearTimeout(early);
    window.close();
  }
  for (const url of left) {
    if (results.get(url)!.reason !== OUT_OF_BUDGET) continue;
    const { stopped } = hosts.of(url);
    if (stopped) results.set(url, unknownAnswer(url, stopped));
    else if (run.requests > 0) results.set(url, unknownAnswer(url, OUT_OF_TIME));
  }
}

/** The gap the settings ask for between two requests; the default one is for pages, which cost a server more than a file */
function askedGap({ hostDelayMs = 0 }: FileBudget, host: string): number {
  const gap = typeof hostDelayMs === 'function' ? hostDelayMs(host) : hostDelayMs;
  return gap > DEFAULT_PER_HOST_DELAY_MS ? gap : 0;
}

/**
 * Whether a HEAD may say all there is to know. Pictures are sent as they are
 * and with their size; scripts, stylesheets and SVG are compressed on the way,
 * so that only the body tells how large they are.
 */
const headMayDo = ({ kind, url }: PageFile): boolean => kind === 'image' && !/\.svg$/i.test(new URL(url).pathname);

/** Whether it did: refused, or without a size, it is followed by a GET */
const headDid = ({ status, headers, contentLength }: UrlInfo): boolean =>
  status === 0 || status === 429 || REDIRECTS.has(status) || (status >= 200 && status < 300 && contentLength !== null && !headers['content-encoding']);

/** What the requests of one run share */
interface Run extends FileRequests {
  hosts: FileHosts;
  heard: Heard;
  results: Map<string, FileAnswer>;
  /** Requests that may still be made, those for the targets of redirects included */
  requests: number;
}

/** One request for a file, and a GET after a HEAD that did not do. What it says of the host is counted there. */
async function askOne(file: PageFile, url: string, run: Run, alone: boolean): Promise<UrlInfo> {
  const { service, budget, heard } = run;
  const host = run.hosts.of(url);
  const note = listen(heard, url);
  const send = (method: 'HEAD' | 'GET') =>
    host.take(async (round) => {
      run.requests--;
      const info = await service.get(
        url,
        {
          method, followRedirects: false, refusedAtOnce: true,
          ...(method === 'GET' && { countBody: MAX_COUNTED_BYTES }),
          ...(budget.requestMs !== undefined && { timeoutMs: budget.requestMs }),
          heard: (status) => {
            note(status);
            // Counted when heard: the body of an error may not end either
            if (method === 'GET' && status >= 500) host.failed(url);
          },
        },
        host.signal
      );
      if (method === 'HEAD' && !headDid(info)) return info;
      if (info.status === 429) {
        // The file is still to be had, so its request is not spent
        run.requests++;
        host.refused(round, url, parseRetryAfter(info.headers['retry-after']));
      } else if (info.failure === 'host-refused') host.leave(HOST_REFUSED);
      else if (isFailure(info)) host.failed(url);
      else if (info.status !== 0) host.answered(round);
      return info;
    }, alone);
  if (headMayDo(file)) {
    const info = await send('HEAD');
    if (headDid(info)) return info;
  }
  return send('GET');
}

/** When a file that was told to come back later is asked for again; null for a time too far off */
function askAgainAt({ headers }: UrlInfo): number | null {
  const wait = parseRetryAfter(headers['retry-after']) ?? PAUSE_MS;
  return wait > LONGEST_PAUSE_MS ? null : Date.now() + wait;
}

/**
 * Ask for one file, redirect by redirect, and note its answer. One that is
 * dropped is noted with what was heard until then.
 *
 * @param again - It was refused before, so it is asked for with nothing beside it
 * @returns When to ask for it again (epoch ms), if it was told to come back later; else null
 */
async function follow(file: PageFile, run: Run, again: boolean): Promise<number | null> {
  const { refuse, hosts, heard, results } = run;
  const { url } = file;
  const passed = new Set([url]);
  let current = url;
  let redirectStatus: number | undefined;
  const redirected = () => ({ redirectsTo: current === url ? null : current, redirectStatus: redirectStatus ?? null });
  const unverified = (reason: string): FileAnswer => ({ ...unknownAnswer(url, reason), check: 'unverified', ...redirected() });
  try {
    for (;;) {
      const info = await askOne(file, current, run, again);
      if (info.status === 429 || (info.status === 503 && info.rateLimited)) {
        // Stands when there is no time to ask again
        results.set(url, { ...droppedAnswer(url, info.status), ...redirected() });
        return askAgainAt(info);
      }
      if (!REDIRECTS.has(info.status) || info.location === undefined) {
        const redirects = passed.size - 1;
        const end: UrlInfo = { ...info, url, finalUrl: current, ...(redirects > 0 && { redirects, redirectStatus: redirectStatus! }) };
        if (redirects > 0 && info.failure === 'dns') end.missingHost = new URL(current).hostname;
        results.set(url, answerOfInfo(file, end));
        return null;
      }
      redirectStatus ??= info.status;
      const next = withoutFragment(info.location);
      const form = formOf(next);
      const endless =
        passed.has(next) ? LOOP
        : [...passed].filter((address) => formOf(address) === form).length + 1 >= SAME_FORM ? NEW_EACH_TIME
        : passed.size > MAX_REDIRECTS ? TOO_MANY
        : null;
      if (endless) {
        results.set(url, { ...unverified(endless), redirectsTo: null });
        return null;
      }
      current = next;
      const refused = refuse?.(next) ?? null;
      const unasked =
        refused ? `redirects to an address that was ${refused}`
        : hosts.of(next).stopped === HOST_REFUSED ? 'redirects to a host that kept refusing requests (rate limit)'
        : hosts.of(next).stopped ? 'redirects to a host that stopped answering'
        : run.requests <= 0 ? 'redirects, and no request was left within max_urls to follow it'
        : null;
      if (unasked) {
        results.set(url, unverified(unasked));
        return null;
      }
      passed.add(next);
    }
  } catch (error) {
    const asked = heard.get(current);
    if (error instanceof RequestAbandonedError && (asked !== undefined || current !== url)) {
      results.set(url, { ...droppedAnswer(url, asked ?? 0), ...redirected() });
    }
    throw error;
  }
}
