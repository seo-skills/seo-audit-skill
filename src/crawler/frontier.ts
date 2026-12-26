/**
 * URLs waiting for their turn, kept apart by host.
 *
 * The caller picks the host each time, so a host that is paused, slow by its
 * own Crawl-delay or already busy never stands in front of another one, and
 * no pick has to walk past thousands of URLs it cannot start.
 */

export interface Waiting {
  url: string;
  /** Place in the order of arrival over every lane; what is put back goes to the front */
  order: number;
}

export class Frontier {
  private readonly lanes = new Map<string, Waiting[]>();
  private size = 0;
  private last = 0;
  private first = 0;

  /** @param laneOf - The lane a URL waits in */
  constructor(private readonly laneOf: (url: string) => string) {}

  get length(): number {
    return this.size;
  }

  private lane(url: string): Waiting[] {
    const name = this.laneOf(url);
    let lane = this.lanes.get(name);
    if (!lane) this.lanes.set(name, (lane = []));
    return lane;
  }

  push(url: string): void {
    this.lane(url).push({ url, order: ++this.last });
    this.size++;
  }

  /** Put a URL back at the front */
  unshift(url: string): void {
    this.lane(url).unshift({ url, order: --this.first });
    this.size++;
  }

  /** Put a URL in its lane ahead of the first one `isAfter` names */
  insertBefore(url: string, isAfter: (waiting: string) => boolean): void {
    const lane = this.lane(url);
    const at = lane.findIndex((entry) => isAfter(entry.url));
    if (at === -1) return this.push(url);
    lane.splice(at, 0, { url, order: lane[at]!.order });
    this.size++;
  }

  /** The lanes with something waiting, each with the URL at its front */
  fronts(): Array<{ lane: string; next: Waiting }> {
    const fronts: Array<{ lane: string; next: Waiting }> = [];
    for (const [lane, waiting] of this.lanes) if (waiting.length > 0) fronts.push({ lane, next: waiting[0]! });
    return fronts;
  }

  /** Take the URL at the front of a lane */
  take(lane: string): string | undefined {
    const next = this.lanes.get(lane)?.shift();
    if (next) this.size--;
    return next?.url;
  }

  /** Take the first URL, in order of arrival, of the lanes `open` accepts */
  takeFirst(open: (lane: string) => boolean): string | undefined {
    let first: { lane: string; next: Waiting } | undefined;
    for (const front of this.fronts()) {
      if ((!first || front.next.order < first.next.order) && open(front.lane)) first = front;
    }
    return first && this.take(first.lane);
  }

  /** Empty one lane, returning what waited in it */
  drop(lane: string): string[] {
    const waiting = this.lanes.get(lane) ?? [];
    this.lanes.delete(lane);
    this.size -= waiting.length;
    return waiting.map((entry) => entry.url);
  }

  /** Everything waiting, in order of arrival within each lane */
  *[Symbol.iterator](): Generator<string> {
    for (const lane of this.lanes.values()) for (const entry of lane) yield entry.url;
  }
}
