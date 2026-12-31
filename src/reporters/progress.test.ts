/**
 * Progress output that arrives while a live bar owns the terminal line must
 * go through the bar: a line written beside it cuts the bar in two and leaves
 * a broken copy on screen.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ProgressReporter } from './progress.js';

afterEach(() => vi.restoreAllMocks());

function captureOutput(): string[] {
  const written: string[] = [];
  const record = ((chunk: unknown) => {
    written.push(String(chunk));
    return true;
  }) as never;
  vi.spyOn(process.stderr, 'write').mockImplementation(record);
  vi.spyOn(process.stdout, 'write').mockImplementation(record);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void written.push(`${args.join(' ')}\n`));
  return written;
}

describe('the external-link notice', () => {
  it('shows in the live bar during a crawl, not as a line beside it', () => {
    const written = captureOutput();
    // The bar only draws in a terminal; in a pipe it never starts
    const tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
    try {
      const progress = new ProgressReporter({ crawl: true });
      progress.startCrawlProgress(5);
      progress.onExternalLinks(23);
      const bar = (progress as unknown as { crawlBar: { payload: { url: string } } }).crawlBar;
      expect(bar.payload.url).toBe('checking 23 external links');
      expect(written.join('')).not.toContain('checking 23 external links\n');
      progress.stop();
    } finally {
      if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
      else delete (process.stderr as { isTTY?: boolean }).isTTY;
    }
  });

  it('is a line of its own when no bar is on screen', () => {
    const written = captureOutput();
    new ProgressReporter({}).onExternalLinks(1);
    expect(written.join('')).toContain('checking 1 external link\n');
  });
});

describe('analyze', () => {
  it('says it reads stored pages, not that it crawls', () => {
    const written = captureOutput();
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void written.push(args.join(' ')));
    const progress = new ProgressReporter({ crawl: true });
    progress.startAnalysisProgress(1);
    progress.stop();
    expect(written.join('')).toContain('Analyzing 1 stored page...');
    expect(written.join('')).not.toMatch(/crawling/i);
  });
});

describe('the status checks after the page crawl', () => {
  /** The bar only draws in a terminal; in a pipe it never starts */
  function inTerminal(run: () => void): void {
    const tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
    try {
      run();
    } finally {
      if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
      else delete (process.stderr as { isTTY?: boolean }).isTTY;
    }
  }
  const payloadOf = (progress: ProgressReporter, bar: 'crawlBar' | 'progressBar') =>
    (progress as unknown as Record<string, { payload: { url: string } }>)[bar].payload.url;

  it('count up in the crawl bar, then in the scoring bar, not as lines beside them', () => {
    const written = captureOutput();
    inTerminal(() => {
      const progress = new ProgressReporter({ crawl: true });
      progress.startCrawlProgress(5);
      progress.onStatusChecks({ kind: 'link-forms', checked: 3, total: 31, done: false });
      expect(payloadOf(progress, 'crawlBar')).toBe('checking link forms: 3 of 31');

      progress.onCrawlProgress({ crawled: 5, total: 5, currentUrl: '', discovered: 9, maxPages: 5, done: true });
      progress.onStatusChecks({ kind: 'sitemap-urls', checked: 12, total: 120, done: false });
      expect(payloadOf(progress, 'progressBar')).toBe('checking sitemap URLs: 12 of 120');
      progress.onStatusChecks({ kind: 'sitemap-urls', checked: 118, total: 120, done: true });
      expect(payloadOf(progress, 'progressBar')).toBe('checked sitemap URLs: 118 of 120');
      progress.stop();
    });
    expect(written.join('')).not.toContain('sitemap URLs: 12 of 120\n');
  });

  it('are a line when they start and one when they end when no bar is on screen', () => {
    const written = captureOutput();
    const progress = new ProgressReporter({ json: true, verbose: true });
    progress.onStatusChecks({ kind: 'sitemap-urls', checked: 0, total: 3, done: false });
    progress.onStatusChecks({ kind: 'sitemap-urls', checked: 1, total: 3, done: false });
    progress.onStatusChecks({ kind: 'sitemap-urls', checked: 3, total: 3, done: true });
    const lines = written.join('').split('\n').filter((line) => line.includes('sitemap URLs'));
    expect(lines).toEqual([
      expect.stringContaining('checking sitemap URLs: 0 of 3'),
      expect.stringContaining('checked sitemap URLs: 3 of 3'),
    ]);
  });
});

describe('the checks of links and images', () => {
  const parts = [
    { kind: 'own-links' as const, checked: 12, total: 500 },
    { kind: 'images' as const, checked: 3, total: 9 },
  ];
  const refusing = { host: 'www.x.test', reason: 'rate-limited' as const, status: 429 };

  it('say in the live bar which host they wait for, why, how long and how far they are', () => {
    captureOutput();
    const tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    try {
      const progress = new ProgressReporter({ crawl: true });
      progress.startCrawlProgress(5);
      const shown = () => (progress as unknown as { crawlBar: { payload: { url: string } } }).crawlBar.payload.url;
      progress.onLinkChecks({ parts, waits: [], givenUp: [], done: false });
      expect(shown()).toBe('checking own links 12 of 500, images 3 of 9');
      const silent = { host: 'cdn.x.test', reason: 'no-answer' as const, unanswered: 2 };
      progress.onLinkChecks({ parts, waits: [{ ...refusing, until: 90_000 }, silent], givenUp: [], done: false });
      expect(shown()).toBe('www.x.test asked to slow down (HTTP 429), 90 s left (and 1 more) | own links 12 of 500, images 3 of 9');
      progress.onLinkChecks({ parts, waits: [silent], givenUp: [], done: false });
      expect(shown()).toBe('cdn.x.test does not answer (2 links so far) | own links 12 of 500, images 3 of 9');
      progress.onLinkChecks({ parts, waits: [{ host: 'x.test', reason: 'pace', gapMs: 10_000 }], givenUp: [], done: false });
      expect(shown()).toContain('x.test is asked once every 10 s');
      progress.stop();
    } finally {
      vi.useRealTimers();
      if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
      else delete (process.stderr as { isTTY?: boolean }).isTTY;
    }
  });

  it('are lines in a log: each wait and each host given up once, and how far they are once a minute', () => {
    const written = captureOutput();
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    try {
      const progress = new ProgressReporter({ json: true });
      for (let second = 0; second < 150; second++) {
        const until = 121_000;
        const waits = Date.now() < until ? [{ ...refusing, until }] : [];
        const givenUp = waits.length === 0 ? [{ host: 'www.x.test', reason: 'refused' as const, status: 429 }] : [];
        progress.onLinkChecks({ parts, waits, givenUp, done: false });
        vi.setSystemTime(Date.now() + 1_000);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(written.map((line) => line.trim())).toEqual([
      expect.stringContaining('waiting: www.x.test asked to slow down (HTTP 429), 120 s'),
      expect.stringContaining('checking own links 12 of 500, images 3 of 9; www.x.test asked to slow down (HTTP 429), 60 s left'),
      expect.stringContaining('www.x.test kept refusing requests (HTTP 429): its other links and images are not verified'),
      expect.stringContaining('checking own links 12 of 500, images 3 of 9'),
    ]);
  });

  it('say about how long the checks take when the site spaces its requests, again as the pace changes, and name the limit once', () => {
    const written = captureOutput();
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    try {
      const progress = new ProgressReporter({ json: true });
      const told = { parts, waits: [], givenUp: [], done: false };
      progress.onLinkChecks({ ...told, timeLeft: { ms: 9_498_000, limited: false } });
      vi.setSystemTime(62_000);
      progress.onLinkChecks({ ...told, timeLeft: { ms: 100_000, limited: false } });
      vi.setSystemTime(123_000);
      progress.onLinkChecks(told);
    } finally {
      vi.useRealTimers();
    }
    expect(written.map((line) => line.replace(/\x1b\[\d+m/g, '').trim())).toEqual([
      "the site's links and images take about 2 h 40 min at this pace; --max-duration <s> gives them at most as long as the pages",
      'checking own links 12 of 500, images 3 of 9, about 2 min left',
      'checking own links 12 of 500, images 3 of 9',
    ]);
  });
});

describe('the parts of a run', () => {
  const CHECKS = { step: 'checks', pages: 1 } as const;

  it('are one line each on stderr outside a terminal, whatever the report format', () => {
    const written = captureOutput();
    const progress = new ProgressReporter({ json: true });
    progress.onStep({ step: 'fetch', pages: 1 });
    progress.onStep(CHECKS);
    progress.onStep({ step: 'rules', pages: 1 });
    expect(written.map((line) => line.replace(/\x1b\[\d+m/g, ''))).toEqual([
      '  fetching the page\n',
      '  checking the links and images\n',
      '  running the rules\n',
    ]);
  });

  it('name the pages of a crawl, and do not repeat what the console says itself', () => {
    const written = captureOutput();
    const progress = new ProgressReporter({ crawl: true });
    progress.onStep({ step: 'crawl', pages: 25 });
    progress.onStep({ step: 'checks', pages: 25 });
    progress.onStep({ step: 'rules', pages: 1 });
    expect(written.join('')).not.toContain('crawling');
    expect(written.join('')).toContain('checking the links and images of 25 pages\n');
    expect(written.join('')).toContain('running the rules on 1 page\n');
  });

  it('show in the live bar of a crawl', () => {
    const written = captureOutput();
    const tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
    try {
      const progress = new ProgressReporter({ crawl: true });
      progress.startCrawlProgress(5);
      progress.onStep({ step: 'checks', pages: 5 });
      expect((progress as unknown as { crawlBar: { payload: { url: string } } }).crawlBar.payload.url).toBe('checking the links and images of 5 pages');
      expect(written.join('')).not.toContain('checking the links and images of 5 pages\n');
      progress.stop();
    } finally {
      if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
      else delete (process.stderr as { isTTY?: boolean }).isTTY;
    }
  });
});
