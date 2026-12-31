/**
 * Why a file has no answer, in the words that are stored with it. `not asked`
 * is said only of a file no request was made for. Imports nothing, so the
 * readers of a stored audit can use it too.
 */

/** A file larger than this is counted up to here: the most the engine reads of a page, too */
export const MAX_COUNTED_BYTES = 10 * 1024 * 1024;

export const NOT_ASKED = 'not asked in this run';
export const OUT_OF_BUDGET = 'not asked: past the limit of the file checks (max_per_page, max_urls or max_seconds of images-broken)';
/** The scripts, stylesheets and other files have one time limit together, whatever host they are on */
export const OUT_OF_TIME = 'not asked: the file checks were out of time';
export const HOST_STOPPED = 'not asked: the host stopped answering';
/** Its server is there and answers that this is too much */
export const HOST_REFUSED = 'not asked: the host kept refusing requests (rate limit)';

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

/** A request that went out and had to be dropped */
export function cutShortReason(status: number): string {
  if (status === 0) return 'asked, no answer before the file checks stopped waiting';
  if (LATER.has(status)) return `asked, told to come back later (HTTP ${status}), and not asked again`;
  return `asked, answered HTTP ${status}, and its body was not finished when the file checks stopped waiting`;
}

/** Files a run found and made no request for, by what held it back */
export interface FilesNotAsked {
  /** Past `max_urls`, `max_per_page` or, for images, `max_seconds` */
  pastLimit: number;
  /** Past the time limit of the file checks */
  outOfTime: number;
  /** On a host that was left alone, because it stopped answering or kept refusing (429) */
  hostStopped: number;
}

/** The least time the file checks of a crawl may take; half of the time its pages took when that is more */
export const FILE_CHECKS_MS = 30_000;
export const FILE_CHECKS_SHARE = 0.5;
/** The same for a host that has not answered one file by then */
export const UNANSWERED_SHARE = 0.1;
/** Files in a row without an answer after which a host is left alone */
export const FAILURES_IN_A_ROW = 3;
/** Pauses after a 429, with no answer between them, after which it is left alone too */
export const PAUSES_IN_A_ROW = 2;

/** The files a render could not list, in a sentence; null for none */
export const uncountedNote = (files: number): string | null =>
  files === 0 ? null : `This list is not complete: pages loaded ${files.toLocaleString('en-US')} more images, scripts and stylesheets, past the 500 resources a render records of each page. Some of them may be listed for another page.`;

const were = (files: number): string => `${files.toLocaleString('en-US')} ${files === 1 ? 'file was' : 'files were'} not asked for`;

/** A sentence for each reason files were left out, with what changes it */
export function notAskedNotes({ pastLimit, outOfTime, hostStopped }: FilesNotAsked): string[] {
  return [
    ...(pastLimit > 0 ? [`${were(pastLimit)}, being past the limits of the checks: raise max_urls or max_per_page, or max_seconds for images, under [rule_options."images-broken"].`] : []),
    ...(outOfTime > 0 ? [`${were(outOfTime)}, because the file checks were out of time: they get ${FILE_CHECKS_MS / 1000} seconds, or half of the time the pages took when that is more, and end with --max-duration.`] : []),
    ...(hostStopped > 0 ? [`${were(hostStopped)}, because their host stopped answering or kept refusing requests: it is left alone after ${FAILURES_IN_A_ROW} files in a row without an answer, or when it still answers HTTP 429 after ${PAUSES_IN_A_ROW} pauses.`] : []),
  ];
}
