/**
 * Why a file has no answer, in the words that are stored with it. `not asked`
 * is said only of a file no request was made for. Imports nothing, so the
 * readers of a stored audit can use it too.
 */

/** A file larger than this is counted up to here: the most the engine reads of a page, too */
export const MAX_COUNTED_BYTES = 10 * 1024 * 1024;

export const NOT_ASKED = 'not asked in this run';
export const OUT_OF_BUDGET = 'not asked: past the limit of the file checks (max_per_page, max_urls or max_seconds of images-broken)';
export const HOST_REFUSED = 'not asked: its host kept refusing requests';

/** Statuses that ask a client to come back later */
const LATER: ReadonlySet<number> = new Set([429, 503]);

/**
 * What the requests under way had heard when their time was up: 0 for a
 * request that went out and got no answer yet, else the last status. An
 * address that is not in it was never asked.
 */
export type Heard = Map<string, number>;

/** Notes what one address answers. A second try keeps the status the first was refused with until it has its own. */
export const listen =
  (heard: Heard, url: string) =>
  (status: number): void => {
    if (status !== 0 || !LATER.has(heard.get(url) ?? 0)) heard.set(url, status);
  };

/** A request that went out and had to be dropped at the time limit */
export function cutShortReason(status: number): string {
  if (status === 0) return 'asked, no answer before the time limit of the file checks';
  if (LATER.has(status)) return `asked, told to come back later (HTTP ${status}) and out of time to do so`;
  return `asked, answered HTTP ${status}, and its body was not finished at the time limit`;
}

/** How many files a run left out for its limits, in a sentence, and what raises them; null for none */
export function pastLimitNote(files: number): string | null {
  if (files === 0) return null;
  const one = files === 1;
  return `${files.toLocaleString('en-US')} ${one ? 'file was' : 'files were'} not asked for, being past the limit of the file checks: raise max_seconds, max_urls or max_per_page under [rule_options."images-broken"] to ask for ${one ? 'it' : 'them'}.`;
}
