/**
 * What the CLI's render learns from Playwright, read in the desktop app's own
 * render window over the DevTools protocol: script errors and console
 * messages, failed requests, a row per subresource with its headers, sizes
 * and redirects, the totals of every request, and how much of each script and
 * stylesheet the page used.
 *
 * What is kept of it is decided in `src/render/capture.ts`,
 * `src/render/coverage.ts` and `src/crawler/network-ledger.ts`, which the
 * CLI's render shares. This file only turns protocol events into their calls,
 * the way Playwright's Chromium driver turns them into its own events.
 * Kept free of Electron at run time, so a unit test can drive it.
 */
import type { Debugger } from 'electron';
import {
  NetworkLedger,
  annotateAssets,
  type DataReceived,
  type LoadingFailed,
  type LoadingFinished,
  type RequestWillBeSent,
  type ResponseReceived,
} from '@core/crawler/network-ledger.js';
import type { PlaywrightFetchResult } from '@core/crawler/playwright-fetcher.js';
import { DiagnosticsLog, MAX_ASSETS, assetRow, originOfFrame, type RefusalOf } from '@core/render/capture.js';
import { cssUsage, jsUsage, type CodeCoverage } from '@core/render/coverage.js';
import type { PendingRequest } from '@core/render/time-limit.js';
import type { AssetInfo } from '@core/types.js';

/** The part of `webContents.debugger` this uses */
export type CaptureDebugger = Pick<Debugger, 'attach' | 'isAttached' | 'sendCommand'> & {
  // biome-ignore lint/suspicious/noExplicitAny: each protocol event has its own shape
  on(event: 'message', listener: (event: unknown, method: string, params: any, sessionId?: string) => void): unknown;
};

/** What a render returns besides the page: the fields the auditor treats as "not captured" when absent */
export type Captured = Pick<PlaywrightFetchResult, 'diagnostics' | 'assets' | 'resourceLedger' | 'coverage'>;

/**
 * How long starting may take. Every call answers within milliseconds; one
 * that never does must not hold the render.
 */
const START_LIMIT_MS = 5000;

/** Attach to every worker, and hold it until it is resumed */
const WORKERS_WAIT = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe', exclude: true }, {}] };

interface RemoteObject {
  type: string;
  subtype?: string;
  value?: unknown;
  unserializableValue?: string;
  description?: string;
  objectId?: string;
  preview?: { properties: Array<{ name: string; value?: string }> };
}

/** A console argument as text, as Playwright writes it */
export function argumentText(arg: RemoteObject): string {
  if (arg.type === 'undefined') return 'undefined';
  if ('value' in arg) return String(arg.value);
  if (arg.unserializableValue) return arg.unserializableValue;
  const properties = arg.preview?.properties;
  if (arg.description === 'Object' && properties) return `{${properties.map((p) => `${p.name}: ${p.value}`).join(', ')}}`;
  if (arg.subtype === 'array' && properties) return `[${properties.map((p) => p.value).join(', ')}]`;
  return arg.description ?? arg.type;
}

interface ExceptionDetails {
  text: string;
  exception?: RemoteObject;
}

/** An uncaught exception's message, without its name and stack: Playwright's `error.message` */
export function exceptionMessage({ text, exception }: ExceptionDetails): string {
  const full = exception ? exception.description || String(exception.value) : text;
  const lines = full.split('\n');
  const stackAt = lines.findIndex((line) => line.startsWith('    at'));
  const named = (stackAt === -1 ? lines : lines.slice(0, stackAt)).join('\n');
  const colon = named.indexOf(':');
  return colon !== -1 && colon + 2 <= named.length ? named.slice(colon + 2) : named;
}

/** The parts of a response the rows read */
interface Answer {
  status: number;
  headers: Record<string, string>;
}

interface TrackedRequest {
  url: string;
  resourceType: string;
  method: string;
  /** Set once it was redirected or answered */
  statusCode: number;
  /** The request this one was redirected from */
  from?: TrackedRequest;
  /** The browser's own icon request, which Playwright reports nothing of */
  favicon: boolean;
  /** Origin of the embedded frame whose document asked for it */
  frameOrigin?: string;
  /** The frame that asked, and its place among the requests: see `DiagnosticsLog.settle` */
  frame?: string;
  order: number;
}

export interface RenderCapture {
  /** Everything seen until now. Ends the coverage, so call it once, after the last reading of the page. */
  result(pageUrl: string): Promise<Captured>;
  /** The requests not answered yet: what a page that never finished loading was waiting for */
  pending(): PendingRequest[];
}

/**
 * Start recording. Must run before navigation, on a window that has a page.
 *
 * Returns null when it could not start; the render then carries none of this,
 * and the rules that read it say so.
 *
 * @param refusalOf - Why the render's guard opened no connection for a URL
 *   (`net/render-guard.ts`); left out when the window connects by itself
 */
export async function captureRender(devtools: CaptureDebugger, limitMs = START_LIMIT_MS, refusalOf?: RefusalOf): Promise<RenderCapture | null> {
  const send = <T = unknown>(method: string, params?: object, sessionId?: string): Promise<T> =>
    devtools.sendCommand(method, params, sessionId) as Promise<T>;
  const attempt = <T = unknown>(method: string, params?: object, sessionId?: string): Promise<T | undefined> =>
    send<T>(method, params, sessionId).catch(() => undefined);

  const log = new DiagnosticsLog(refusalOf);
  const ledger = new NetworkLedger();
  const assets: AssetInfo[] = [];
  let droppedRows = 0;
  const requests = new Map<string, TrackedRequest>();
  let requestCount = 0;
  const workers = new Set<string>();
  let ownContext: string | undefined;
  let mainFrame: string | undefined;
  const scripts = new Map<string, Promise<string | undefined>>();
  const styles = new Map<string, { url: string; text: Promise<string | undefined> }>();

  /**
   * The page, and each frame of another site and each worker, which Chromium
   * runs as targets of their own. A worker waits until it is listened to, as
   * Playwright has both wait. A frame cannot: in Electron one that is made to
   * wait never loads, and the page waits for it. It is attached to as it
   * appears instead (`Target.targetCreated`): what it logged by then is sent
   * again, and a request it had already started is missed.
   */
  const listen = async (sessionId?: string): Promise<void> => {
    await Promise.all([
      // Nothing here reads a body: keep none, or a heavy page is held twice
      send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, sessionId),
      send('Runtime.enable', {}, sessionId),
      // Workers have no Log domain, and what theirs would say is the page's too
      ...(sessionId && workers.has(sessionId) ? [] : [send('Log.enable', {}, sessionId)]),
      send('Target.setAutoAttach', WORKERS_WAIT, sessionId),
    ]);
  };

  const onRequest = (event: RequestWillBeSent & { frameId?: string; initiator?: { type: string }; documentURL?: string; redirectResponse?: Answer; request: { url: string; method: string } }) => {
    // A failed preflight fails the request it guarded, which is reported
    if (event.request.url.startsWith('data:') || event.initiator?.type === 'preflight') return;
    const from = event.redirectResponse ? requests.get(event.requestId) : undefined;
    // A hop is a row too, as Playwright reports it: a loop never has a last
    // answer, so its hops are all there is to see of it
    if (from) onAnswer(from, event.redirectResponse!);
    // A frame's own document is asked for by what is around it
    const embedded = event.type !== 'Document' && mainFrame !== undefined && event.frameId !== undefined && event.frameId !== mainFrame;
    const frameOrigin = embedded ? originOfFrame(event.documentURL) : undefined;
    requests.set(event.requestId, {
      url: event.request.url,
      resourceType: (event.type ?? 'Other').toLowerCase(),
      method: event.request.method,
      statusCode: 0,
      ...(from && { from }),
      favicon: event.request.url.endsWith('/favicon.ico') || from?.favicon === true,
      ...(event.frameId && { frame: event.frameId }),
      ...(frameOrigin && { frameOrigin }),
      order: requestCount++,
    });
  };

  const onAnswer = (request: TrackedRequest, { status, headers }: Answer) => {
    request.statusCode = status;
    if (request.favicon) return;
    log.response(request, status);
    if (request.resourceType === 'document') return;
    if (assets.length >= MAX_ASSETS) {
      droppedRows++;
      return;
    }
    const hops = function* () {
      for (let hop = request.from; hop; hop = hop.from) yield hop;
    };
    assets.push(
      assetRow({ url: request.url, resourceType: request.resourceType, statusCode: status, headers }, request.url, hops())
    );
  };

  // biome-ignore lint/suspicious/noExplicitAny: each protocol event has its own shape, cast where it is read
  const onMessage = (method: string, params: any, sessionId = ''): void => {
    const page = sessionId === '';
    switch (method) {
      case 'Network.requestWillBeSent':
        // The totals are the page's own, as in the CLI's render
        if (page) ledger.requestWillBeSent(params as RequestWillBeSent);
        return onRequest(params);
      case 'Network.responseReceived':
        if (page) ledger.responseReceived(params as ResponseReceived);
        // Asked for by the page and answered in its own target: a worker's script
        if (requests.has(params.requestId)) onAnswer(requests.get(params.requestId)!, params.response);
        return;
      case 'Network.dataReceived':
        return page ? ledger.dataReceived(params as DataReceived) : undefined;
      case 'Network.loadingFinished':
        if (page) ledger.loadingFinished(params as LoadingFinished);
        requests.delete(params.requestId);
        return;
      case 'Network.loadingFailed': {
        if (page) ledger.loadingFailed(params as LoadingFailed);
        const request = requests.get(params.requestId);
        requests.delete(params.requestId);
        if (request && !request.favicon) log.requestFailed(request, params.errorText || params.blockedReason || '');
        return;
      }
      case 'Page.frameDetached':
        // 'swap': the frame moved to a process of its own and is still in the page
        if (params.reason !== 'swap') log.frameRemoved(params.frameId);
        return;
      case 'Runtime.exceptionThrown':
        return log.pageError(exceptionMessage(params.exceptionDetails));
      case 'Runtime.consoleAPICalled': {
        const text = (params.args as RemoteObject[]).map(argumentText).join(' ');
        // Electron's advice to the app's developer, which an unpackaged app prints into the page
        if (text.includes('Electron Security Warning')) return;
        const at = params.stackTrace?.callFrames[0];
        return log.consoleMessage(params.type, text, { url: at?.url, lineNumber: at?.lineNumber ?? 0 });
      }
      case 'Log.entryAdded': {
        const { source, level, text, url, lineNumber } = params.entry;
        if (source !== 'worker') log.consoleMessage(level, text, { url, lineNumber: lineNumber ?? 0 });
        return;
      }
      case 'Target.targetCreated': {
        const { type, targetId, browserContextId } = params.targetInfo;
        // Every window's targets are announced; a render has a session of its own
        if (type === 'iframe' && browserContextId === ownContext) void attempt('Target.attachToTarget', { targetId, flatten: true });
        return;
      }
      case 'Target.attachedToTarget': {
        const child: string = params.sessionId;
        const { type } = params.targetInfo;
        if (type !== 'iframe' && type !== 'worker') {
          // Detaching resumes it
          void attempt('Target.detachFromTarget', { sessionId: child });
          return;
        }
        if (type === 'worker') workers.add(child);
        void listen(child).catch(() => {});
        void attempt('Runtime.runIfWaitingForDebugger', {}, child);
        return;
      }
      case 'Debugger.scriptParsed':
        // Electron runs its own preload code in the page, under node: URLs
        if (page && params.url && !params.url.startsWith('node:')) {
          scripts.set(
            params.scriptId,
            attempt<{ scriptSource: string }>('Debugger.getScriptSource', { scriptId: params.scriptId }).then((r) => r?.scriptSource)
          );
        }
        return;
      case 'Debugger.paused':
        if (page) void attempt('Debugger.resume');
        return;
      case 'CSS.styleSheetAdded': {
        const { styleSheetId, sourceURL } = params.header;
        if (page && sourceURL) {
          styles.set(styleSheetId, {
            url: sourceURL,
            text: attempt<{ text: string }>('CSS.getStyleSheetText', { styleSheetId }).then((r) => r?.text),
          });
        }
        return;
      }
    }
  };

  const start = async (): Promise<boolean> => {
    if (!devtools.isAttached()) devtools.attach('1.3');
    devtools.on('message', (_event, method, params, sessionId) => onMessage(method, params, sessionId));
    await listen();
    const { targetInfo } = await send<{ targetInfo: { targetId?: string; browserContextId?: string } }>('Target.getTargetInfo');
    ownContext = targetInfo.browserContextId;
    // A page's target is named after its main frame
    mainFrame = targetInfo.targetId;
    await send('Target.setDiscoverTargets', { discover: true });
    return true;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), limitMs);
  });
  const started = await Promise.race([start().catch(() => false), expired]);
  if (!started) {
    clearTimeout(timer);
    return null;
  }
  const covering = await Promise.race([startCoverage(send).catch(() => false), expired]);
  clearTimeout(timer);

  return {
    async result(pageUrl) {
      const coverage = covering ? await readCoverage(send, scripts, styles, pageUrl).catch(() => undefined) : undefined;
      log.settle();
      // Responses still arrive until the window closes: read all of it at one moment
      const rows = assets.slice();
      const { ledger: resourceLedger, byUrl } = ledger.result(rows.length, droppedRows, (one) => refusalOf?.(one)?.kind === 'private-address');
      annotateAssets(rows, byUrl);
      return { diagnostics: structuredClone(log.diagnostics), assets: rows, resourceLedger, ...(coverage && { coverage }) };
    },
    pending: () => [...requests.values()].filter((one) => !one.favicon).map(({ url, resourceType }) => ({ url, resourceType })),
  };
}

type Send = <T = unknown>(method: string, params?: object) => Promise<T>;

async function startCoverage(send: Send): Promise<boolean> {
  await Promise.all([
    send('Profiler.enable'),
    send('Profiler.startPreciseCoverage', { callCount: true, detailed: true }),
    send('Debugger.enable'),
    // A `debugger` statement in the page would stop it
    send('Debugger.setSkipAllPauses', { skip: true }),
    send('DOM.enable'),
    send('CSS.enable'),
    send('CSS.startRuleUsageTracking'),
  ]);
  return true;
}

interface ScriptCoverage {
  scriptId: string;
  url: string;
  functions: Array<{ ranges: Array<{ startOffset: number; endOffset: number; count: number }> }>;
}
interface RuleUsage {
  styleSheetId: string;
  startOffset: number;
  endOffset: number;
  used: boolean;
}

async function readCoverage(
  send: Send,
  scripts: Map<string, Promise<string | undefined>>,
  styles: Map<string, { url: string; text: Promise<string | undefined> }>,
  pageUrl: string
): Promise<CodeCoverage> {
  const [js, css] = await Promise.all([
    send<{ result: ScriptCoverage[] }>('Profiler.takePreciseCoverage'),
    send<{ ruleUsage: RuleUsage[] }>('CSS.stopRuleUsageTracking'),
  ]);
  await Promise.all([send('Profiler.stopPreciseCoverage'), send('Profiler.disable'), send('Debugger.disable')]);

  const coverage: CodeCoverage = { js: [], css: [] };
  for (const { scriptId, url, functions } of js.result) {
    const source = await scripts.get(scriptId);
    if (source) coverage.js.push(...jsUsage(url, source, functions, pageUrl));
  }
  for (const [styleSheetId, { url, text: reading }] of styles) {
    const text = await reading;
    if (text === undefined) continue;
    const rules = css.ruleUsage.filter((rule) => rule.styleSheetId === styleSheetId);
    coverage.css.push(...cssUsage(url, text, usedRanges(rules), pageUrl));
  }
  return coverage;
}

/**
 * The parts of a stylesheet a rule on the page matched. A rule can sit inside
 * another (nesting), and its own answer is then the one that counts for it.
 */
export function usedRanges(rules: Array<Omit<RuleUsage, 'styleSheetId'>>): Array<{ start: number; end: number }> {
  const sorted = [...rules].sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const used: Array<{ start: number; end: number }> = [];
  const open: typeof sorted = [];
  let position = 0;
  const upTo = (offset: number): void => {
    const inner = open.at(-1);
    if (inner?.used && offset > position) used.push({ start: position, end: offset });
    position = Math.max(position, offset);
  };
  for (const rule of sorted) {
    while (open.length > 0 && open.at(-1)!.endOffset <= rule.startOffset) {
      upTo(open.at(-1)!.endOffset);
      open.pop();
    }
    upTo(rule.startOffset);
    open.push(rule);
  }
  while (open.length > 0) {
    upTo(open.at(-1)!.endOffset);
    open.pop();
  }
  return used;
}
