import { describe, expect, it, vi } from 'vitest';
import { argumentText, captureRender, exceptionMessage, usedRanges, type CaptureDebugger } from './render-capture.js';

const SITE = 'https://e.com';

/** A stand-in for `webContents.debugger`: answers calls from `answers`, and lets a test send events */
function standIn(answers: Record<string, unknown> = {}, never: string[] = []) {
  const sent: Array<{ method: string; params?: any; sessionId?: string }> = [];
  let listener: (event: unknown, method: string, params: any, sessionId?: string) => void = () => {};
  let attached = false;
  const devtools = {
    attach: () => void (attached = true),
    isAttached: () => attached,
    on: (_: 'message', fn: typeof listener) => void (listener = fn),
    sendCommand: vi.fn((method: string, params?: object, sessionId?: string) => {
      sent.push({ method, params, sessionId });
      if (never.includes(method)) return new Promise(() => {});
      if (method === 'Target.getTargetInfo') return Promise.resolve({ targetInfo: { targetId: 'main', browserContextId: 'mine' } });
      return Promise.resolve(answers[method] ?? { result: [], ruleUsage: [] });
    }),
  };
  return {
    devtools: devtools as unknown as CaptureDebugger,
    sent,
    emit: (method: string, params: object, sessionId?: string) => listener({}, method, params, sessionId ?? ''),
  };
}

const request = (requestId: string, path: string, type: string, more: object = {}) =>
  ({ requestId, type, request: { url: SITE + path, method: 'GET' }, ...more });
const answer = (requestId: string, path: string, type: string, status: number, headers: Record<string, string> = {}) =>
  ({ requestId, type, response: { url: SITE + path, status, headers, protocol: 'h2' } });

describe('captureRender', () => {
  it('under the render guard keeps a request the network policy refused apart from the failed ones', async () => {
    const { devtools, emit } = standIn();
    const refusalOf = (url: string) => (url.startsWith('http://10.0.0.5/') ? ({ kind: 'private-address', host: '10.0.0.5', address: '10.0.0.5' } as const) : undefined);
    const capture = (await captureRender(devtools, undefined, refusalOf))!;
    emit('Network.requestWillBeSent', request('1', '/', 'Document'));
    emit('Network.responseReceived', answer('1', '/', 'Document', 200));
    emit('Network.requestWillBeSent', { requestId: '2', type: 'Script', request: { url: 'http://10.0.0.5/admin.js', method: 'GET' } });
    emit('Network.loadingFailed', { requestId: '2', errorText: 'net::ERR_EMPTY_RESPONSE' });
    emit('Log.entryAdded', { entry: { source: 'network', level: 'error', text: 'Failed to load resource: net::ERR_EMPTY_RESPONSE', url: 'http://10.0.0.5/admin.js' } });
    emit('Network.requestWillBeSent', request('3', '/gone.js', 'Script'));
    emit('Network.loadingFailed', { requestId: '3', errorText: 'net::ERR_CONNECTION_RESET' });

    const { resourceLedger, diagnostics } = await capture.result(`${SITE}/`);
    expect(diagnostics).toMatchObject({
      consoleMessages: [],
      failedRequests: [{ url: `${SITE}/gone.js`, failure: 'net::ERR_CONNECTION_RESET' }],
      blockedRequests: [{ url: 'http://10.0.0.5/admin.js', resourceType: 'script', failure: expect.stringMatching(/^Not requested: 10\.0\.0\.5 is at a private/) }],
    });
    expect(resourceLedger).toMatchObject({ failedRequests: 1, totals: { requests: 3 } });
  });

  it('records a row per file with its headers, sizes and protocol, and leaves the page itself out', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    emit('Network.requestWillBeSent', request('1', '/', 'Document'));
    emit('Network.responseReceived', answer('1', '/', 'Document', 200));
    emit('Network.requestWillBeSent', request('2', '/a.js', 'Script'));
    emit('Network.responseReceived', answer('2', '/a.js', 'Script', 200, { 'Cache-Control': 'max-age=60', Server: 'x' }));
    emit('Network.dataReceived', { requestId: '2', dataLength: 5000 });
    emit('Network.loadingFinished', { requestId: '2', encodedDataLength: 1200 });

    const { assets, resourceLedger, diagnostics } = await capture.result(`${SITE}/`);
    expect(assets).toEqual([
      {
        url: `${SITE}/a.js`,
        resourceType: 'script',
        statusCode: 200,
        headers: { 'cache-control': 'max-age=60' },
        redirectChain: [],
        redirectLoop: false,
        transferBytes: 1200,
        decodedBytes: 5000,
        protocol: 'h2',
      },
    ]);
    expect(resourceLedger).toMatchObject({ rows: 1, droppedRows: 0, failedRequests: 0, totals: { requests: 2 } });
    expect(diagnostics).toEqual({ pageErrors: [], consoleMessages: [], failedRequests: [] });
  });

  it('follows redirects, and calls a chain that comes back to a URL a loop', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    const hop = (to: string) => request('1', to, 'Image', { redirectResponse: { status: 302, headers: {} } });
    emit('Network.requestWillBeSent', request('1', '/a', 'Image'));
    emit('Network.requestWillBeSent', hop('/b'));
    emit('Network.requestWillBeSent', hop('/c'));
    emit('Network.responseReceived', answer('1', '/c', 'Image', 200));
    emit('Network.requestWillBeSent', { ...request('2', '/x', 'Image') });
    emit('Network.requestWillBeSent', { ...hop('/y'), requestId: '2' });
    emit('Network.requestWillBeSent', { ...hop('/x'), requestId: '2' });
    emit('Network.requestWillBeSent', { ...hop('/y'), requestId: '2' });
    emit('Network.loadingFailed', { requestId: '2', errorText: 'net::ERR_TOO_MANY_REDIRECTS' });

    const { assets, diagnostics } = await capture.result(`${SITE}/`);
    expect(assets!.find((a) => a.url === `${SITE}/c`)).toMatchObject({
      redirectChain: [
        { url: `${SITE}/a`, statusCode: 302 },
        { url: `${SITE}/b`, statusCode: 302 },
      ],
      redirectLoop: false,
    });
    expect(assets!.some((a) => a.redirectLoop)).toBe(true);
    expect(diagnostics!.failedRequests).toEqual([
      { url: `${SITE}/y`, resourceType: 'image', method: 'GET', failure: 'net::ERR_TOO_MANY_REDIRECTS' },
    ]);
  });

  it('lists a failed file once, by its status, and no favicon, preflight or data: URL', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    emit('Network.requestWillBeSent', request('1', '/gone.js', 'Script'));
    emit('Network.responseReceived', answer('1', '/gone.js', 'Script', 404));
    emit('Network.loadingFailed', { requestId: '1', errorText: 'net::ERR_ABORTED' });
    emit('Network.requestWillBeSent', request('2', '/refused.js', 'Script'));
    emit('Network.loadingFailed', { requestId: '2', errorText: 'net::ERR_CONNECTION_REFUSED' });
    emit('Network.requestWillBeSent', request('3', '/favicon.ico', 'Other'));
    emit('Network.responseReceived', answer('3', '/favicon.ico', 'Other', 404));
    emit('Network.requestWillBeSent', request('4', '/api', 'Other', { initiator: { type: 'preflight' } }));
    emit('Network.responseReceived', answer('4', '/api', 'Other', 404));
    emit('Network.requestWillBeSent', { requestId: '5', type: 'Image', request: { url: 'data:image/png;base64,AA', method: 'GET' } });
    emit('Network.responseReceived', { requestId: '5', response: { url: 'data:', status: 200, headers: {} } });

    const { diagnostics, assets } = await capture.result(`${SITE}/`);
    expect(diagnostics!.failedRequests.map((f) => f.failure)).toEqual(['HTTP 404', 'net::ERR_CONNECTION_REFUSED']);
    expect(assets!.map((a) => a.url)).toEqual([`${SITE}/gone.js`]);
  });

  it('names the embedded frame that asked, and none for the page or for the frame itself', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    const fail = (id: string, type: string, frameId: string, documentURL: string) => {
      emit('Network.requestWillBeSent', request(id, `/${id}`, type, { frameId, documentURL }));
      emit('Network.loadingFailed', { requestId: id, errorText: 'net::ERR_FAILED' });
    };
    fail('own', 'Script', 'main', `${SITE}/`);
    fail('embed', 'Document', 'f', 'https://calendar.test/embed');
    fail('inside', 'Script', 'f', 'https://calendar.test/embed');
    fail('srcdoc', 'Script', 'g', 'about:srcdoc');
    const { failedRequests } = (await capture.result(`${SITE}/`)).diagnostics!;
    expect(failedRequests.map(({ url, frameOrigin }) => [url.slice(SITE.length + 1), frameOrigin])).toEqual([
      ['own', undefined],
      ['embed', undefined],
      ['inside', 'https://calendar.test'],
      ['srcdoc', undefined],
    ]);
  });

  it('marks a request its frame gave up, and leaves one that never came a failure', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    const abort = (requestId: string) => emit('Network.loadingFailed', { requestId, errorText: 'net::ERR_ABORTED' });
    // Asked for again and loaded
    emit('Network.requestWillBeSent', request('1', '/embed', 'Document', { frameId: 'a' }));
    abort('1');
    emit('Network.requestWillBeSent', request('2', '/embed', 'Document', { frameId: 'b' }));
    emit('Network.responseReceived', answer('2', '/embed', 'Document', 200));
    // In a frame taken out of the page, and in one that only moved to its own process
    emit('Network.requestWillBeSent', request('3', '/gone.css', 'Stylesheet', { frameId: 'a' }));
    emit('Network.requestWillBeSent', request('4', '/needed.css', 'Stylesheet', { frameId: 'c' }));
    abort('3');
    abort('4');
    emit('Page.frameDetached', { frameId: 'a', reason: 'remove' });
    emit('Page.frameDetached', { frameId: 'c', reason: 'swap' });
    // Its frame went on to another document
    emit('Network.requestWillBeSent', request('5', '/first', 'Document', { frameId: 'd' }));
    abort('5');
    emit('Network.requestWillBeSent', request('6', '/second', 'Document', { frameId: 'd' }));
    emit('Network.responseReceived', answer('6', '/second', 'Document', 200));
    // Begun and called off itself: its own answer is no replacement
    emit('Network.requestWillBeSent', request('7', '/half', 'Document', { frameId: 'e' }));
    emit('Network.responseReceived', answer('7', '/half', 'Document', 200));
    abort('7');
    emit('Network.requestWillBeSent', request('8', '/waiting.js', 'Script'));

    expect(capture.pending()).toEqual(expect.arrayContaining([{ url: `${SITE}/waiting.js`, resourceType: 'script' }]));
    const { failedRequests } = (await capture.result(`${SITE}/`)).diagnostics!;
    expect(failedRequests.map(({ url, cancelled }) => [url.slice(SITE.length), cancelled])).toEqual([
      ['/embed', 'loaded-later'],
      ['/gone.css', 'replaced'],
      ['/needed.css', undefined],
      ['/first', 'replaced'],
      ['/half', undefined],
    ]);
  });

  it('records uncaught errors and console messages, and not what Electron prints itself', async () => {
    const { devtools, emit } = standIn();
    const capture = (await captureRender(devtools))!;
    emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { type: 'object', description: 'ReferenceError: x is not defined\n    at a.js:1:1' } } });
    emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'broken' }], stackTrace: { callFrames: [{ url: `${SITE}/a.js`, lineNumber: 3 }] } });
    emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'fine' }] });
    emit('Runtime.consoleAPICalled', { type: 'warning', args: [{ type: 'string', value: '%cElectron Security Warning (Insecure CSP)' }] });
    emit('Log.entryAdded', { entry: { source: 'network', level: 'error', text: 'Failed to load resource', url: `${SITE}/gone.js` } });
    emit('Log.entryAdded', { entry: { source: 'worker', level: 'error', text: 'twice' } });

    expect((await capture.result(`${SITE}/`)).diagnostics).toMatchObject({
      pageErrors: ['x is not defined'],
      consoleMessages: [
        { level: 'error', text: 'broken', sourceUrl: `${SITE}/a.js`, line: 3 },
        { level: 'error', text: 'Failed to load resource' },
      ],
    });
  });

  it('listens to workers and to its own frames of other sites, and lets every worker run', async () => {
    const { devtools, emit, sent } = standIn();
    const capture = (await captureRender(devtools))!;
    emit('Target.targetCreated', { targetInfo: { type: 'iframe', targetId: 'f1', browserContextId: 'mine' } });
    emit('Target.targetCreated', { targetInfo: { type: 'iframe', targetId: 'f2', browserContextId: 'another render' } });
    const attachedTo = sent.filter((s) => s.method === 'Target.attachToTarget').map((s) => s.params.targetId);
    expect(attachedTo).toEqual(['f1']);

    emit('Target.attachedToTarget', { sessionId: 'w', targetInfo: { type: 'worker' }, waitingForDebugger: true });
    emit('Target.attachedToTarget', { sessionId: 's', targetInfo: { type: 'service_worker' }, waitingForDebugger: true });
    expect(sent.filter((s) => s.sessionId === 'w').map((s) => s.method)).toContain('Runtime.runIfWaitingForDebugger');
    expect(sent.some((s) => s.method === 'Target.detachFromTarget' && s.params.sessionId === 's')).toBe(true);

    // A worker's script is asked for by the page and answered in the worker
    emit('Network.requestWillBeSent', request('1', '/worker.js', 'Script'));
    emit('Network.responseReceived', answer('1', '/worker.js', 'Script', 200), 'w');
    emit('Runtime.exceptionThrown', { exceptionDetails: { text: '', exception: { type: 'object', description: 'Error: in the worker' } } }, 'w');
    const { assets, diagnostics, resourceLedger } = await capture.result(`${SITE}/`);
    expect(assets!.map((a) => a.url)).toEqual([`${SITE}/worker.js`]);
    expect(diagnostics!.pageErrors).toEqual(['in the worker']);
    expect(resourceLedger!.totals.requests).toBe(1);
  });

  it('reads how much of each file the page used, and not the page or Electron itself', async () => {
    const source = 'function a(){}\nfunction b(){}\n';
    const { devtools, emit } = standIn({
      'Debugger.getScriptSource': { scriptSource: source },
      'CSS.getStyleSheetText': { text: 'h1{}p{}' },
      'Profiler.takePreciseCoverage': {
        result: ['/a.js', '/', 'node:'].map((path, i) => ({
          scriptId: String(i),
          url: path === 'node:' ? 'node:electron/js2c' : SITE + path,
          functions: [{ ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }] }, { ranges: [{ startOffset: 15, endOffset: 29, count: 0 }] }],
        })),
      },
      'CSS.stopRuleUsageTracking': { ruleUsage: [{ styleSheetId: 's', startOffset: 0, endOffset: 4, used: true }] },
    });
    const capture = (await captureRender(devtools))!;
    emit('Debugger.scriptParsed', { scriptId: '0', url: `${SITE}/a.js` });
    emit('Debugger.scriptParsed', { scriptId: '1', url: `${SITE}/` });
    emit('Debugger.scriptParsed', { scriptId: '2', url: 'node:electron/js2c' });
    emit('CSS.styleSheetAdded', { header: { styleSheetId: 's', sourceURL: `${SITE}/a.css` } });
    const { coverage } = await capture.result(`${SITE}/`);
    expect(coverage!.js).toMatchObject([{ url: `${SITE}/a.js`, totalBytes: source.length, unusedBytes: 14 }]);
    expect(coverage!.css).toMatchObject([{ url: `${SITE}/a.css`, totalBytes: 7, unusedBytes: 3 }]);
  });

  it('gives up when the window never answers, and goes on without coverage when only that fails', async () => {
    expect(await captureRender(standIn({}, ['Network.enable']).devtools, 20)).toBeNull();
    const capture = await captureRender(standIn({}, ['Profiler.enable']).devtools, 20);
    const result = await capture!.result(`${SITE}/`);
    expect(result.assets).toEqual([]);
    expect(result).not.toHaveProperty('coverage');
  });
});

describe('texts, as Playwright writes them', () => {
  it('of an uncaught error', () => {
    expect(exceptionMessage({ text: 'Uncaught', exception: { type: 'string', value: 'plain' } })).toBe('plain');
    expect(exceptionMessage({ text: 'Uncaught SyntaxError: bad' })).toBe('bad');
  });

  it('of console arguments', () => {
    expect(argumentText({ type: 'undefined' })).toBe('undefined');
    expect(argumentText({ type: 'object', value: null })).toBe('null');
    expect(argumentText({ type: 'bigint', unserializableValue: '3n' })).toBe('3n');
    expect(argumentText({ type: 'object', description: 'Object', preview: { properties: [{ name: 'a', value: '1' }] } })).toBe('{a: 1}');
    expect(argumentText({ type: 'object', subtype: 'array', description: 'Array(2)', preview: { properties: [{ name: '0', value: '1' }, { name: '1', value: '2' }] } })).toBe('[1, 2]');
  });
});

describe('usedRanges', () => {
  it('lets a nested rule answer for itself', () => {
    expect(
      usedRanges([
        { startOffset: 0, endOffset: 100, used: true },
        { startOffset: 40, endOffset: 60, used: false },
        { startOffset: 200, endOffset: 210, used: false },
      ])
    ).toEqual([
      { start: 0, end: 40 },
      { start: 60, end: 100 },
    ]);
  });
});
