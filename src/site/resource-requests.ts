/**
 * What a browser's rows say about each file a page asked for.
 *
 * The browser reports a row for every answer, each redirect on the way
 * included: a file that redirects twice has three rows, and one in a loop has
 * some twenty, of which only the later ones are marked as a loop. The list of
 * files and the redirect rules both read the rows through here, so one cannot
 * call a file fine that the other finds in a loop.
 */
import { REDIRECTS } from '../net/url-service.js';
import type { AssetInfo } from '../types.js';

/** One file the page asked for, whatever addresses it went through */
export interface ResourceRequest {
  /** The address the page asked for */
  url: string;
  /** The last answer the browser got for it */
  asset: AssetInfo;
  /** Its redirects lead back to an address they came from, so it never loads */
  loop: boolean;
  /** Redirects followed; null in a loop, and when the answer they lead to was not seen */
  redirects: number | null;
  /** What the address itself answered when it redirects */
  redirectStatus: number | null;
}

interface Group {
  url: string;
  rows: AssetInfo[];
  addresses: Set<string>;
  loop: boolean;
}

const addressesOf = (row: AssetInfo): string[] => [...row.redirectChain.map(({ url }) => url), row.url];
const startOf = (row: AssetInfo): string => row.redirectChain[0]?.url ?? row.url;

function requestOf({ url, rows, loop }: Group): ResourceRequest {
  // The answer at the end; without one, how far the browser got
  const ends = rows.filter(({ statusCode }) => !REDIRECTS.has(statusCode));
  const asset = ends[ends.length - 1] ?? rows.reduce((far, row) => (row.redirectChain.length > far.redirectChain.length ? row : far));
  const ended = !loop && !REDIRECTS.has(asset.statusCode);
  const first = asset.redirectChain[0]?.statusCode ?? asset.statusCode;
  return { url, asset, loop, redirects: ended ? asset.redirectChain.length : null, redirectStatus: REDIRECTS.has(first) ? first : null };
}

/** The files behind a page's rows, each once, in the order the page asked for them */
export function resourceRequests(rows: readonly AssetInfo[]): ResourceRequest[] {
  const groups = new Map<string, Group>();
  const open = (row: AssetInfo): Group => {
    const url = startOf(row);
    let group = groups.get(url);
    if (!group) groups.set(url, (group = { url, rows: [], addresses: new Set(), loop: false }));
    group.rows.push(row);
    for (const address of addressesOf(row)) group.addresses.add(address);
    return group;
  };
  for (const row of rows) if (!row.redirectLoop) open(row);
  // A looping row starts where the browser came round again, not where the
  // page's request did: it belongs to every request that went through it
  for (const row of rows) {
    if (!row.redirectLoop) continue;
    const addresses = addressesOf(row);
    const through = [...groups.values()].filter((group) => addresses.some((address) => group.addresses.has(address)));
    for (const group of through.length > 0 ? through : [open(row)]) {
      group.loop = true;
      for (const address of addresses) group.addresses.add(address);
    }
  }
  return [...groups.values()].map(requestOf);
}
