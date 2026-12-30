/**
 * What each request of a followed redirect chain was answered.
 *
 * `fetch` follows redirects itself and tells only where they end. The first
 * answer of a URL that redirects is read on the way through the dispatcher
 * instead, so nobody has to ask that URL a second time for it.
 */
import { Dispatcher } from 'undici';

/** Told the status and headers of each answer, redirects included, in order */
export type OnAnswer = (status: number, headers: Headers) => void;

/** What of a request's answers is told on the way to `fetch` */
export interface AnswerWatch {
  onAnswer?: OnAnswer;
  /** Told the size of each piece of a body as it arrives, still compressed: `fetch` hands it on unpacked */
  onBody?: (bytes: number) => void;
}

export class HopWatcher extends Dispatcher {
  constructor(
    private readonly network: Dispatcher,
    private readonly told: AnswerWatch
  ) {
    super();
  }

  override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    return this.network.dispatch(options, watch(handler, this.told));
  }
}

/**
 * The handler `fetch` gave, told everything as before. Node's own undici
 * hands over one of two kinds (see `takesController` in `replay.ts`): a
 * proxy keeps whichever it is, and what it lacks stays missing.
 */
function watch(handler: Dispatcher.DispatchHandler, { onAnswer, onBody }: AnswerWatch): Dispatcher.DispatchHandler {
  const tell = (status: number, headers: Headers): void => {
    // An informational answer (103 Early Hints) comes before the real one
    if (status >= 200) onAnswer?.(status, headers);
  };
  return new Proxy(handler, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      if (name === 'onHeaders') {
        return (status: number, raw: Array<Buffer | string>, ...rest: unknown[]) => {
          tell(status, fromRaw(raw));
          return value.call(target, status, raw, ...rest);
        };
      }
      if (name === 'onResponseStart') {
        return (controller: unknown, status: number, headers: Record<string, string | string[]>, ...rest: unknown[]) => {
          tell(status, fromRecord(headers));
          return value.call(target, controller, status, headers, ...rest);
        };
      }
      if (onBody && (name === 'onData' || name === 'onResponseData')) {
        return (...args: unknown[]) => {
          onBody((args[name === 'onData' ? 0 : 1] as Uint8Array).length);
          return value.apply(target, args);
        };
      }
      return value.bind(target);
    },
  });
}

function fromRaw(raw: Array<Buffer | string>): Headers {
  const headers = new Headers();
  for (let i = 0; i + 1 < raw.length; i += 2) add(headers, raw[i]!.toString('latin1'), raw[i + 1]!.toString('latin1'));
  return headers;
}

function fromRecord(record: Record<string, string | string[]>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(record)) for (const one of [value].flat()) add(headers, name, String(one));
  return headers;
}

/** What `fetch` itself would refuse is left out: the answer is `fetch`'s to judge */
function add(headers: Headers, name: string, value: string): void {
  try {
    headers.append(name, value);
  } catch {
    // Not a header name or value
  }
}
