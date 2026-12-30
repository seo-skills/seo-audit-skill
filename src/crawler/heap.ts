/**
 * How full the heap is, for a crawl's memory guard.
 *
 * What runs out is V8's old generation: a process dies with "JavaScript heap
 * out of memory" when what survives a full collection no longer fits in it.
 * `heap_size_limit` also counts the young generation's reservation (three
 * semi-spaces, 192 MiB on a large machine), and the young generation holds
 * mostly garbage that the next scavenge frees. So the guard compares what the
 * old generation holds against the old generation's own limit; comparing the
 * whole heap against `heap_size_limit` never tripped below about 1.1 GiB of
 * old space, because 85% of that sum is above the old space's limit.
 */
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';

const MiB = 1024 * 1024;
/** The largest young generation V8 reserves unless told otherwise: three 64 MiB semi-spaces */
const DEFAULT_YOUNG_MAX = 192 * MiB;

/** The flags this process started with: NODE_OPTIONS first, the command line after, as Node applies them */
function startFlags(): string {
  return `${process.env['NODE_OPTIONS'] ?? ''} ${process.execArgv.join(' ')}`;
}

/** The last value given to a V8 size flag, in MiB (`--max-old-space-size=512` or `--max_old_space_size 512`) */
function sizeFlag(flags: string, name: string): number | undefined {
  const pattern = new RegExp(`--${name.replace(/-/g, '[-_]')}(?:=|\\s+)(\\d+)`, 'g');
  let value: number | undefined;
  for (const match of flags.matchAll(pattern)) value = Number(match[1]);
  return value !== undefined && value > 0 ? value : undefined;
}

/**
 * The old generation's limit, in bytes. V8 does not report it, so it is
 * worked out from what does show:
 *
 * - `--max-old-space-size` (on the command line or in NODE_OPTIONS) is that
 *   limit, unless the heap is smaller (a runtime that ignored the flag);
 * - `--max-semi-space-size` sets the young generation to three semi-spaces;
 * - otherwise V8 sized both from the machine's memory, a semi-space at 1/64
 *   of the old generation and at most 64 MiB, so the young generation is
 *   3/67 of the limit, at most 192 MiB.
 *
 * An estimate off by a few percent moves the line by as much; the guard
 * leaves 15% for that and for scoring's own working set.
 */
export function oldGenerationLimit(heapSizeLimit: number, flags: string = startFlags()): number {
  const old = sizeFlag(flags, 'max-old-space-size');
  if (old !== undefined) return Math.min(old * MiB, heapSizeLimit);
  const semi = sizeFlag(flags, 'max-semi-space-size');
  const young = semi !== undefined ? 3 * semi * MiB : Math.min(DEFAULT_YOUNG_MAX, (heapSizeLimit * 3) / 67);
  return Math.max(0, heapSizeLimit - young);
}

/** Bytes the old generation holds now: every heap space but the young generation's, garbage not yet collected included */
export function oldGenerationUsed(): number {
  let used = 0;
  for (const space of v8.getHeapSpaceStatistics()) {
    if (!space.space_name.startsWith('new_')) used += space.space_used_size;
  }
  return used;
}

/**
 * A full collection, now. The ones V8 runs by itself mark while the program
 * runs and keep whatever was alive when it was marked; this one marks with
 * the program stopped, so it keeps only what is alive. False when this
 * runtime gives no way to ask for one.
 */
function collectNow(): boolean {
  try {
    v8.setFlagsFromString('--expose-gc');
    const gc: unknown = runInNewContext('typeof gc === "function" ? gc : undefined');
    if (typeof gc !== 'function') return false;
    gc();
    return true;
  } catch {
    return false;
  }
}

/**
 * The old generation as a crawl's memory guard reads it: what the last full
 * collection kept, not what it holds now. The current use counts garbage
 * not yet collected, and a crawl makes a lot of it: each parked page leaves
 * its parsed document behind, so a crawl of 1,000 heavy pages read up to
 * 1,704 MiB with 86 MiB live. V8 reports the heap after each collection to
 * a `GCProfiler`, and the watch keeps the last full one's reading.
 *
 * That reading costs nothing but is an upper bound: V8 marks while the crawl
 * runs, so the collection also kept the documents dropped since it began.
 * With 400 KB pages and a 128 MiB old generation it read 109 MiB with 15 MiB
 * live. So a reading that would stop a crawl is checked with {@link live}.
 */
export class OldGenerationWatch {
  private readonly profiler = new v8.GCProfiler();
  private afterFullCollection: number | undefined;

  constructor() {
    this.profiler.start();
  }

  /**
   * Bytes the last full collection since the watch began left in the old
   * generation; the current use until there has been one, or when that is
   * lower
   */
  read(): number {
    const now = oldGenerationUsed();
    // Each round of the profiler returns the collections since the last
    const round = this.profiler.stop();
    this.profiler.start();
    for (const collection of round?.statistics ?? []) {
      if (collection.gcType !== 'MarkSweepCompact') continue;
      let kept = 0;
      for (const space of collection.afterGC.heapSpaceStatistics) {
        if (!space.spaceName.startsWith('new_')) kept += space.spaceUsedSize;
      }
      this.afterFullCollection = kept;
    }
    return this.afterFullCollection === undefined ? now : Math.min(now, this.afterFullCollection);
  }

  /**
   * Bytes alive in the old generation, by a collection made for the
   * question; {@link read} continues from it. It stops the program for as
   * long as the collection takes, so ask only when `read` is over the line.
   */
  live(): number {
    if (!collectNow()) return this.read();
    // Take the collections up to this one out of the profiler, so that the
    // next `read` does not go back to an earlier one
    this.read();
    this.afterFullCollection = oldGenerationUsed();
    return this.afterFullCollection;
  }

  /** Stop recording collections */
  close(): void {
    this.profiler.stop();
  }
}

/** The old generation's limit for this process; see {@link oldGenerationLimit} */
export function processOldGenerationLimit(): number {
  return oldGenerationLimit(v8.getHeapStatistics().heap_size_limit);
}
