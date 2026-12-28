/**
 * How far a run's link and image checks are, and what they wait for. They can
 * take many times as long as the pages, most of it spent waiting on one host.
 */
import type { UrlService } from '../net/url-service.js';
import type { HostWait } from '../types.js';

/** The checks a run makes side by side */
export type CheckKind = 'own-links' | 'external-links' | 'images';

export interface LinkCheckProgress {
  /** Each part that has something to check, in this order: own links, external links, images */
  parts: Array<{ kind: CheckKind; checked: number; total: number }>;
  /** The hosts waited for now, the one most requests wait for first */
  waits: HostWait[];
  /** Hosts the run stopped asking so far: they kept refusing, or never answered */
  givenUp: Array<{ host: string; reason: 'refused' | 'silent'; status?: number }>;
  /** True on the last call */
  done: boolean;
}

/** How often a run says how far its checks are: often enough for a countdown in seconds */
const EVERY_MS = 1_000;

export class CheckProgress {
  private readonly parts = new Map<CheckKind, { total: number; checked: () => number }>();

  constructor(
    private readonly urls: Pick<UrlService, 'waits' | 'givenUpHosts'> | undefined,
    private readonly tell: ((progress: LinkCheckProgress) => void) | undefined,
    private readonly everyMs = EVERY_MS
  ) {}

  /** A part starts: `checked` is read each time progress is told */
  begin(kind: CheckKind, total: number, checked: () => number): void {
    if (total > 0) this.parts.set(kind, { total, checked });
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

  private report(done: boolean): void {
    if (this.parts.size === 0) return;
    const order: CheckKind[] = ['own-links', 'external-links', 'images'];
    this.tell!({
      parts: order.flatMap((kind) => {
        const part = this.parts.get(kind);
        return part ? [{ kind, checked: Math.min(part.checked(), part.total), total: part.total }] : [];
      }),
      waits: done ? [] : this.urls!.waits(),
      givenUp: this.urls!.givenUpHosts().map(({ notAsked: _, ...host }) => host),
      done,
    });
  }
}
