/**
 * URLs waiting for their turn, kept apart by host when a crawl covers more
 * than one.
 *
 * With one lane this is a plain first-in first-out list. With a lane per host
 * the caller picks the host each time, so a host that is paused, slow by its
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

  /** @param laneOf - The lane a URL waits in; omit for one lane */
  constructor(private readonly laneOf: (url: string) => string = () => '') {}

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

  /** Take the first URL, in order of arrival, that `test` accepts */
  takeFirst(test: (url: string) => boolean): string | undefined {
    for (const lane of this.lanes.values()) {
      const at = lane.findIndex((entry) => test(entry.url));
      if (at === -1) continue;
      this.size--;
      return lane.splice(at, 1)[0]!.url;
    }
    return undefined;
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
