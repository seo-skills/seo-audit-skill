/**
 * How far a run's link and image checks are, and what they wait for. They can
 * take many times as long as the pages, most of it spent waiting on one host.
 */
import type { UrlService } from '../net/url-service.js';
import type { HostWait, PacedTime } from '../types.js';

/** The checks a run makes: the first three side by side, `files` after them */
export type CheckKind = 'own-links' | 'external-links' | 'images' | 'files';

export interface LinkCheckProgress {
  /** Each part that has something to check, in this order: own links, external links, images, then scripts and stylesheets */
  parts: Array<{ kind: CheckKind; checked: number; total: number }>;
  /** The hosts waited for now, the one most requests wait for first */
  waits: HostWait[];
  /** Hosts the run stopped asking so far: they kept refusing, or never answered */
  givenUp: Array<{ host: string; reason: 'refused' | 'silent'; status?: number }>;
  /** About how long the site's own links and images still take, when it asks for a gap between requests: it changes as the gap does. Absent when nothing is spaced */
  timeLeft?: PacedTime;
  /** True on the last call */
  done: boolean;
}

/** How often a run says how far its checks are: often enough for a countdown in seconds */
const EVERY_MS = 1_000;

export class CheckProgress {
  private readonly parts = new Map<CheckKind, { total: number; checked: () => number; left?: () => Iterable<string> }>();
  private reports = 0;

  constructor(
    private readonly urls: Pick<UrlService, 'waits' | 'givenUpHosts' | 'pacedTime'> | undefined,
    private readonly tell: ((progress: LinkCheckProgress) => void) | undefined,
    private readonly everyMs = EVERY_MS
  ) {}

  /** A part starts: `checked` is read each time progress is told, and so are the URLs `left` to ask */
  begin(kind: CheckKind, total: number, checked: () => number, left?: () => Iterable<string>): void {
    if (total > 0) this.parts.set(kind, { total, checked, ...(left && { left }) });
  }

  /** Run the checks, saying how far they are while they go and once when they end */
  async during<T>(checks: () => Promise<T>): Promise<T> {
    if (!this.tell || !this.urls) return checks();
    const timer = setInterval(() => this.report(false), this.everyMs);
    try {
      return await checks();
    } finally {
      clearInterval(timer);
      this.report(true);
    }
  }

  /** Nothing in the first report: the images join a moment after the links, and would double the time */
  private timeLeft(): PacedTime | undefined {
    if (++this.reports === 1) return undefined;
    return this.urls!.pacedTime([...this.parts.values()].flatMap(({ left }) => [...(left?.() ?? [])]));
  }

  private report(done: boolean): void {
    if (this.parts.size === 0) return;
    const timeLeft = done ? undefined : this.timeLeft();
    const order: CheckKind[] = ['own-links', 'external-links', 'images', 'files'];
    this.tell!({
      parts: order.flatMap((kind) => {
        const part = this.parts.get(kind);
        return part ? [{ kind, checked: Math.min(part.checked(), part.total), total: part.total }] : [];
      }),
      waits: done ? [] : this.urls!.waits(),
      givenUp: this.urls!.givenUpHosts().map(({ notAsked: _, ...host }) => host),
      ...(timeLeft && { timeLeft }),
      done,
    });
  }
}
