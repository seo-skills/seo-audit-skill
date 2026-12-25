/**
 * Image checking for a whole run.
 *
 * Every unique image URL of the run is asked once, however many pages show
 * it: HEAD, confirmed with GET when HEAD fails. The answers are shared by
 * `images-broken` (does it load), `images-size` and `images-responsive` (how
 * large is the file the server states).
 *
 * The first {@link ALWAYS_CHECKED} images of each page are asked whatever the
 * budget. The rest are asked after them, most shown first, spaced per host
 * like page requests, within a budget. An image the budget did not reach is
 * listed as not checked and never makes a page pass.
 */
import type { ImageInfo } from '../types.js';
import { RequestAbandonedError, type UrlInfo, type UrlService } from '../net/url-service.js';
import { waitUnlessAborted } from '../errors.js';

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
  /** Longest time for those, in ms */
  budgetMs: number;
  /** When the run's own time limit ends (epoch ms); those requests stop there */
  deadline?: number;
  /** Gap between two of those requests to one host, in ms */
  hostDelayMs?: number;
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

/** Ask every image of `pages` once, within `budget`; see the module comment */
export async function checkImages(
  service: UrlService,
  pages: ReadonlyArray<{ images: ReadonlyArray<Pick<ImageInfo, 'src'>> }>,
  budget: ImageBudget
): Promise<ImageCheck> {
  const first = new Set<string>();
  /** Every other image a page may ask for, to the number of pages showing it */
  const rest = new Map<string, number>();
  const notChecked = new Set<string>();
  const always = Math.min(ALWAYS_CHECKED, budget.maxPerPage);
  for (const page of pages) {
    pageImageTargets(page.images).forEach((target, index) => {
      if (index < always) first.add(target);
      else if (index < budget.maxPerPage) rest.set(target, (rest.get(target) ?? 0) + 1);
      else notChecked.add(target);
    });
  }

  const results = new Map<string, UrlInfo>();
  await Promise.all([...first].map(async (target) => results.set(target, await service.status(target))));

  // Map order is page order, and the sort is stable
  const more = [...rest].filter(([target]) => !results.has(target)).sort(([, a], [, b]) => b - a).map(([target]) => target);
  const queue = more.slice(0, budget.maxUrls);
  for (const target of more) notChecked.add(target);
  await askWithin(service, queue, results, budget, async (target, stop, turn) => {
    const info = await service.get(target, { beforeFallback: turn }, stop);
    results.set(target, info);
    notChecked.delete(target);
    return info;
  });

  // The link cache remembers that an image loads, not how large it is. The
  // size is asked for once more, or a second crawl within the cache's
  // lifetime would no longer see the heavy images the first one reported.
  const unsized = [...results].filter(([, info]) => info.cached && info.verdict === 'ok' && info.contentLength === null).map(([target]) => target);
  await askWithin(service, unsized, results, budget, async (target, stop) => {
    const info = await service.get(target, { method: 'HEAD' }, stop);
    if (info.status === 200) results.set(target, info);
    return info;
  });

  for (const target of results.keys()) notChecked.delete(target);
  return { results, notChecked };
}

/** Run `ask` over `targets`, host by host, one request started per host each `hostDelayMs`, until the budget's time ends */
async function askWithin(
  service: UrlService,
  targets: string[],
  results: ReadonlyMap<string, UrlInfo>,
  budget: ImageBudget,
  ask: (target: string, stop: AbortSignal, turn: () => Promise<void>) => Promise<UrlInfo>
): Promise<void> {
  const longest = Math.min(budget.budgetMs, (budget.deadline ?? Infinity) - Date.now());
  if (targets.length === 0 || longest <= 0) return;
  const refusedBy = new Set([...results.values()].filter((info) => info.rateLimited).map((info) => new URL(info.url).host));
  const byHost = new Map<string, string[]>();
  for (const target of targets) {
    const { host } = new URL(target);
    const own = byHost.get(host);
    if (own) own.push(target);
    else byHost.set(host, [target]);
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), longest);
  // Kept and thrown at the end: a request may fail while others are still to start
  let failure: { error: unknown } | undefined;
  try {
    await Promise.all(
      [...byHost].map(async ([host, own]) => {
        let slot = Date.now();
        const turn = async () => {
          const wait = slot - Date.now();
          slot = Math.max(slot, Date.now()) + (budget.hostDelayMs ?? 0);
          if (wait > 0) await waitUnlessAborted(wait, budget.signal, stop.signal);
        };
        const asked: Array<Promise<void>> = [];
        for (const target of own) {
          // A host still rate-limiting after its retries is left alone
          if (stop.signal.aborted || refusedBy.has(host)) break;
          await turn();
          if (stop.signal.aborted) break;
          asked.push(
            ask(target, stop.signal, turn).then(
              (info) => {
                if (info.rateLimited) refusedBy.add(host);
              },
              (error) => {
                if (error instanceof RequestAbandonedError) return;
                failure ??= { error };
                stop.abort();
              }
            )
          );
        }
        await Promise.all(asked);
      })
    );
  } finally {
    clearTimeout(timer);
  }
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
  /** The bytes each image's server states */
  sizes: Map<string, number>;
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
export function pageImages(check: ImageCheck, images: ReadonlyArray<Pick<ImageInfo, 'src'>>): PageImages {
  const targets = pageImageTargets(images);
  const page: PageImages = { total: targets.length, checked: 0, notChecked: 0, unverified: 0, broken: [], sizes: new Map() };
  for (const target of targets) {
    const info = check.results.get(target);
    // A replayed run with no recording of an image did not check it
    if (!info || info.failure === 'replay-miss') page.notChecked++;
    else if (isBrokenImage(info)) {
      page.checked++;
      page.broken.push(info);
    } else if (info.verdict !== 'ok') page.unverified++;
    else {
      page.checked++;
      if (info.status === 200 && info.contentLength !== null) page.sizes.set(target, info.contentLength);
    }
  }
  return page;
}
