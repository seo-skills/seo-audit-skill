/**
 * The crawl's workers that have nothing to start, each waiting to be told
 * that a page finished and may have queued links.
 */
export class IdleWorkers {
  private waiters: Array<() => void> = [];

  /** @param signal - Cancels the crawl: every wait ends at once */
  constructor(private readonly signal: AbortSignal | undefined) {}

  /** A new crawl starts: nobody waits */
  reset(): void {
    this.waiters = [];
  }

  /** Resolve when a page finishes (and may have queued links), the run is cancelled, or after `ms` */
  wait(ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const signal = this.signal;
      let timer: NodeJS.Timeout | undefined;
      const wake = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', wake);
        this.waiters = this.waiters.filter((waiter) => waiter !== wake);
        resolve();
      };
      this.waiters.push(wake);
      signal?.addEventListener('abort', wake, { once: true });
      if (ms !== undefined) timer = setTimeout(wake, ms);
    });
  }

  /** Wake every idle worker */
  wakeAll(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }
}
