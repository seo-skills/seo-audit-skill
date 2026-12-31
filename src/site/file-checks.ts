/**
 * What came of every file a run's pages use.
 *
 * Three sources, the cheapest first: the image checks have asked the images,
 * a browser that rendered pages has loaded their files, and only a file
 * neither knows is requested, once however many pages use it: scripts,
 * stylesheets, and the images that are no `<img>`.
 *
 * All of them together have one time limit. On the hosts the crawl read they
 * are asked as fast as the host's request slots and its Crawl-delay let them,
 * the first {@link ALWAYS_CHECKED} of each page before the others; on other
 * hosts they are spaced. A host that gives no answer to
 * {@link FAILURES_IN_A_ROW} files in a row is left alone, so that a broken
 * one costs seconds and not the whole limit.
 *
 * A request is a GET, and its body is counted as it arrives. A HEAD would
 * be lighter, but most servers state no length for a file they compress, so a
 * second request would have to follow for the size. Redirects are followed one
 * at a time: each address has to be one robots.txt lets this crawler ask for.
 */
import type { FileAnswer, FileCheck, ImageCheck, PageFile, UrlInfo, UrlRequester } from '../types.js';
import { REDIRECTS, RequestAbandonedError, verdictFor } from '../net/url-service.js';
import { brokenReason, unverifiedReason } from './external-links.js';
import { cutShortReason, FAILURES_IN_A_ROW, HOST_STOPPED, listen, MAX_COUNTED_BYTES, NOT_ASKED, OUT_OF_BUDGET, OUT_OF_TIME, type Heard } from './file-words.js';
import { ALWAYS_CHECKED, askWithin, byHost, FIRST_LANES, isBrokenImage, Window, type ImageBudget } from './image-checks.js';
import { browserFiles, pageFiles } from './page-files.js';
import type { ResourceRequest } from './resource-requests.js';
import { decodedSize, isCompressed, isSuccess } from './resources.js';

/** What limits the requests: the options of the image checks, and a time limit for all of them together */
export type FileBudget = Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'budgetMs' | 'deadline' | 'hostDelayMs' | 'signal' | 'onStart'> & {
  /** Most time for one request, its body included (default: the service's own) */
  requestMs?: number;
};

type FilePage = Parameters<typeof pageFiles>[0];

/** Most redirects followed for one file: each is a request of its own */
const MAX_REDIRECTS = 5;
/** Addresses of one form in a chain that say it makes a new one each time */
const SAME_FORM = 5;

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
  ['host-refused', HOST_STOPPED],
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

  const first: PageFile[] = [];
  const rest: PageFile[] = [];
  // The files on most pages first; the sort keeps page order among equals
  for (const { file, past, first: among } of [...wanted.values()].sort((a, b) => b.pages - a.pages)) {
    // One address may be an image on another page
    if (results.has(file.url)) continue;
    const refused = refuse?.(file.url) ?? null;
    results.set(file.url, unknownAnswer(file.url, refused ?? OUT_OF_BUDGET));
    if (refused !== null || past) continue;
    if (among && service.isSite(file.url)) first.push(file);
    else if (rest.length < budget.maxUrls) rest.push(file);
  }
  if (first.length + rest.length > 0) await request(first, rest, images, ask, results);
  const leftFor = (why: string) => [...results.values()].filter(({ reason }) => reason === why).length;
  return { results, notAsked: { pastLimit: leftFor(OUT_OF_BUDGET), outOfTime: leftFor(OUT_OF_TIME), hostStopped: leftFor(HOST_STOPPED) } };
}

/** An image the image checks have no answer for: past their limits, or dropped at them */
function imageNotRead(url: string, images: ImageCheck | undefined, heard: Heard | undefined): FileAnswer {
  if (!images?.notChecked.has(url)) return unknownAnswer(url, NOT_ASKED);
  const status = heard?.get(url);
  return status === undefined ? unknownAnswer(url, OUT_OF_BUDGET) : droppedAnswer(url, status);
}

/** A request that went out and was dropped: asked, with what is known of it */
const droppedAnswer = (url: string, status: number): FileAnswer => ({ ...unknownAnswer(url, cutShortReason(status)), check: 'unverified', status: status || null });

/** No answer to go by: silence, a refusal, a server error, or a body that did not end. A host that does not exist says so at once */
const isFailure = ({ status, failure, bodyCut }: UrlInfo): boolean => (status === 0 ? failure !== 'dns' && failure !== 'refused' : isRefusal(status) || bodyCut === true);
const isRefusal = (status: number): boolean => status === 429 || status >= 500;

/** Which hosts still answer, counted by file and in a row */
class HostWatch {
  private readonly failures = new Map<string, Set<string>>();
  private readonly stops = new Map<string, AbortController>();
  /** Hosts left alone */
  readonly stopped = new Set<string>();

  constructor(private readonly over: AbortSignal) {}

  /** Ends with the time limit, and when the host is left alone */
  signal(host: string): AbortSignal {
    let stop = this.stops.get(host);
    if (!stop) this.stops.set(host, (stop = new AbortController()));
    return AbortSignal.any([this.over, stop.signal]);
  }

  answered(host: string): void {
    this.failures.delete(host);
  }

  failed(host: string, file: string): void {
    const files = this.failures.get(host) ?? new Set();
    this.failures.set(host, files.add(file));
    if (files.size < FAILURES_IN_A_ROW) return;
    this.stopped.add(host);
    this.stops.get(host)?.abort();
  }
}

async function request(first: PageFile[], rest: PageFile[], images: ImageCheck | undefined, ask: FileRequests, results: Map<string, FileAnswer>): Promise<void> {
  const { budget, service } = ask;
  const files = new Map([...first, ...rest].map((file) => [file.url, file]));
  const left = new Set(files.keys());
  budget.onStart?.(files.size, () => files.size - left.size, () => [...left]);
  const until = Math.min(Date.now() + budget.budgetMs, budget.deadline ?? Infinity);
  const window = new Window(budget, Promise.resolve());
  const watch = new HostWatch(window.signal);
  // A host that still refused the images after their retries is left alone
  for (const info of images?.results.values() ?? []) if (info.rateLimited) watch.stopped.add(new URL(info.url).host);
  const run: Run = { ...ask, watch, until, heard: new Map(), results, requests: first.length + budget.maxUrls };
  const one = async (url: string, turn?: () => Promise<void>): Promise<UrlInfo> => {
    const info = await follow(files.get(url)!, run, turn);
    left.delete(url);
    return info;
  };

  /** The site's own files: no space between them but what the host asks for */
  const inLanes = ([host, own]: [string, string[]]) => {
    const lane = async () => {
      while (!window.signal.aborted && !watch.stopped.has(host) && run.requests > 0) {
        const url = own.shift();
        if (url === undefined) return;
        await one(url).catch((error: unknown) => {
          if (!(error instanceof RequestAbandonedError)) throw error;
        });
      }
    };
    return Promise.all(Array.from({ length: FIRST_LANES }, lane));
  };
  const spaced = rest.filter(({ url }) => !service.isSite(url)).map(({ url }) => url);
  const fast = [...first, ...rest.filter(({ url }) => service.isSite(url))].map(({ url }) => url);
  try {
    await Promise.all([...[...byHost(fast)].map(inLanes), askWithin(spaced, window, watch.stopped, budget, (url, _stop, turn) => one(url, turn))]);
  } finally {
    window.close();
  }
  for (const url of left) {
    if (results.get(url)!.reason !== OUT_OF_BUDGET) continue;
    if (watch.stopped.has(new URL(url).host)) results.set(url, unknownAnswer(url, HOST_STOPPED));
    else if (run.requests > 0) results.set(url, unknownAnswer(url, OUT_OF_TIME));
  }
}

/** What the requests of one run share */
interface Run extends FileRequests {
  watch: HostWatch;
  /** When nothing is waited for any more (epoch ms) */
  until: number;
  heard: Heard;
  results: Map<string, FileAnswer>;
  /** Requests that may still be made, those for the targets of redirects included */
  requests: number;
}

/** Ask for one file, redirect by redirect, and note its answer. One that is dropped is noted with what was heard until then. */
async function follow(file: PageFile, run: Run, turn?: () => Promise<void>): Promise<UrlInfo> {
  const { service, refuse, budget, watch, until, heard, results } = run;
  const { url } = file;
  const passed = new Set([url]);
  let current = url;
  let redirectStatus: number | undefined;
  const redirected = () => ({ redirectsTo: current === url ? null : current, redirectStatus: redirectStatus ?? null });
  const unverified = (reason: string): FileAnswer => ({ ...unknownAnswer(url, reason), check: 'unverified', ...redirected() });
  try {
    for (;;) {
      const { host } = new URL(current);
      const note = listen(heard, current);
      const asked = current;
      run.requests--;
      const info = await service.get(
        current,
        {
          method: 'GET', followRedirects: false, countBody: MAX_COUNTED_BYTES, until,
          ...(budget.requestMs !== undefined && { timeoutMs: budget.requestMs }),
          heard: (status) => {
            note(status);
            // Counted when heard: the retries of three refused files would wait for minutes
            if (isRefusal(status)) watch.failed(host, asked);
          },
        },
        watch.signal(host)
      );
      if (isFailure(info)) watch.failed(host, current);
      else if (info.status !== 0) watch.answered(host);
      if (!REDIRECTS.has(info.status) || info.location === undefined) {
        const redirects = passed.size - 1;
        const end: UrlInfo = { ...info, url, finalUrl: current, ...(redirects > 0 && { redirects, redirectStatus: redirectStatus! }) };
        if (redirects > 0 && info.failure === 'dns') end.missingHost = new URL(current).hostname;
        results.set(url, answerOfInfo(file, end));
        // Another host's refusal says nothing about the one that redirects there
        return host === new URL(url).host ? end : { ...end, rateLimited: false };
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
        return info;
      }
      current = next;
      const refused = refuse?.(next) ?? null;
      const unasked =
        refused ? `redirects to an address that was ${refused}`
        : watch.stopped.has(new URL(next).host) ? 'redirects to a host that stopped answering'
        : run.requests <= 0 ? 'redirects, and no request was left within max_urls to follow it'
        : null;
      if (unasked) {
        results.set(url, unverified(unasked));
        return info;
      }
      passed.add(next);
      await turn?.();
    }
  } catch (error) {
    const asked = heard.get(current);
    if (error instanceof RequestAbandonedError && (asked !== undefined || current !== url)) {
      results.set(url, { ...droppedAnswer(url, asked ?? 0), ...redirected() });
    }
    throw error;
  }
}
