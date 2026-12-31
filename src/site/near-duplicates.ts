/**
 * Near-duplicate pages across a crawl, in roughly linear time.
 *
 * Each page's main content becomes a set of hashed word trigrams. Comparing
 * every pair is quadratic: 50 million set intersections at 10,000 pages. So:
 *
 * 1. Pages with identical trigram sets are merged into one representative.
 * 2. Each set gets a MinHash signature (128 values). Locality-sensitive
 *    hashing (32 bands of 4) buckets signatures so that similar pages share a
 *    bucket; only pages sharing one become a candidate pair.
 * 3. A candidate whose signatures agree on fewer than 40% of positions is
 *    dropped: its similarity is far below either threshold.
 * 4. Every remaining candidate is confirmed with the exact Jaccard similarity
 *    of the two sorted trigram arrays. No verdict rests on an estimate. Where
 *    a page holds code samples, the text without them has to be as similar.
 *
 * Pairs are counted and confirmed as they come, never collected: on a
 * template-heavy site nearly every pair of pages is similar, and 1,200 such
 * pages made 600,000 records. A page keeps its {@link NEAREST_KEPT} closest
 * pages and the number of all of them.
 *
 * Such a site can still put most pages in one bucket. Past
 * {@link MAX_CANDIDATE_PAIRS} candidates the analysis stops and reports that
 * it could not compare, rather than run without bound.
 */

/** A page with fewer trigrams than this is too short to compare */
export const MIN_SHINGLES = 5;
/** Words read from the start of the main content */
export const MAX_WORDS = 500;
/** Signature length, as bands × rows */
const BANDS = 32;
const ROWS = 4;
const SIGNATURE_SIZE = BANDS * ROWS;
/** Candidates below this estimated similarity are not worth confirming */
const ESTIMATE_FLOOR = 0.4;
/** Past this, the analysis reports it could not compare */
export const MAX_CANDIDATE_PAIRS = 5_000_000;
/** Similar pages kept for each page; the rest are only counted */
export const NEAREST_KEPT = 20;

/** FNV-1a, 32 bits: stable across runs and machines */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A 32-bit integer mix (from MurmurHash3's finaliser), seeded per function */
function mix(value: number, seed: number): number {
  let h = (value ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Fixed seeds, so signatures are reproducible */
const SEEDS = Array.from({ length: SIGNATURE_SIZE }, (_, i) => fnv1a(`seomator-minhash-${i}`));

/**
 * The sorted, de-duplicated trigram hashes of a text's first 500 words.
 *
 * Words are runs of Unicode letters and digits, so a page in Turkish, Greek
 * or Japanese is not read as empty, which is what an ASCII-only tokenizer did.
 */
export function shingleText(text: string): Uint32Array {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_WORDS);
  const hashes = new Set<number>();
  for (let i = 0; i + 2 < words.length; i++) {
    hashes.add(fnv1a(`${words[i]} ${words[i + 1]} ${words[i + 2]}`));
  }
  return Uint32Array.from(hashes).sort();
}

/** MinHash signature of a shingle set */
export function minhashSignature(shingles: Uint32Array): Uint32Array {
  const signature = new Uint32Array(SIGNATURE_SIZE).fill(0xffffffff);
  for (const shingle of shingles) {
    for (let i = 0; i < SIGNATURE_SIZE; i++) {
      const value = mix(shingle, SEEDS[i]);
      if (value < signature[i]) signature[i] = value;
    }
  }
  return signature;
}

/** Exact Jaccard similarity of two sorted arrays, by merging */
export function jaccardSorted(a: Uint32Array, b: Uint32Array): number {
  if (a.length === 0 && b.length === 0) return 1;
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      shared++;
      i++;
      j++;
    } else if (a[i] < b[j]) {
      i++;
    } else {
      j++;
    }
  }
  const union = a.length + b.length - shared;
  return union === 0 ? 0 : shared / union;
}

function estimate(a: Uint32Array, b: Uint32Array): number {
  let same = 0;
  for (let i = 0; i < SIGNATURE_SIZE; i++) if (a[i] === b[i]) same++;
  return same / SIGNATURE_SIZE;
}

function sameArray(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** One page entering the comparison */
export interface ShingledPage {
  url: string;
  shingles: Uint32Array;
  /** The same without the code samples, on a page that has some and says enough beside them */
  prose?: Uint32Array;
  /** URLs meant to read the same as this one: similar, and no duplicates. Each names this page in return */
  versions?: ReadonlySet<string>;
}

export interface SimilarPage {
  url: string;
  similarity: number;
}

/** The pages similar to one page */
export interface SimilarPages {
  /** The closest, most similar first, then by URL; at most {@link NEAREST_KEPT} */
  nearest: SimilarPage[];
  /** All of them */
  count: number;
  /** The {@link ShingledPage.versions} that are as similar; in neither of the two above */
  versions?: string[];
}

export type NearDuplicateAnalysis =
  | { kind: 'compared'; similar: Map<string, SimilarPages>; candidatePairs: number }
  | { kind: 'too-many-candidates'; candidatePairs: number };

/** Pages with the same shingles, and the pages outside the group similar to all of them */
interface Representative {
  page: ShingledPage;
  /** In URL order */
  members: string[];
  outside: SimilarPages;
  /** How many of the closest to keep: enough to have {@link NEAREST_KEPT} left without a member's versions */
  keep: number;
}

const closerFirst = (p: SimilarPage, q: SimilarPage) =>
  q.similarity - p.similarity || (p.url < q.url ? -1 : p.url > q.url ? 1 : 0);

/** Count a group of pages as similar, and keep those that are among the closest */
function addGroup({ outside: to, keep }: Representative, members: string[], similarity: number): void {
  to.count += members.length;
  const last = to.nearest[keep - 1];
  if (last && closerFirst(last, { url: members[0], similarity }) < 0) return;
  for (const url of members.slice(0, keep)) to.nearest.push({ url, similarity });
  to.nearest.sort(closerFirst);
  to.nearest.length = Math.min(to.nearest.length, keep);
}

/**
 * For each page, the pages more similar to it than `above`.
 *
 * The result does not depend on the order pages are given in: pages are
 * sorted by URL first, and every confirmed pair counts for both pages.
 */
export function findNearDuplicates(
  input: ShingledPage[],
  above: number,
  maxCandidatePairs = MAX_CANDIDATE_PAIRS
): NearDuplicateAnalysis {
  const pages = [...input].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));

  // 1. Identical shingle sets: one representative each
  const representatives: Representative[] = [];
  const byExact = new Map<string, Representative[]>();
  for (const page of pages) {
    if (page.shingles.length === 0) continue;
    const key = `${page.shingles.length}:${page.shingles[0]}:${page.shingles[page.shingles.length - 1]}`;
    const bucket = byExact.get(key) ?? [];
    const keep = NEAREST_KEPT + (page.versions?.size ?? 0);
    const existing = bucket.find((r) => sameArray(r.page.shingles, page.shingles));
    if (existing) {
      existing.members.push(page.url);
      existing.keep = Math.max(existing.keep, keep);
    } else {
      const representative = { page, members: [page.url], outside: { nearest: [], count: 0 }, keep };
      bucket.push(representative);
      byExact.set(key, bucket);
      representatives.push(representative);
    }
  }

  // 2. Signatures and LSH buckets over the representatives, band by band
  const signatures = representatives.map((r) => minhashSignature(r.page.shingles));
  const bands: number[][][] = [];
  for (let band = 0; band < BANDS; band++) {
    const buckets = new Map<string, number[]>();
    for (let index = 0; index < representatives.length; index++) {
      const key = signatures[index].subarray(band * ROWS, (band + 1) * ROWS).join(':');
      const bucket = buckets.get(key);
      if (bucket) bucket.push(index);
      else buckets.set(key, [index]);
    }
    bands.push([...buckets.values()].filter((bucket) => bucket.length > 1));
  }

  // 3. Candidate pairs: a pair is taken in the first band it shares, so each
  // comes once without a record of the ones seen
  const sharedBefore = (a: Uint32Array, b: Uint32Array, band: number): boolean => {
    for (let offset = 0; offset < band * ROWS; offset += ROWS) {
      let row = 0;
      while (row < ROWS && a[offset + row] === b[offset + row]) row++;
      if (row === ROWS) return true;
    }
    return false;
  };
  /** Visit every pair once; false when `visit` stopped it */
  const eachPair = (visit: (a: number, b: number) => boolean): boolean => {
    for (let band = 0; band < BANDS; band++) {
      for (const bucket of bands[band]) {
        for (let x = 0; x < bucket.length; x++) {
          for (let y = x + 1; y < bucket.length; y++) {
            if (sharedBefore(signatures[bucket[x]], signatures[bucket[y]], band)) continue;
            if (!visit(bucket[x], bucket[y])) return false;
          }
        }
      }
    }
    return true;
  };
  let candidatePairs = 0;
  if (!eachPair(() => ++candidatePairs <= maxCandidatePairs)) return { kind: 'too-many-candidates', candidatePairs };

  // Each page and its versions, under the pair of representatives they are in
  const groupOf = new Map(representatives.flatMap(({ members }, index) => members.map((url) => [url, index] as const)));
  const versionsIn = new Map<string, Array<[url: string, version: string]>>();
  for (const { url, versions } of pages) {
    for (const version of versions ?? []) {
      if (!groupOf.has(url) || !groupOf.has(version)) continue;
      const pair = `${groupOf.get(url)}:${groupOf.get(version)}`;
      const known = versionsIn.get(pair);
      if (known) known.push([url, version]);
      else versionsIn.set(pair, [[url, version]]);
    }
  }
  const alike = new Map<string, Set<string>>();
  const noteVersions = (a: number, b: number): void => {
    for (const [url, version] of versionsIn.get(`${a}:${b}`) ?? []) alike.set(url, (alike.get(url) ?? new Set()).add(version));
  };

  // 4. Confirm each candidate exactly
  eachPair((a, b) => {
    if (estimate(signatures[a], signatures[b]) < ESTIMATE_FLOOR) return true;
    const left = representatives[a];
    const right = representatives[b];
    let similarity = jaccardSorted(left.page.shingles, right.page.shingles);
    // Two endpoints of a reference share the samples of its template: what is
    // written beside them has to be alike too
    if (similarity > above && (left.page.prose || right.page.prose)) {
      similarity = Math.min(similarity, jaccardSorted(left.page.prose ?? left.page.shingles, right.page.prose ?? right.page.shingles));
    }
    if (similarity > above) {
      addGroup(left, right.members, similarity);
      addGroup(right, left.members, similarity);
      noteVersions(a, b);
      noteVersions(b, a);
    }
    return true;
  });

  // A page's own group comes first, at 1.0: no other page is that similar
  const similar = new Map<string, SimilarPages>();
  for (const [index, { members, outside, keep }] of representatives.entries()) {
    if (above < 1) noteVersions(index, index);
    const twins = above < 1 ? members.slice(0, keep + 1) : [];
    for (const url of members) {
      const count = outside.count + (above < 1 ? members.length - 1 : 0);
      if (count === 0) continue;
      const versions = alike.get(url);
      const nearest = [...twins.filter((twin) => twin !== url).map((twin) => ({ url: twin, similarity: 1 })), ...outside.nearest];
      similar.set(url, {
        nearest: (versions ? nearest.filter((page) => !versions.has(page.url)) : nearest).slice(0, NEAREST_KEPT),
        count: count - (versions?.size ?? 0),
        ...(versions && { versions: [...versions].sort() }),
      });
    }
  }
  return { kind: 'compared', similar, candidatePairs };
}
