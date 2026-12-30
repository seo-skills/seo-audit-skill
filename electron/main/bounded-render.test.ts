import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditAbortedError } from '@core/shared/errors.js';
import { RenderCrashError, RenderTimeLimitError, renderProblem } from '@core/render/time-limit.js';
import { boundedRender, loadWithin, type RenderProgress } from './bounded-render.js';

const never = new Promise<never>(() => {});

describe('boundedRender', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns what the render returned, and closes the window once', async () => {
    const close = vi.fn();
    expect(await boundedRender(async () => 'page', { limitMs: 1000, close })).toBe('page');
    expect(close.mock.calls).toEqual([[true]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops a page that never answers at the limit, and says what it was doing', async () => {
    const close = vi.fn();
    const result = boundedRender(
      (progress) => {
        progress.step = 'reading the rendered HTML';
        return never;
      },
      { limitMs: 60_000, close }
    ).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    const error = await result;
    expect(error).toBeInstanceOf(RenderTimeLimitError);
    expect(renderProblem(error, 30_000)).toEqual({
      kind: 'time-limit',
      message: 'The browser render was stopped at its 60 s limit while reading the rendered HTML',
    });
    expect(close.mock.calls).toEqual([[false]]);
  });

  it('stops at once when the audit is cancelled', async () => {
    const close = vi.fn();
    const controller = new AbortController();
    const result = boundedRender(() => never, { limitMs: 60_000, signal: controller.signal, close }).catch(
      (error: unknown) => error
    );
    controller.abort();
    expect(await result).toBeInstanceOf(AuditAbortedError);
    expect(close.mock.calls).toEqual([[false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start a render for an audit that is already cancelled', async () => {
    const close = vi.fn();
    const render = vi.fn(async () => 'page');
    await expect(boundedRender(render, { limitMs: 1000, signal: AbortSignal.abort(), close })).rejects.toBeInstanceOf(
      AuditAbortedError
    );
    expect(render).not.toHaveBeenCalled();
    expect(close.mock.calls).toEqual([[false]]);
  });

  it('stops when the page process is gone', async () => {
    const close = vi.fn();
    const result = boundedRender(
      (progress: RenderProgress) => {
        progress.step = 'reading Core Web Vitals';
        progress.crashed();
        return never;
      },
      { limitMs: 60_000, close }
    );
    await expect(result).rejects.toBeInstanceOf(RenderCrashError);
    expect(close.mock.calls).toEqual([[false]]);
  });
});

describe('loadWithin', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes a failed load through', async () => {
    await expect(loadWithin(Promise.reject(new Error('ERR_CONNECTION_REFUSED')), 1000)).rejects.toThrow(
      'ERR_CONNECTION_REFUSED'
    );
  });

  it('reports a page that never finished loading as a load timeout', async () => {
    vi.useFakeTimers();
    const result = loadWithin(never, 30_000).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(renderProblem(await result, 30_000)).toEqual({
      kind: 'load-timeout',
      message: 'The page did not finish loading in the browser within 30 s',
    });
  });
});
