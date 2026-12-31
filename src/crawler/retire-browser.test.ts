import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The browser API is faked and each browser's process is real, as in
// close-browser.test.ts: Chrome closes a tab stuck in a script on its own, so
// one that will not close has to be made up.
const launch = vi.hoisted(() => vi.fn());
vi.mock('playwright', () => ({ chromium: { launch } }));

import { RenderCrashError, RenderTimeLimitError } from '../render/time-limit.js';
import { closeBrowser, fetchPageWithPlaywright } from './playwright-fetcher.js';

const NEVER = new Promise<never>(() => {});
/** The least a limit can be is the navigation timeout plus ten seconds, so the clock is faked */
const NAVIGATION_MS = 1_000;
const LIMIT_MS = 11_000;
/** What a tab, and a browser at the end of a run, get to close: 5 s, and a little more */
const TAB_CLOSE_MS = 5_500;

const processes: ChildProcess[] = [];

/** What the page at each path does when it is read */
type Read = Promise<string> | ((page: EventEmitter) => Promise<string>);

function fakeBrowser(pages: Record<string, Read>, closes: (path: string) => boolean) {
  const newContext = async () => {
    let own = '';
    const page = Object.assign(new EventEmitter(), {
      addInitScript: async () => {},
      goto: async (url: string) => {
        own = new URL(url).pathname;
        return { status: () => 200 };
      },
      waitForLoadState: async () => {},
      url: () => `https://a.test${own}`,
      content: () => {
        const read = pages[own]!;
        return typeof read === 'function' ? read(page) : read;
      },
      evaluate: async () => ({}),
      close: () => (closes(own) ? Promise.resolve() : NEVER),
    });
    return { newPage: async () => page, close: async () => {} };
  };
  const browser = {
    child: undefined as unknown as ChildProcess,
    isConnected: () => true,
    newContext,
    close: () => NEVER,
    // Spawned by the launch, which is where the fetcher looks for it
    launch: async () => {
      browser.child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--remote-debugging-pipe'], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
      });
      processes.push(browser.child);
      return browser;
    },
  };
  return browser;
}

const render = (path: string) =>
  fetchPageWithPlaywright(`https://a.test${path}`, NAVIGATION_MS, { mobile: true, probes: [], timeLimitMs: LIMIT_MS });

const isRunning = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

afterEach(async () => {
  vi.useRealTimers();
  launch.mockReset();
  for (const child of processes.splice(0)) child.kill('SIGKILL');
});

describe.skipIf(process.platform === 'win32')('a tab that will not close', () => {
  it('has its browser replaced, once the other renders in it are done', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let finishSlow!: (html: string) => void;
    const slow = new Promise<string>((resolve) => (finishSlow = resolve));
    const first = fakeBrowser({ '/stuck': NEVER, '/slow': slow }, (path) => path !== '/stuck');
    const second = fakeBrowser({ '/next': Promise.resolve('<p>next</p>') }, () => true);
    launch.mockImplementationOnce(first.launch).mockImplementationOnce(second.launch);

    const stuck = render('/stuck').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1_000);
    const slowRender = render('/slow');
    await vi.advanceTimersByTimeAsync(1_000 + TAB_CLOSE_MS);

    expect(await stuck).toBeInstanceOf(RenderTimeLimitError);
    expect(isRunning(first.child)).toBe(true); // /slow is still using it

    // A render started now gets a new browser
    expect((await render('/next')).html).toBe('<p>next</p>');
    expect(launch).toHaveBeenCalledTimes(2);

    // The old one ends with its last render, whose result is kept
    const ended = once(first.child, 'exit');
    finishSlow('<p>slow</p>');
    await vi.advanceTimersByTimeAsync(1_500);
    expect((await slowRender).html).toBe('<p>slow</p>');
    expect((await ended)[1]).toBe('SIGKILL');
    expect(isRunning(second.child)).toBe(true);

    const closed = closeBrowser();
    await vi.advanceTimersByTimeAsync(TAB_CLOSE_MS);
    await closed;
  });

  it('is ended with the run when a render is still in it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const browser = fakeBrowser({ '/stuck': NEVER, '/other': NEVER }, () => false);
    launch.mockImplementation(browser.launch);

    const stuck = render('/stuck').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1_000);
    const other = render('/other').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000 + TAB_CLOSE_MS);
    await stuck;

    const ended = once(browser.child, 'exit');
    const closed = closeBrowser();
    await vi.advanceTimersByTimeAsync(TAB_CLOSE_MS);
    await closed;
    expect((await ended)[1]).toBe('SIGKILL');

    await vi.advanceTimersByTimeAsync(LIMIT_MS + TAB_CLOSE_MS);
    expect(await other).toBeInstanceOf(RenderTimeLimitError);
  });
});

describe.skipIf(process.platform === 'win32')('a tab that crashes', () => {
  it('fails its render at once: a call already waiting on it would never return', async () => {
    const browser = fakeBrowser(
      {
        '/crash': (page) => {
          setTimeout(() => page.emit('crash'), 10);
          return NEVER;
        },
      },
      () => true
    );
    launch.mockImplementation(browser.launch);

    await expect(render('/crash')).rejects.toBeInstanceOf(RenderCrashError);
    expect(launch).toHaveBeenCalledTimes(1);
    await closeBrowser(100);
  });
});
