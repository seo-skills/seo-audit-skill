import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The launch is faked, the process is real: each test spawns a Node process
// the way Playwright spawns a browser (own process group, five pipes,
// `--remote-debugging-pipe` among its arguments), so `closeBrowser` finds and
// ends it through the same path it uses for Chrome.
const launch = vi.hoisted(() => vi.fn());
vi.mock('playwright', () => ({ chromium: { launch } }));

import { closeBrowser, initBrowser } from './playwright-fetcher.js';

/** Runs until killed */
const KEEP_RUNNING = 'setInterval(() => {}, 1000)';

/**
 * Starts a detached helper in its own session that keeps this process's
 * stdout and stderr, prints the helper's pid, then exits: what Chrome's crash
 * handler and updater helper do to the browser's pipes.
 */
const LEAVE_HELPER = `
  const fs = require('node:fs');
  fs.closeSync(3);
  fs.closeSync(4);
  const helper = require('node:child_process').spawn(
    process.execPath,
    ['-e', 'setTimeout(() => {}, 30000)'],
    { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }
  );
  helper.unref();
  process.stdout.write(helper.pid + '\\n');
`;

const started: number[] = [];

function startFakeBrowser(script: string): ChildProcess {
  const child = spawn(process.execPath, ['-e', script, '--', '--remote-debugging-pipe'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
  });
  if (child.pid !== undefined) started.push(child.pid);
  return child;
}

/** The exit signal, whether the process has exited already or not */
async function exitSignal(child: ChildProcess): Promise<NodeJS.Signals | null> {
  if (child.exitCode !== null || child.signalCode !== null) return child.signalCode;
  const [, signal] = (await once(child, 'exit')) as [number | null, NodeJS.Signals | null];
  return signal;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function pipeHandles(): number {
  return process.getActiveResourcesInfo().filter((name) => name === 'PipeWrap').length;
}

afterEach(() => {
  launch.mockReset();
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone
    }
  }
});

// POSIX only: the fakes rely on detached children getting their own process
// group and session, which is how Playwright starts the browser there.
describe.skipIf(process.platform === 'win32')('closeBrowser', () => {
  it('waits for close() when it returns in time, and leaves ending the browser to it', async () => {
    let child!: ChildProcess;
    let closeFinished = false;
    launch.mockImplementation(async () => {
      child = startFakeBrowser(KEEP_RUNNING);
      await once(child, 'spawn');
      return {
        // As Playwright does: ask the browser to quit, wait for its pipes to close
        close: async () => {
          child.kill('SIGTERM');
          await once(child, 'close');
          closeFinished = true;
        },
      };
    });

    await initBrowser();
    await closeBrowser(5_000);

    expect(closeFinished).toBe(true);
    // Ended by close(), not by the time limit's SIGKILL
    expect(await exitSignal(child)).toBe('SIGTERM');
  });

  it('returns within the limit when close() never settles, and ends the browser', async () => {
    let child!: ChildProcess;
    launch.mockImplementation(async () => {
      child = startFakeBrowser(KEEP_RUNNING);
      await once(child, 'spawn');
      return { close: () => new Promise(() => {}) };
    });

    await initBrowser();
    const start = Date.now();
    await closeBrowser(200);

    expect(Date.now() - start).toBeLessThan(2_000);
    expect(await exitSignal(child)).toBe('SIGKILL');
    expect(child.stdio.every((stream) => !stream || stream.destroyed)).toBe(true);
  });

  it('ends no process when another browser was started during the launch, since either could be ours', async () => {
    // A program using this library could launch its own Playwright browser at
    // the same moment: two children with `--remote-debugging-pipe`
    let ours!: ChildProcess;
    let theirs!: ChildProcess;
    let bothClosed!: Promise<unknown>;
    launch.mockImplementation(async () => {
      theirs = startFakeBrowser(KEEP_RUNNING);
      ours = startFakeBrowser(KEEP_RUNNING);
      bothClosed = Promise.all([once(theirs, 'close'), once(ours, 'close')]);
      await Promise.all([once(theirs, 'spawn'), once(ours, 'spawn')]);
      return { close: () => new Promise(() => {}) };
    });

    await initBrowser();
    try {
      const start = Date.now();
      await closeBrowser(200);

      expect(Date.now() - start).toBeLessThan(2_000);
      expect(isRunning(theirs.pid!)).toBe(true);
      expect(isRunning(ours.pid!)).toBe(true);
      expect(theirs.stdio.some((stream) => stream && !stream.destroyed)).toBe(true);
    } finally {
      // Gone, pipes included, before the next test counts pipe handles
      theirs.kill('SIGKILL');
      ours.kill('SIGKILL');
      await bothClosed;
    }
  });

  it('finishes when a helper outside the process group keeps the pipes open', async () => {
    const pipesBefore = pipeHandles();
    let child!: ChildProcess;
    let helperPid = 0;
    let closeFinished!: Promise<void>;
    launch.mockImplementation(async () => {
      child = startFakeBrowser(LEAVE_HELPER);
      const [line] = (await once(child.stdout!, 'data')) as [Buffer];
      helperPid = Number(line.toString().trim());
      started.push(helperPid);
      return {
        // Playwright's close resolves on the process's 'close' event, which
        // Node emits only once every pipe has closed
        close: () => {
          closeFinished = once(child, 'close').then(() => undefined);
          return closeFinished;
        },
      };
    });

    await initBrowser();
    const start = Date.now();
    await closeBrowser(300);

    expect(Date.now() - start).toBeLessThan(2_000);
    // The helper still holds its ends, and close() completes anyway
    expect(isRunning(helperPid)).toBe(true);
    await closeFinished;
    // No pipe left to keep the event loop, so the process can exit
    expect(pipeHandles()).toBe(pipesBefore);
  });
});
