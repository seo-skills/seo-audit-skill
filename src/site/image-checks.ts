/**
 * Image checking for a whole run.
 *
 * Every unique image URL of the run is asked once, however many pages show
 * it: HEAD, confirmed with GET when HEAD fails. The answers are shared by
 * `images-broken` (does it load), `images-size` and `images-responsive` (how
 * large is the file the server states).
 *
 * The first {@link ALWAYS_CHECKED} images of each page are asked whatever the
 * budget. The rest are asked most shown first, spaced per host like page
 * requests, between the first ones and then for as long as the budget says. An image the budget did not reach is
 * listed as not checked and never makes a page pass.
 *
 * An image whose `src` is over {@link HEAVY_BYTES} but whose `srcset` gives
 * every common screen another file costs one more request, for the size of the
 * file they load instead (`ImageInfo.loaded`).
 *
 * In a crawl, images on other hosts than the site's own (a CDN) are asked
 * while the pages are fetched: {@link EarlyImageChecks}. The site's own images
 * wait for the pages: a page fetch takes every turn the site's limits give.
 */
import type { ImageInfo } from '../types.js';
import { RequestAbandonedError, type UrlInfo, type UrlService } from '../net/url-service.js';
import { waitUnlessAborted } from '../errors.js';

/** A file larger than this is reported by `images-size` */
export const HEAVY_BYTES = 200 * 1024;

/** What the checks read of an image */
type ImageRef = Pick<ImageInfo, 'src' | 'loaded'>;

/** Images of a page asked before, and outside, the budget */
export const ALWAYS_CHECKED = 20;

/** A single-page audit gives the images past the first 20 this long */
export const SINGLE_PAGE_IMAGE_BUDGET_MS = 30_000;

export interface ImageCheck {
  /** Image URL (no fragment) to its answer */
  results: Map<string, UrlInfo>;
  /** Images past a page's limit or the run's budget: never counted either way */
  notChecked: Set<string>;
}

export interface ImageBudget {
  /** Images of one page to ask, the first in the document first */
  maxPerPage: number;
  /** Unique images past the first 20 of their page to ask in the run */
  maxUrls: number;
  /** Longest time for those once the first 20 of every page are done, in ms */
  budgetMs: number;
  /** When the run's own time limit ends (epoch ms); those requests stop there */
  deadline?: number;
  /** Gap between two of those requests to one host, in ms; a function gives each host (with its port) its own */
  hostDelayMs?: number | ((host: string) => number);
  signal?: AbortSignal;
}

/** The URL to request for an image, or null for one that is not http(s) */
export function imageTarget(src: string): string | null {
  try {
    const url = new URL(src);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** A page's unique image URLs, in document order */
export function pageImageTargets(images: ReadonlyArray<Pick<ImageInfo, 'src'>>): string[] {
  const targets = new Set<string>();
  for (const { src } of images) {
    const target = imageTarget(src);
    if (target) targets.add(target);
  }
  return [...targets];
}

/**
 * For each image of a page that no common screen loads from its `src`, the
 * files they load instead. An address used twice counts only when that holds
 * in both places.
 */
function loadedElsewhere(images: ReadonlyArray<ImageRef>): Map<string, Set<string>> {
  const found = new Map<string, Set<string> | null>();
  for (const { src, loaded } of images) {
    const target = imageTarget(src);
    if (!target) continue;
    const file = loaded === undefined ? null : imageTarget(loaded);
    const known = found.get(target);
    if (!file || known === null) found.set(target, null);
    else if (known) known.add(file);
    else found.set(target, new Set([file]));
  }
  return new Map([...found].filter((entry): entry is [string, Set<string>] => entry[1] !== null));
}

const statedSize = (info: UrlInfo | undefined): number | null => (info?.verdict === 'ok' && info.status === 200 ? info.contentLength : null);

/** The link cache remembers that an image loads, not how large it is */
const isUnsized = (info: UrlInfo) => info.cached === true && info.verdict === 'ok' && info.contentLength === null;

/** Images one page asks for, split at {@link ALWAYS_CHECKED}; `past` is over the page's limit */
function split(images: ReadonlyArray<Pick<ImageInfo, 'src'>>, maxPerPage: number): { first: string[]; rest: string[]; past: string[] } {
  const targets = pageImageTargets(images);
  const always = Math.min(ALWAYS_CHECKED, maxPerPage);
  return { first: targets.slice(0, always), rest: targets.slice(always, maxPerPage), past: targets.slice(maxPerPage) };
}

const delayFor = ({ hostDelayMs = 0 }: Pick<ImageBudget, 'hostDelayMs'>, host: string): number =>
  typeof hostDelayMs === 'function' ? hostDelayMs(host) : hostDelayMs;

/** Requests one host gets at a time from {@link EarlyImageChecks}: the service's own per-host default */
const EARLY_PER_HOST = 2;

/** How long a request in flight when the crawl ends may still take before it is dropped, and asked again */
const EARLY_GRACE_MS = 1000;

interface EarlyHost {
  name: string;
  /** Among the first of some page: asked first, and not spaced, as after a crawl */
  first: Set<string>;
  /** The others, to the number of pages showing them so far */
  rest: Map<string, number>;
  running: number;
  /** No spaced request to this host starts before this time */
  slot: number;
  rateLimited: boolean;
}

/**
 * Images on other hosts, asked while the crawl fetches pages.
 *
 * Each host has a queue of its own under the limits it would have after the
 * crawl, so a slow one holds up neither the pages nor another host. `finish`
 * hands over what was answered; {@link checkImages} asks the rest.
 */
export class EarlyImageChecks {
  private readonly hosts = new Map<string, EarlyHost>();
  private readonly seen = new Set<string>();
  private readonly results = new Map<string, UrlInfo>();
  /** The crawl is over: nothing more is started */
  private readonly over = new AbortController();
  /** The grace is over too: what is in flight is dropped */
  private readonly stop = new AbortController();
  private readonly running = new Set<Promise<void>>();
  private restAsked = 0;

  constructor(
    private readonly service: UrlService,
    private readonly budget: Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'hostDelayMs' | 'signal'>
  ) {}

  /** Queue a page's images that are not on a host the crawl fetches pages from */
  add(images: ReadonlyArray<Pick<ImageInfo, 'src'>>): void {
    if (this.over.signal.aborted) return;
    const { first, rest } = split(images, this.budget.maxPerPage);
    for (const target of first) {
      const host = this.hostFor(target);
      if (!host) continue;
      host.rest.delete(target);
      host.first.add(target);
    }
    for (const target of rest) {
      const host = this.hostFor(target);
      if (host && !host.first.has(target)) host.rest.set(target, (host.rest.get(target) ?? 0) + 1);
    }
    for (const host of this.hosts.values()) {
      while (host.running < EARLY_PER_HOST && host.running < host.first.size + host.rest.size) this.start(host);
    }
  }

  /** Start nothing more, give what is in flight a moment, and return the answers */
  async finish(): Promise<Map<string, UrlInfo>> {
    this.over.abort();
    const timer = setTimeout(() => this.stop.abort(), EARLY_GRACE_MS);
    await Promise.all(this.running);
    clearTimeout(timer);
    return this.results;
  }

  /** The queue of a target's host; null for one already asked, or on a host the crawl fetches pages from */
  private hostFor(target: string): EarlyHost | null {
    if (this.seen.has(target) || this.service.isSite(target)) return null;
    const name = new URL(target).host;
    let host = this.hosts.get(name);
    if (!host) {
      host = { name, first: new Set(), rest: new Map(), running: 0, slot: 0, rateLimited: false };
      this.hosts.set(name, host);
    }
    return host;
  }

  private start(host: EarlyHost): void {
    host.running++;
    // A failure here is not the run's: whatever got no answer is asked again
    // after the crawl, and a cancelled run is stopped by the crawl itself
    const lane: Promise<void> = this.askQueued(host)
      .catch(() => {})
      .finally(() => {
        host.running--;
        this.running.delete(lane);
      });
    this.running.add(lane);
  }

  private async askQueued(host: EarlyHost): Promise<void> {
    const over = this.over.signal;
    const stop = this.stop.signal;
    const turn = async (until: AbortSignal) => {
      const wait = host.slot - Date.now();
      host.slot = Math.max(host.slot, Date.now()) + delayFor(this.budget, host.name);
      if (wait > 0) await waitUnlessAborted(wait, this.budget.signal, until);
    };
    while (!over.aborted && !this.budget.signal?.aborted && !host.rateLimited) {
      let [target] = host.first;
      const spaced = target === undefined;
      if (target === undefined) {
        if (host.rest.size === 0 || this.restAsked >= this.budget.maxUrls) return;
        this.restAsked++;
        await turn(over);
        if (over.aborted || host.rest.size === 0) {
          this.restAsked--;
          return;
        }
        // Chosen after the wait: pages that came meanwhile count
        [target] = [...host.rest].reduce((most, entry) => (entry[1] > most[1] ? entry : most));
      }
      host.first.delete(target);
      host.rest.delete(target);
      this.seen.add(target);
      let info = await this.service.get(target, spaced ? { beforeFallback: () => turn(stop) } : {}, stop);
      this.results.set(target, info);
      if (info.rateLimited) host.rateLimited = true;
      if (!isUnsized(info)) continue;
      await turn(over);
      if (over.aborted) return;
      info = await this.service.get(target, { method: 'HEAD' }, stop);
      if (info.status === 200) this.results.set(target, info);
    }
  }
}

/** Requests to one host queued at a time among the first images: enough to keep the host's slots full */
const FIRST_LANES = 8;

/**
 * Ask every image of `pages` once, within `budget`; see the module comment.
 * `known` holds the answers a crawl already has.
 *
 * While the first images of the pages are asked, the others already go one
 * at a time per host in between, inside the same request slots; their budget
 * starts when the first ones are done.
 */
export async function checkImages(
  service: UrlService,
  pages: ReadonlyArray<{ images: ReadonlyArray<ImageRef> }>,
  budget: ImageBudget,
  known: ReadonlyMap<string, UrlInfo> = new Map()
): Promise<ImageCheck> {
  const first = new Set<string>();
  /** Every other image a page may ask for, to the number of pages showing it */
  const shown = new Map<string, number>();
  const notChecked = new Set<string>();
  for (const page of pages) {
    const { first: always, rest, past } = split(page.images, budget.maxPerPage);
    for (const target of always) first.add(target);
    for (const target of rest) shown.set(target, (shown.get(target) ?? 0) + 1);
    for (const target of past) notChecked.add(target);
  }
  // Map order is page order, and the sort is stable
  const rest = [...shown].filter(([target]) => !first.has(target));
  const more = rest.filter(([target]) => !known.has(target)).sort(([, a], [, b]) => b - a).map(([target]) => target);
  const queue = more.slice(0, Math.max(0, budget.maxUrls - (rest.length - more.length)));
  for (const target of more) notChecked.add(target);

  const results = new Map(known);
  const refusedBy = new Set([...known.values()].filter((info) => info.rateLimited).map((info) => new URL(info.url).host));
  /** Each host's first answer, which says whether it can take more */
  const answered = new Map<string, Promise<unknown>>();
  const firsts = Promise.all(
    [...byHost([...first].filter((target) => !known.has(target)))].map(async ([host, own]) => {
      const lane = async () => {
        for (let target = own.shift(); target !== undefined; target = own.shift()) {
          const asked = service.status(target);
          if (!answered.has(host)) answered.set(host, asked);
          const info = await asked;
          results.set(target, info);
          if (info.rateLimited) refusedBy.add(host);
        }
      };
      await Promise.all(Array.from({ length: FIRST_LANES }, lane));
    })
  );
  const window = new Window(budget, firsts);
  try {
    await Promise.all([
      firsts,
      askWithin(queue, window, refusedBy, budget, async (target, stop, turn) => {
        const info = await service.get(target, { beforeFallback: turn }, stop);
        results.set(target, info);
        return info;
      }, answered),
    ]);
    // The size is asked for once more, or a second crawl within the cache's
    // lifetime would no longer see the heavy images the first one reported
    const unsized = [...results].filter(([, info]) => isUnsized(info)).map(([target]) => target);
    await askWithin(unsized, window, refusedBy, budget, async (target, stop) => {
      const info = await service.get(target, { method: 'HEAD' }, stop);
      if (info.status === 200) results.set(target, info);
      return info;
    });
    // Images of `first` are asked whatever the budget, and so is what is loaded in their place
    const always = new Set<string>();
    const others = new Set<string>();
    for (const page of pages) {
      for (const [target, files] of loadedElsewhere(page.images)) {
        if ((statedSize(results.get(target)) ?? 0) <= HEAVY_BYTES) continue;
        for (const file of files) if (statedSize(results.get(file)) === null) (first.has(target) ? always : others).add(file);
      }
    }
    const askSize = async (target: string, stop?: AbortSignal, turn?: () => Promise<void>) => {
      let info = results.get(target) ?? (await service.get(target, turn ? { beforeFallback: turn } : {}, stop));
      if (isUnsized(info)) {
        const sized = await service.get(target, { method: 'HEAD' }, stop);
        if (sized.status === 200) info = sized;
      }
      results.set(target, info);
      if (info.rateLimited) refusedBy.add(new URL(target).host);
      return info;
    };
    await Promise.all(
      [...byHost([...always])].map(async ([host, own]) => {
        for (const target of own) if (!refusedBy.has(host)) await askSize(target);
      })
    );
    await askWithin([...others].filter((target) => !always.has(target)), window, refusedBy, budget, askSize);
  } finally {
    window.close();
  }

  for (const target of results.keys()) notChecked.delete(target);
  return { results, notChecked };
}

function byHost(targets: string[]): Map<string, string[]> {
  const hosts = new Map<string, string[]>();
  for (const target of targets) {
    const { host } = new URL(target);
    const own = hosts.get(host);
    if (own) own.push(target);
    else hosts.set(host, [target]);
  }
  return hosts;
}

/** When the images past the first ones may be asked: until the budget, counted from the end of `firsts`, or the run's time limit ends */
class Window {
  private readonly stop = new AbortController();
  private readonly timers: NodeJS.Timeout[] = [];
  /** The first images are done: the host's slots are free */
  firstsDone = false;

  constructor(budget: ImageBudget, firsts: Promise<unknown>) {
    if (budget.budgetMs <= 0) this.close();
    if (budget.deadline !== undefined) this.closeIn(budget.deadline - Date.now());
    firsts.then(
      () => {
        this.firstsDone = true;
        this.closeIn(budget.budgetMs);
      },
      () => this.close()
    );
  }

  get signal(): AbortSignal {
    return this.stop.signal;
  }

  close(): void {
    this.stop.abort();
    for (const timer of this.timers) clearTimeout(timer);
  }

  private closeIn(ms: number): void {
    if (this.stop.signal.aborted) return;
    if (ms <= 0) this.close();
    else this.timers.push(setTimeout(() => this.close(), ms));
  }
}

/** Run `ask` over `targets`, host by host, one request started per host each `hostDelayMs`, while `window` is open */
async function askWithin(
  targets: string[],
  window: Window,
  refusedBy: Set<string>,
  budget: ImageBudget,
  ask: (target: string, stop: AbortSignal, turn: () => Promise<void>) => Promise<UrlInfo>,
  answered: ReadonlyMap<string, Promise<unknown>> = new Map()
): Promise<void> {
  const stop = window.signal;
  // Kept and thrown at the end: a request may fail while others are still to start
  let failure: { error: unknown } | undefined;
  await Promise.all(
    [...byHost(targets)].map(async ([host, own]) => {
      await answered.get(host);
      let slot = Date.now();
      const turn = async () => {
        const wait = slot - Date.now();
        slot = Math.max(slot, Date.now()) + delayFor(budget, host);
        if (wait > 0) await waitUnlessAborted(wait, budget.signal, stop);
      };
      const asked: Array<Promise<void>> = [];
      for (const target of own) {
        // A host still rate-limiting after its retries is left alone
        if (stop.aborted || refusedBy.has(host)) break;
        await turn();
        if (stop.aborted) break;
        const request = ask(target, stop, turn).then(
          (info) => {
            if (info.rateLimited) refusedBy.add(host);
          },
          (error) => {
            if (error instanceof RequestAbandonedError) return;
            failure ??= { error };
            window.close();
          }
        );
        asked.push(request);
        if (!window.firstsDone) await request;
      }
      await Promise.all(asked);
    })
  );
  if (failure) throw failure.error;
}

/** How one page's images came out */
export interface PageImages {
  /** Unique http(s) images on the page */
  total: number;
  /** Images with an answer that settles whether they load */
  checked: number;
  /** Images past the budget */
  notChecked: number;
  /** Images whose server refused, or did not answer in time */
  unverified: number;
  broken: UrlInfo[];
  /**
   * The bytes each image's server states, by address. Where `src` is over
   * {@link HEAVY_BYTES} and no common screen loads it, the address and size
   * of the file they load instead.
   */
  sizes: Map<string, number>;
  /** Images over that size whose replacement was not asked */
  sizeNotChecked: number;
}

/**
 * An image a visitor does not see. `broken` is the verdict a link gets; a 400
 * confirmed with GET is an image server refusing the URL itself (a resizer
 * given a bad address), which it refuses to every visitor.
 */
export function isBrokenImage(info: UrlInfo): boolean {
  return info.verdict === 'broken' || info.status === 400;
}

/** Read one page's images from the run's check */
export function pageImages(check: ImageCheck, images: ReadonlyArray<ImageRef>): PageImages {
  const targets = pageImageTargets(images);
  const elsewhere = loadedElsewhere(images);
  const page: PageImages = { total: targets.length, checked: 0, notChecked: 0, unverified: 0, broken: [], sizes: new Map(), sizeNotChecked: 0 };
  for (const target of targets) {
    const info = check.results.get(target);
    // A replayed run with no recording of an image, or one out of time, did not check it
    if (!info || info.failure === 'replay-miss' || info.failure === 'time-limit') page.notChecked++;
    else if (isBrokenImage(info)) {
      page.checked++;
      page.broken.push(info);
    } else if (info.verdict !== 'ok') page.unverified++;
    else {
      page.checked++;
      const bytes = statedSize(info);
      if (bytes === null) continue;
      const files = bytes > HEAVY_BYTES ? elsewhere.get(target) : undefined;
      if (!files) {
        page.sizes.set(target, bytes);
        continue;
      }
      let unread = false;
      for (const file of files) {
        const answer = check.results.get(file);
        const size = statedSize(answer);
        if (size !== null) page.sizes.set(file, size);
        else if (!answer) unread = true;
      }
      if (unread) page.sizeNotChecked++;
    }
  }
  return page;
}
