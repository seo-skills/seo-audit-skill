/**
 * Keeping a connection open after a HEAD.
 *
 * undici closes the connection after every HEAD, because a misbehaving server
 * may send a body with the answer. A crawl's link checks are HEADs, so each
 * one opened a new connection and TLS session: 1,755 of css-tricks.com's
 * recorded answers say `connection: close`, against none of its page fetches.
 * Here a HEAD leaves its connection open like a GET, until a host breaks one:
 * from then on that host's connections are closed after a HEAD, as before.
 */
import { Dispatcher } from 'undici';

/** By origin: `kept` once a HEAD left a connection open there, `closed` once one broke */
const origins = new Map<string, 'kept' | 'closed'>();
/** A dashboard or desktop process audits for weeks: the oldest are forgotten */
const MAX_ORIGINS = 5_000;

function remember(origin: string, state: 'kept' | 'closed'): void {
  origins.delete(origin);
  origins.set(origin, state);
  if (origins.size > MAX_ORIGINS) origins.delete(origins.keys().next().value!);
}

/** What a request fails with when the connection it was given had been closed, or still held another answer's body */
function isBrokenConnection(error: unknown): boolean {
  const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
  const reason = String(cause?.code ?? code ?? '');
  return reason === 'UND_ERR_SOCKET' || reason === 'ECONNRESET' || reason === 'EPIPE' || reason.startsWith('HPE_');
}

/** Go back to closing after a HEAD at `origin`, when `error` may come from a connection one left open */
export function closeAfterBreak(origin: string, error: unknown): void {
  if (origins.get(origin) === 'kept' && isBrokenConnection(error)) remember(origin, 'closed');
}

/** One request, its redirects included, on connections that outlive a HEAD */
export class KeptConnections extends Dispatcher {
  private hops = 0;
  private origin = '';
  /** Whether the last hop could be given a connection a HEAD left open */
  private shared = false;

  constructor(private readonly network: Dispatcher) {
    super();
  }

  override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    this.hops++;
    this.origin = String(options.origin);
    const state = origins.get(this.origin);
    this.shared = state === 'kept';
    if (options.method !== 'HEAD' || state === 'closed') return this.network.dispatch(options, handler);
    if (!state) remember(this.origin, 'kept');
    return this.network.dispatch({ ...options, reset: false }, handler);
  }

  /**
   * Whether the failed request is to be sent once more, on a new connection.
   * Not after a redirect: what the first hops answered was already told.
   */
  mayAskAgain(error: unknown): boolean {
    closeAfterBreak(this.origin, error);
    return this.shared && this.hops === 1 && isBrokenConnection(error);
  }
}
