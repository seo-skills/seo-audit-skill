/**
 * Failures whose cause the message has to name: the site's own address
 * breaking down under a script, a file of an embedded frame, and what the
 * page's Content-Security-Policy stopped.
 */
import { describe, expect, it } from 'vitest';
import { DiagnosticsLog } from '../../render/capture.js';
import { createTestContext } from '../../testing/test-context.js';
import type { FailedRequestInfo } from '../../types.js';
import { consoleErrorsRule } from './console-errors.js';
import { failedRequestsRule } from './failed-requests.js';

const judge = async (...failedRequests: Array<Partial<FailedRequestInfo>>) =>
  failedRequestsRule.run(
    createTestContext('<p>Text</p>', {
      renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests: failedRequests.map((one) => ({ url: 'https://example.com/a', resourceType: 'script', method: 'GET', failure: 'net::ERR_FAILED', ...one })) },
    })
  );

const INQUIRY = { url: 'https://example.com/api/inquiry', resourceType: 'fetch', failure: 'HTTP 503', statusCode: 503 };
const FRAME = 'https://calendar.test';
const IN_FRAME = { url: 'https://accounts.test/client', failure: 'net::ERR_BLOCKED_BY_ORB', frameOrigin: FRAME };

describe('js-failed-requests', () => {
  it("says that a form may not work when the site's own address breaks down, and says it first", async () => {
    const { status, message, details } = await judge({ url: 'https://cdn.test/x.js' }, INQUIRY);
    expect(status).toBe('fail');
    expect(message).toContain('fetch HTTP 503: https://example.com/api/inquiry');
    expect(message).toContain('a form or feature that uses it may not work');
    expect(details!['recommendation']).toContain('try the form');
  });

  it.each([
    ['a missing answer', { ...INQUIRY, failure: 'HTTP 404', statusCode: 404 }],
    ["another site's address", { ...INQUIRY, url: 'https://api.test/inquiry' }],
  ])('does not say so of %s', async (_what, request) => {
    const { status, message } = await judge(request);
    expect(status).toBe('fail');
    expect(message).not.toContain('form');
  });

  it("reports what another site's frame did not get, and does not fail the page for it", async () => {
    const { status, message, details } = await judge(IN_FRAME);
    expect(status).toBe('warn');
    expect(message).toContain(`(in the embedded frame of ${FRAME})`);
    expect(details).toMatchObject({ failedCount: 1, indexingCriticalCount: 0, inEmbeddedFramesCount: 1 });
    expect(details!['impact']).toContain('That site has to mend it');
  });

  it("fails for the same file asked for by the page, or by a frame of the site's own", async () => {
    expect((await judge({ ...IN_FRAME, frameOrigin: undefined })).status).toBe('fail');
    expect((await judge({ ...IN_FRAME, frameOrigin: 'https://shop.example.com' })).status).toBe('fail');
  });
});

describe('js-failed-requests and the question who is visiting', () => {
  const profile = (path: string, statusCode = 401) => ({ url: `https://example.com${path}`, resourceType: 'fetch', failure: `HTTP ${statusCode}`, statusCode });

  it('takes the 401 of a visitor\'s own profile for "not signed in"', async () => {
    for (const path of ['/shop/api/v1/customer/profile', '/api/user/profile/']) {
      expect(await judge(profile(path))).toMatchObject({ status: 'pass', details: { signedOutCount: 1 } });
    }
  });

  it.each([
    ['a profile of someone', profile('/api/user/42/profile')],
    ['a profile of something else', profile('/api/company/profile')],
    ['a refusal', profile('/api/customer/profile', 403)],
    ["another site's address", { ...profile('/api/customer/profile'), url: 'https://api.test/customer/profile' }],
  ])('still fails for %s', async (_what, request) => {
    expect((await judge(request)).status).toBe('fail');
  });
});

describe('the record of a failed request', () => {
  const request = { url: 'https://cdn.test/a.js', resourceType: 'script', method: 'GET' };
  it.each([
    ['by a frame alone', [FRAME, FRAME], FRAME],
    ['by the page first', [undefined, FRAME], undefined],
    ['by the page last', [FRAME, undefined], undefined],
  ])('asked for %s', (_what, frames, expected) => {
    const log = new DiagnosticsLog();
    for (const frameOrigin of frames) log.requestFailed({ ...request, frameOrigin }, 'net::ERR_FAILED');
    expect(log.diagnostics.failedRequests).toHaveLength(1);
    expect(log.diagnostics.failedRequests[0]!.frameOrigin).toBe(expected);
  });
});

const RULE = 'violates the following Content Security Policy directive: "default-src \'self\' https://fonts.test". The action has been blocked.';
const console_ = async (texts: string[], pageErrors: string[] = []) => {
  const log = new DiagnosticsLog();
  for (const text of texts) log.consoleMessage('error', text, {});
  return consoleErrorsRule.run(createTestContext('<p>Text</p>', { renderDiagnostics: { ...log.diagnostics, pageErrors } }));
};

describe('js-console-errors', () => {
  it('names each host the policy stopped once, a video before the scripts that count visits', async () => {
    const { status, message, details } = await console_([
      `Loading the script 'https://stats.test/replay.js' ${RULE}`,
      `Connecting to 'https://stats.test/collect?id=${'x'.repeat(900)}' ${RULE}`,
      `Fetch API cannot load https://stats.test/collect?id=${'x'.repeat(900)}. Refused to connect because it violates the document's Content Security Policy.`,
      `Framing 'https://video.test/' ${RULE}`,
      `Refused to load the script 'https://old.test/a.js' because it ${RULE}`,
    ]);
    expect(status).toBe('warn');
    expect(message).toBe(
      "The page's Content-Security-Policy stopped video.test (frame), stats.test (script), old.test (script), stats.test (connection) while rendering (5 console errors, none from the page's code)"
    );
    expect(details).toMatchObject({ refusedByPolicyCount: 5, consoleErrorCount: 5 });
    expect(details!['recommendation']).toContain('Content-Security-Policy');
  });

  it('puts an error of the page before them, and still names them', async () => {
    const { message } = await console_([`Framing 'https://video.test/' ${RULE}`, 'Cart is not defined']);
    expect(message).toBe("2 console errors while rendering: Cart is not defined; 1 of them because the page's Content-Security-Policy stopped video.test (frame)");
  });

  it('names inline code, and takes a report-only policy for no refusal', async () => {
    expect((await console_([`Executing inline script ${RULE}`])).message).toContain('stopped inline script while rendering');
    const { message, details } = await console_([`[Report Only] Loading the script 'https://stats.test/a.js' ${RULE}`]);
    expect(message).toMatch(/^1 console error while rendering: \[Report Only\]/);
    expect(details!['refusedByPolicy']).toBeUndefined();
  });

  it('fails for an uncaught error whatever the policy stopped', async () => {
    expect((await console_([`Framing 'https://video.test/' ${RULE}`], ['x is undefined'])).status).toBe('fail');
  });
});
