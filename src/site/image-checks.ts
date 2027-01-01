/**
 * Image checking for a whole run.
 *
 * Every unique image URL of the run is asked once, however many pages show
 * it: HEAD, confirmed with GET when HEAD fails, or states no weight or one the
 * file cannot have. The answers are shared by
 * `images-broken` (does it load), `images-size` and `images-responsive` (how
 * large is the file the server states).
 *
 * The first {@link ALWAYS_CHECKED} images of each page are asked whatever the
 * budget. The rest are asked most shown first, and of those shown alike the
 * ones that complete a page soonest, spaced per host like page requests,
 * between the first ones and then for as long as the budget says. An image the
 * budget did not reach is listed as not checked and never makes a
 * page pass.
 *
 * An image whose `srcset` or `<picture>` gives a common screen another file
 * than its `src` (`ImageInfo.loaded`) costs one more request, for the widest
 * of them: that file can be gone, or heavy, while `src` is neither. It is
 * always within the budget, except in place of a `src` over
 * {@link HEAVY_BYTES} that no screen loads and that is among the first
 * {@link ALWAYS_CHECKED}. The files of those first images take their place
 * among the other images by the pages that show them; the rest come after every
 * image itself. Where the budget ends first, the image is judged by `src` and
 * counted. The narrower ones are asked only when `src` is over the limit, no
 * screen loads it and the widest is not over the limit itself. None of them is
 * asked for a run whose rules do not read it: {@link ImageBudget.srcOnly}.
 *
 * In a crawl, images on other hosts than the site's own (a CDN) are asked
 * while the pages are fetched: {@link EarlyImageChecks}. The site's own images
 * wait for the pages: a page fetch takes every turn the site's limits give.
 */
import type { ImageCheck, ImageInfo, UrlInfo, UrlRequester } from '../types.js';
import { RequestAbandonedError } from '../net/url-service.js';
import { waitUnlessAborted } from '../shared/errors.js';
import { listen, type Heard } from './file-words.js';

/** A file larger than this is reported by `images-size` */
export const HEAVY_BYTES = 200 * 1024;

/** What the checks read of an image */
type ImageRef = Pick<ImageInfo, 'src' | 'loaded'>;

/** Images of a page asked before, and outside, the budget */
export const ALWAYS_CHECKED = 20;

/** A single-page audit gives the images past the first 20 this long */
export const SINGLE_PAGE_IMAGE_BUDGET_MS = 30_000;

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
  /** Ask for no file screens load in place of `src`: only `images-size` and `images-broken` read them */
  srcOnly?: boolean;
  /** Where to note how far each request got that stops with the budget, for the list of files */
  heard?: Heard;
  /** Told how many images the run is about to check, those already known among them, and how to read how many are answered */
  onStart?: (total: number, checked: () => number, left: () => string[]) => void;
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

interface Shown {
  /** Every file common screens load for the image, `src` among them when one of them does */
  files: Set<string>;
  /** Of each place it is shown, the widest file that is not `src` */
  widest: Set<string>;
}

/** What screens load for each image of a page. An address used twice is loaded as either place says */
function shownFiles(images: ReadonlyArray<ImageRef>): Map<string, Shown> {
  const found = new Map<string, Shown>();
  for (const { src, loaded } of images) {
    const target = imageTarget(src);
    if (!target) continue;
    let shown = found.get(target);
    if (!shown) found.set(target, (shown = { files: new Set(), widest: new Set() }));
    const files = (loaded ?? []).map(imageTarget).filter((file): file is string => file !== null);
    if (files.length === 0) files.push(target);
    for (const file of files) shown.files.add(file);
    if (files[0] !== target) shown.widest.add(files[0]!);
  }
  return found;
}

const statedSize = (info: UrlInfo | undefined): number | null => (info?.verdict === 'ok' && info.status === 200 ? info.contentLength : null);

/** The width a resizing address asks for: `?imwidth=160`, `?w=640` */
const ASKED_WIDTH = /[?&](?:w|width|imwidth|wid)=(\d{1,4})(?:px)?(?:&|$)/i;

/** The bytes of the uncompressed picture, twice as high as wide, at the width an address asks for: no file sent for it is heavier */
function heaviestOf(target: string): number {
  const width = Number(ASKED_WIDTH.exec(target)?.[1] ?? 0);
  return width > 0 ? Math.max(HEAVY_BYTES, width * width * 2 * 4) : Infinity;
}

/** Whether an image's weight depends on its narrower files too; see the module comment */
function narrowerCount(target: string, { files, widest }: Shown, results: ReadonlyMap<string, UrlInfo>): boolean {
  if (files.has(target) || (statedSize(results.get(target)) ?? 0) <= HEAVY_BYTES) return false;
  return [...widest].every((file) => (statedSize(results.get(file)) ?? 0) <= HEAVY_BYTES);
}

/** The link cache remembers that an image loads, not how large it is */
const isUnsized = (info: UrlInfo) => info.cached === true && info.verdict === 'ok' && info.contentLength === null;

/** An image that loads, with no size stated yet */
const isWeightless = (info: UrlInfo) => info.verdict === 'ok' && info.status === 200 && info.contentLength === null;

/**
 * Files one page asks for, its images split at {@link ALWAYS_CHECKED}; `past`
 * is over the page's limit. `instead` is what screens load in place of one of
 * the first, `extra` in place of the others.
 */
function split(images: ReadonlyArray<ImageRef>, { maxPerPage, srcOnly }: Pick<ImageBudget, 'maxPerPage' | 'srcOnly'>): { first: string[]; instead: string[]; rest: string[]; extra: string[]; past: string[] } {
  const shown = shownFiles(images);
  const targets = [...shown.keys()];
  const always = Math.min(ALWAYS_CHECKED, maxPerPage);
  const widest = (own: string[]) => (srcOnly ? [] : own).flatMap((target) => [...shown.get(target)!.widest]);
  const first = targets.slice(0, always);
  const rest = targets.slice(always, maxPerPage);
  return { first, instead: widest(first), rest, extra: widest(rest), past: targets.slice(maxPerPage) };
}

const delayFor = ({ hostDelayMs = 0 }: Pick<ImageBudget, 'hostDelayMs'>, host: string): number =>
  typeof hostDelayMs === 'function' ? hostDelayMs(host) : hostDelayMs;

const hearing = ({ heard }: Pick<ImageBudget, 'heard'>, target: string) => heard && { heard: listen(heard, target) };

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
  /** The same for what screens load in their place: asked when no image waits */
  instead: Map<string, number>;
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
    private readonly service: UrlRequester,
    private readonly budget: Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'hostDelayMs' | 'signal' | 'srcOnly' | 'heard'>
  ) {}

  /** Queue a page's images that are not on a host the crawl fetches pages from */
  add(images: ReadonlyArray<ImageRef>): void {
    if (this.over.signal.aborted) return;
    const { first, instead, rest, extra } = split(images, this.budget);
    for (const target of first) {
      const host = this.hostFor(target);
      if (!host) continue;
      host.rest.delete(target);
      host.instead.delete(target);
      host.first.add(target);
    }
    for (const target of rest) {
      const host = this.hostFor(target);
      if (!host || host.first.has(target)) continue;
      host.instead.delete(target);
      host.rest.set(target, (host.rest.get(target) ?? 0) + 1);
    }
    for (const target of [...instead, ...extra]) {
      const host = this.hostFor(target);
      if (host && !host.first.has(target) && !host.rest.has(target)) host.instead.set(target, (host.instead.get(target) ?? 0) + 1);
    }
    for (const host of this.hosts.values()) {
      while (host.running < EARLY_PER_HOST && host.running < host.first.size + (this.nextRest(host)?.size ?? 0)) this.start(host);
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
      host = { name, first: new Set(), rest: new Map(), instead: new Map(), running: 0, slot: 0, rateLimited: false };
      this.hosts.set(name, host);
    }
    return host;
  }

  /**
   * Which of a host's other files are next, null for none within the budget.
   * Files loaded in place of an image take at most half of it: a page still to
   * come may bring images, which count first.
   */
  private nextRest({ rest, instead }: EarlyHost): Map<string, number> | null {
    if (rest.size > 0) return this.restAsked < this.budget.maxUrls ? rest : null;
    return instead.size > 0 && this.restAsked * 2 < this.budget.maxUrls ? instead : null;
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
        if (!this.nextRest(host)) return;
        // Held during the wait, so that two hosts do not both take the last one
        this.restAsked++;
        await turn(over);
        this.restAsked--;
        // Chosen after the wait: pages that came meanwhile count
        const next = over.aborted ? null : this.nextRest(host);
        if (!next) return;
        this.restAsked++;
        [target] = [...next].reduce((most, entry) => (entry[1] > most[1] ? entry : most));
      }
      host.first.delete(target);
      host.rest.delete(target);
      host.instead.delete(target);
      this.seen.add(target);
      let info = await this.service.get(target, { ...hearing(this.budget, target), ...(spaced && { beforeFallback: () => turn(stop) }) }, stop);
      this.results.set(target, info);
      if (info.rateLimited) host.rateLimited = true;
      if (!isUnsized(info)) continue;
      // An answer from the link cache left the turn unused
      if (!spaced) await turn(over);
      if (over.aborted) return;
      info = await this.service.get(target, { method: 'HEAD' }, stop);
      if (info.status === 200) this.results.set(target, info);
    }
  }
}

/** Requests to one host queued at a time among the first images: enough to keep the host's slots full */
export const FIRST_LANES = 8;
/**
 * The same for the others meanwhile, where they are spaced: about a third of
 * the host's turns, for the {@link FIRST_LANES} would leave one of them one in
 * nine
 */
const SPACED_BETWEEN = 4;

/**
 * Ask every image of `pages` once, within `budget`; see the module comment.
 * `known` holds the answers a crawl already has.
 *
 * While the first images of the pages are asked, the others already go a few
 * at a time per host in between, inside the same request slots; their budget
 * starts when the first ones are done.
 */
export async function checkImages(
  service: UrlRequester,
  pages: ReadonlyArray<{ images: ReadonlyArray<ImageRef> }>,
  budget: ImageBudget,
  known: ReadonlyMap<string, UrlInfo> = new Map()
): Promise<ImageCheck> {
  const first = new Set<string>();
  /** Every other image a page may ask for, to the number of pages showing it */
  const shown = new Map<string, number>();
  /** The same for what screens load in place of the first */
  const besideFirst = new Map<string, number>();
  /** And in place of the others, which waits for every image itself */
  const instead = new Map<string, number>();
  /** Every file screens load, to the number of pages it is on; a `src` that none loads is not among them */
  const onPages = new Map<string, number>();
  const notChecked = new Set<string>();
  const others: string[][] = [];
  for (const page of pages) {
    const { first: own, instead: ownInstead, rest, extra, past } = split(page.images, budget);
    for (const target of own) first.add(target);
    for (const target of new Set(ownInstead)) besideFirst.set(target, (besideFirst.get(target) ?? 0) + 1);
    for (const file of new Set([...shownFiles(page.images).values()].flatMap(({ files }) => [...files]))) onPages.set(file, (onPages.get(file) ?? 0) + 1);
    others.push(rest);
    for (const target of rest) shown.set(target, (shown.get(target) ?? 0) + 1);
    for (const target of extra) instead.set(target, (instead.get(target) ?? 0) + 1);
    for (const target of past) notChecked.add(target);
  }
  /** Of each of those images, how many the page with the fewest still waits for: one more answer there settles a page */
  const left = new Map<string, number>();
  for (const own of others) {
    const waiting = own.filter((target) => !first.has(target) && !known.has(target));
    for (const target of waiting) left.set(target, Math.min(left.get(target) ?? Infinity, waiting.length));
  }
  for (const [target, on] of besideFirst) shown.set(target, Math.max(shown.get(target) ?? 0, on));
  // Map order is page order, and the sort is stable
  const none = budget.maxPerPage + 1;
  const byShown = (files: Map<string, number>) =>
    [...files].sort(([a, shownA], [b, shownB]) => shownB - shownA || (left.get(a) ?? none) - (left.get(b) ?? none)).map(([target]) => target);
  const rest = [...new Set([...byShown(shown), ...byShown(instead)])].filter((target) => !first.has(target));
  const more = rest.filter((target) => !known.has(target));
  const queue = more.slice(0, Math.max(0, budget.maxUrls - (rest.length - more.length)));
  for (const target of more) notChecked.add(target);

  const results = new Map(known);
  /** Files whose GET was answered: what it did not state, the server does not state */
  const weighed = new Set<string>();
  const total = new Set([...known.keys(), ...first, ...queue]).size;
  if (total > known.size) budget.onStart?.(total, () => results.size, () => [...first, ...queue].filter((target) => !results.has(target)));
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
  /**
   * The images that timed out, asked once more, one at a time per host: a
   * broken one is found on the second try. A host that never answered, or
   * stays silent again, is left alone.
   */
  const askSilentAgain = async () => {
    const answering = new Set([...results.values()].filter((info) => info.status > 0).map((info) => new URL(info.url).host));
    const silent = [...results].filter(([, info]) => info.failure === 'timeout').map(([target]) => target);
    await Promise.all(
      [...byHost(silent)].map(async ([host, own]) => {
        if (!answering.has(host)) return;
        for (const target of own) {
          if (budget.signal?.aborted || refusedBy.has(host) || (budget.deadline !== undefined && Date.now() >= budget.deadline)) return;
          const info = await service.statusAgain(target);
          results.set(target, info);
          if (info.rateLimited) refusedBy.add(host);
          if (info.status === 0) return;
        }
      })
    );
  };
  const window = new Window(budget, firsts);
  try {
    await Promise.all([
      firsts,
      askWithin(queue, window, refusedBy, budget, async (target, stop, turn) => {
        let info = await service.get(target, { beforeFallback: turn, ...hearing(budget, target) }, stop);
        results.set(target, info);
        // An answer from the link cache left the turn unused
        if (isUnsized(info)) {
          info = await service.get(target, { method: 'HEAD' }, stop);
          if (info.status === 200) results.set(target, info);
        }
        return info;
      }, answered),
    ]);
    await askSilentAgain();
    // The size is asked for once more, or a second crawl within the cache's
    // lifetime would no longer see the heavy images the first one reported
    const unsized = [...results].filter(([, info]) => isUnsized(info)).map(([target]) => target);
    await askWithin(unsized, window, refusedBy, budget, async (target, stop) => {
      const info = await service.get(target, { method: 'HEAD' }, stop);
      if (info.status === 200) results.set(target, info);
      return info;
    });
    // An image service may answer HEAD with the size of the original it holds: 929 KB for a file it
    // sends as 4. A weight no file of the width asked for can have is asked for again, with GET, and
    // so is one HEAD does not state: a server need not. The body is not read
    const confirmWeight = async (target: string, stop?: AbortSignal): Promise<UrlInfo> => {
      const info = await service.get(target, { method: 'GET' }, stop);
      if (info.verdict === 'ok' && info.status === 200) {
        weighed.add(target);
        if (info.contentLength !== null) results.set(target, info);
      }
      return info;
    };
    const confirmed = new Set<string>();
    const confirm = async (doubtful: (target: string, info: UrlInfo) => boolean) => {
      const targets = [...results].filter(([target, info]) => !confirmed.has(target) && doubtful(target, info)).map(([target]) => target);
      for (const target of targets) confirmed.add(target);
      await askWithin(targets.sort((x, y) => (onPages.get(y) ?? 0) - (onPages.get(x) ?? 0)), window, refusedBy, budget, confirmWeight);
    };
    const confirmHeavy = () => confirm((target, info) => (statedSize(info) ?? 0) > heaviestOf(target));
    const askSize = async (target: string, stop?: AbortSignal, turn?: () => Promise<void>) => {
      let info = results.get(target) ?? (await service.get(target, { ...hearing(budget, target), ...(turn && { beforeFallback: turn }) }, stop));
      if (isUnsized(info)) {
        const sized = await service.get(target, { method: 'HEAD' }, stop);
        if (sized.status === 200) info = sized;
      }
      results.set(target, info);
      if (info.rateLimited) refusedBy.add(new URL(target).host);
      return info;
    };
    // The narrower files of an image whose `src` is heavy and loaded by no screen: a phone's can
    // be another picture, heavier than the widest. For `first` the widest is asked whatever the budget
    const askNarrower = async () => {
      const always = new Set<string>();
      const within = new Set<string>();
      for (const page of budget.srcOnly ? [] : pages) {
        for (const [target, shownAs] of shownFiles(page.images)) {
          if (!narrowerCount(target, shownAs, results)) continue;
          for (const file of shownAs.files) if (!results.has(file) || isUnsized(results.get(file)!)) (first.has(target) && shownAs.widest.has(file) ? always : within).add(file);
        }
      }
      await Promise.all(
        [...byHost([...always])].map(async ([host, own]) => {
          for (const target of own) if (!refusedBy.has(host)) await askSize(target);
        })
      );
      await askWithin([...within].filter((target) => !always.has(target)), window, refusedBy, budget, askSize);
    };
    // The weights no server stated come after all else: they take no request from the other checks.
    // The files on most pages go first, and a `src` no screen loads last: only the others settle a page.
    // One of them may be a heavy `src`, whose narrower files are then asked for as well
    for (let pass = 0; pass < 2; pass++) {
      await confirmHeavy();
      await askNarrower();
      await confirmHeavy();
      await confirm((_, info) => isWeightless(info));
    }
  } finally {
    window.close();
  }

  for (const target of results.keys()) notChecked.delete(target);
  const sizeNotAsked = new Set([...results].filter(([target, info]) => isWeightless(info) && !weighed.has(target)).map(([target]) => target));
  return { results, notChecked, sizeNotAsked };
}

export function byHost(targets: string[]): Map<string, string[]> {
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
export class Window {
  private readonly stop = new AbortController();
  private readonly timers: NodeJS.Timeout[] = [];
  /** The first images are done: the host's slots are free */
  firstsDone = false;

  constructor(budget: Pick<ImageBudget, 'budgetMs' | 'deadline'>, firsts: Promise<unknown>) {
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
export async function askWithin(
  targets: string[],
  window: Window,
  refusedBy: Set<string>,
  budget: Pick<ImageBudget, 'hostDelayMs' | 'signal'>,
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
      const running = new Set<Promise<void>>();
      const between = delayFor(budget, host) > 0 ? SPACED_BETWEEN : 1;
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
        running.add(request);
        void request.finally(() => running.delete(request));
        while (!window.firstsDone && running.size >= between) await Promise.race(running);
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
  /** Of those, the ones no server answered for: whether they load is not known */
  unanswered: number;
  /** Plain images whose size is not known, for no server answered for them */
  sizeUnanswered: number;
  /** One answer for each image that does not load: its `src`, or else the file screens load in its place */
  broken: UrlInfo[];
  /** The bytes the server states for each image's `src` */
  stated: Map<string, number>;
  /**
   * The heaviest file common screens load for each image, by that file's
   * address, with the bytes its server states: `src`, or one of its
   * `srcset` or `<picture>`.
   */
  sizes: Map<string, number>;
  /** The image each file of `broken` and `sizes` that is not a `src` belongs to */
  imageOf: Map<string, string>;
  /** Images with a `src` over the limit that no screen loads, and a file they load that was not asked */
  sizeNotChecked: number;
  /** Images with narrower files screens load that were not asked: the widest stands for them */
  narrowerNotChecked: number;
  /** Images that answered, with a file screens load in their place that was not asked: judged by `src` */
  loadedNotChecked: number;
  /** Images with no size known of a file its `srcset` or `<picture>` makes screens load */
  sizeNotStated: number;
  /** Images whose `src` has a stated size, and screens load a file in its place that is gone: no size to judge */
  loadedGone: number;
  /** Images that load, with no size known of `src` nor of a file loaded in its place */
  unsized: number;
  /** Of those two, the images whose server was not asked with GET, or did not answer it: it may state one */
  sizeNotAsked: number;
}

/**
 * An image a visitor does not see. `broken` is the verdict a link gets; a 400
 * confirmed with GET is an image server refusing the URL itself (a resizer
 * given a bad address), which it refuses to every visitor.
 */
export function isBrokenImage(info: UrlInfo): boolean {
  return info.verdict === 'broken' || info.status === 400;
}

/** A replayed run with no recording of an image, or one out of time, did not check it */
const isUnread = (info: UrlInfo | undefined): boolean => !info || info.failure === 'replay-miss' || info.failure === 'time-limit';

/** Read one page's images from the run's check */
export function pageImages(check: ImageCheck, images: ReadonlyArray<ImageRef>): PageImages {
  const shown = shownFiles(images);
  const page: PageImages = {
    total: shown.size, checked: 0, notChecked: 0, unverified: 0, unanswered: 0, sizeUnanswered: 0, broken: [],
    stated: new Map(), sizes: new Map(), imageOf: new Map(), sizeNotChecked: 0, narrowerNotChecked: 0, loadedNotChecked: 0, sizeNotStated: 0, loadedGone: 0, unsized: 0, sizeNotAsked: 0,
  };
  const broken = new Set<string>();
  for (const [target, shownAs] of shown) {
    const { files, widest } = shownAs;
    const own = check.results.get(target);
    const asked = [own, ...[...widest].map((file) => check.results.get(file))];
    const dead = [...asked, ...[...files].map((file) => check.results.get(file))].find((info) => info && !isUnread(info) && isBrokenImage(info));
    if (dead) {
      page.checked++;
      if (!broken.has(dead.url)) page.broken.push(dead);
      broken.add(dead.url);
      if (dead !== own && !shown.has(dead.url)) page.imageOf.set(dead.url, target);
    } else if (isUnread(own)) page.notChecked++;
    else if (asked.some((info) => !isUnread(info) && info!.verdict !== 'ok')) {
      page.unverified++;
      if (asked.some((info) => info && !isUnread(info) && info.status === 0)) page.unanswered++;
    }
    else page.checked++;

    const unasked = !isUnread(own) && asked.some(isUnread);
    if (unasked) page.loadedNotChecked++;
    else if (!isUnread(own) && [...files].some((file) => isUnread(check.results.get(file)))) page.narrowerNotChecked++;

    const bytes = statedSize(own);
    if (bytes !== null) page.stated.set(target, bytes);
    let heaviest: { file: string; bytes: number } | null = null;
    for (const file of files) {
      const size = statedSize(check.results.get(file));
      if (size !== null && (!heaviest || size > heaviest.bytes)) heaviest = { file, bytes: size };
    }
    if (!heaviest || heaviest.bytes <= HEAVY_BYTES) {
      const narrower = narrowerCount(target, shownAs, check.results);
      const weighed = (narrower ? [...files] : [...widest]).filter((file) => narrower || !isUnread(check.results.get(file)));
      if (isUnread(own)) continue;
      if (weighed.some((file) => isUnread(check.results.get(file)))) {
        page.sizeNotChecked++;
        continue;
      }
      if (unasked && bytes !== null && (!heaviest || bytes > heaviest.bytes)) heaviest = { file: target, bytes };
      const unsized = weighed.filter((file) => {
        const info = check.results.get(file)!;
        return !isBrokenImage(info) && statedSize(info) === null;
      });
      if (unsized.length > 0) {
        page.sizeNotStated++;
        if (unsized.some((file) => check.sizeNotAsked?.has(file))) page.sizeNotAsked++;
        continue;
      }
    }
    if (heaviest) {
      page.sizes.set(heaviest.file, heaviest.bytes);
      if (!shown.has(heaviest.file)) page.imageOf.set(heaviest.file, target);
    } else if (own?.status === 0 && !isBrokenImage(own)) page.sizeUnanswered++;
    else if (bytes !== null) page.loadedGone++;
    else if (own?.verdict === 'ok') {
      page.unsized++;
      if (check.sizeNotAsked?.has(target)) page.sizeNotAsked++;
    }
  }
  return page;
}
