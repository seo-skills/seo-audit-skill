import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLLECTOR_INSTALL_LIMIT_MS, installCollector, type CollectorDebugger } from './install-collector.js';

/** A stand-in for `webContents.debugger` that answers each call with `answer` */
function standIn(answer: (method: string) => Promise<unknown>) {
  const calls: string[] = [];
  const sent: Array<{ method: string; params?: object }> = [];
  const devtools = {
    attach: vi.fn(() => {
      calls.push('attach');
    }),
    detach: vi.fn(() => {
      calls.push('detach');
    }),
    sendCommand: vi.fn((method: string, params?: object) => {
      calls.push(method);
      sent.push({ method, params });
      return answer(method);
    }),
  };
  return { devtools: devtools as unknown as CollectorDebugger, calls, sent };
}

describe('installCollector', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers the script for the next document when every call answers', async () => {
    const { devtools, calls, sent } = standIn(async () => ({}));
    expect(await installCollector(devtools, () => 'collector();')).toBe(true);
    expect(calls).toEqual(['attach', 'Page.enable', 'Page.addScriptToEvaluateOnNewDocument']);
    expect(sent[1].params).toEqual({ source: 'collector();' });
  });

  it('gives up at the time limit when Page.enable is never answered, and detaches', async () => {
    vi.useFakeTimers();
    const { devtools, calls } = standIn(() => new Promise(() => {}));
    let result: boolean | undefined;
    void installCollector(devtools, () => 'collector();').then((r) => {
      result = r;
    });

    await vi.advanceTimersByTimeAsync(COLLECTOR_INSTALL_LIMIT_MS - 1);
    expect(result).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(calls).toEqual(['attach', 'Page.enable', 'detach']);
  });

  it('returns false and detaches when a call fails', async () => {
    const { devtools, calls } = standIn(async (method) => {
      if (method === 'Page.addScriptToEvaluateOnNewDocument') throw new Error('target closed');
      return {};
    });
    expect(await installCollector(devtools, () => 'collector();')).toBe(false);
    expect(calls.at(-1)).toBe('detach');
  });

  it('returns false without attaching when the script cannot be built', async () => {
    const { devtools, calls } = standIn(async () => ({}));
    const missing = () => {
      throw new Error('web-vitals build not found');
    };
    expect(await installCollector(devtools, missing)).toBe(false);
    expect(calls).toEqual(['detach']);
  });
});
