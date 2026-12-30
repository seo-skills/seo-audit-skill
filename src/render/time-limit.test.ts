import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditCoverage, AuditResult } from '../types.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { parityInputs } from '../rules/mobile/utils/parity.js';
import { crawlWarnings } from '../commands/audit.js';
import {
  DEFAULT_RENDER_TIMEOUT_MS,
  LoadTimeoutError,
  NO_BROWSER_MESSAGE,
  RenderCrashError,
  RenderTimeLimitError,
  renderCoverage,
  renderLimitMs,
  renderProblem,
} from './time-limit.js';

const page = (url: string, fields: Partial<AuditContext> = {}) => ({ url, ...fields }) as AuditContext;
const STOPPED = renderProblem(new RenderTimeLimitError(60_000, 'reading the rendered HTML'), 30_000);

describe('renderLimitMs', () => {
  it('is the configured limit, or the default', () => {
    expect(renderLimitMs(undefined, 30_000)).toBe(DEFAULT_RENDER_TIMEOUT_MS);
    expect(renderLimitMs(90_000, 30_000)).toBe(90_000);
  });

  it('always leaves ten seconds after the navigation timeout', () => {
    expect(renderLimitMs(20_000, 30_000)).toBe(40_000);
    expect(renderLimitMs(undefined, 120_000)).toBe(130_000);
  });
});

describe('renderProblem', () => {
  it('names the limit and the step a stopped render was in', () => {
    expect(STOPPED).toEqual({
      kind: 'time-limit',
      message: 'The browser render was stopped at its 60 s limit while reading the rendered HTML',
    });
  });

  it('tells a page that never finished loading and a crashed tab from any other failure', () => {
    const timeout = Object.assign(new Error('page.goto: Timeout 30000ms exceeded.'), { name: 'TimeoutError' });
    expect(renderProblem(timeout, 30_000)).toEqual({
      kind: 'load-timeout',
      message: 'The page did not finish loading in the browser within 30 s',
    });
    const waiting = (count: number) => renderProblem(new LoadTimeoutError([
      { url: 'https://example.com/api', resourceType: 'fetch' },
      ...Array.from({ length: count }, (_, i) => ({ url: `https://me:secret@cdn.example.net/${i}.js`, resourceType: 'script' })),
    ]), 30_000).message;
    expect(waiting(0)).toBe('The page did not finish loading in the browser within 30 s');
    expect(waiting(4)).toBe(
      'The page did not finish loading in the browser within 30 s; still waiting for script https://cdn.example.net/0.js, script https://cdn.example.net/1.js, script https://cdn.example.net/2.js and 1 more'
    );
    expect(renderProblem(new RenderCrashError('loading the page'), 30_000)).toEqual({
      kind: 'failed',
      message: 'The browser tab crashed while loading the page',
    });
    expect(renderProblem(new Error('net::ERR_FAILED'), 30_000)).toEqual({
      kind: 'failed',
      message: 'The browser render failed for this page',
    });
  });
});

describe('a machine without a browser', () => {
  const missing = new Error("browserType.launch: Executable doesn't exist at /x/chrome-headless-shell\nplease run: npx playwright install");

  it('is told what to install, not that one page failed', () => {
    expect(renderProblem(missing, 30_000)).toEqual({ kind: 'failed', message: NO_BROWSER_MESSAGE });
    expect(NO_BROWSER_MESSAGE).toContain('npx playwright install chromium');
  });

  it('is warned about once for the run', () => {
    const contexts = ['a', 'b'].map((p) => page(`https://a.test/${p}`, { renderProblem: renderProblem(missing, 30_000) }));
    const warnings = crawlWarnings({ coverage: renderCoverage(contexts) } as AuditResult, 0);
    expect(warnings).toEqual([`${NO_BROWSER_MESSAGE}. Everything that needs a render is not measured.`]);
  });
});

describe('pages without a render in the coverage', () => {
  const line = (coverage: Partial<AuditCoverage>) => coverageLine({ coverage } as AuditResult);

  it('adds nothing when every render finished', () => {
    expect(renderCoverage([page('https://a.test/')])).toEqual({});
    expect(line({ pages: ['https://a.test/'] })).toBeNull();
  });

  it('counts and names them, without credentials', () => {
    const coverage = renderCoverage([
      page('https://a.test/'),
      page('https://u:p@a.test/busy', { renderProblem: STOPPED }),
      page('https://a.test/slow', { renderProblem: { kind: 'load-timeout', message: 'slow' } }),
    ]);
    expect(coverage).toEqual({
      notRendered: 2,
      renderTimeLimited: 1,
      notRenderedSample: [
        { url: 'https://a.test/busy', problem: STOPPED.message },
        { url: 'https://a.test/slow', problem: 'slow' },
      ],
    });
    expect(line(coverage)).toBe('Render: 2 pages not measured, 1 stopped at the time limit (https://a.test/busy, https://a.test/slow)');
  });

  it('names three pages on the line and counts the rest', () => {
    const contexts = Array.from({ length: 60 }, (_, i) => page(`https://a.test/${i}`, { renderProblem: STOPPED }));
    const coverage = renderCoverage(contexts);
    expect(coverage.notRenderedSample).toHaveLength(50);
    expect(line(coverage)).toBe(
      'Render: 60 pages not measured, stopped at the time limit (https://a.test/0, https://a.test/1, https://a.test/2 and 57 more)'
    );
  });

  it('says when only the mobile render did not finish, and so do the parity rules', () => {
    const context = page('https://a.test/', { mobileRenderProblem: STOPPED });
    expect(renderCoverage([context]).notRenderedSample).toEqual([
      { url: 'https://a.test/', problem: `Mobile render: ${STOPPED.message}` },
    ]);
    expect(parityInputs('mobile-parity-title', context)).toMatchObject({
      available: false,
      result: { status: 'not-measured', reason: 'could-not-verify', message: `Mobile parity not measured: ${STOPPED.message}` },
    });
  });
});
