/**
 * Which typed failure a thrown value is.
 *
 * Apart from `errors.ts` because it reads what the network and the browser
 * throw: those modules raise `AuditError` themselves, and could not if the
 * file that defines it needed them.
 */

import { isBrowserLaunchError } from '../render/time-limit.js';
import { findPrivateAddressError } from '../net/address.js';
import { proxyFailure } from '../net/proxy.js';
import { codeOf, findBodyReadError, requestFailureWords, type BodyProblem } from '../net/failure-words.js';
import { AuditAbortedError, AuditError, isAbortError } from './errors.js';

/** What to do about an answer that broke off: the site did answer, so "nothing answered" would send the reader the wrong way */
const BODY_HINTS: Record<BodyProblem, string> = {
  'cut-short': "The server, or a proxy in front of it, ended the answer early. Try again; if it stays, look at the server's log for this URL.",
  stalled: "The server, or a proxy in front of it, ended the answer early. Try again; if it stays, look at the server's log for this URL.",
  'not-unpacked': 'Check that the server compresses the page as its Content-Encoding header says, and does not send the header for a page it left uncompressed.',
  malformed: 'Check the server, or the proxy in front of it: browsers may refuse this answer too.',
};

/**
 * Classify any thrown value as an `AuditError` for display.
 *
 * Already-typed errors pass through. Everything else is matched on the shapes
 * Node, undici and Playwright actually produce.
 */
export function classifyError(error: unknown): AuditError {
  if (error instanceof AuditError) return error;

  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? (error.cause as { code?: string; message?: string } | undefined) : undefined;
  const causeCode = cause?.code ?? '';
  const text = `${message} ${causeCode}`;
  const words = requestFailureWords(error);
  /** Said before a message that is somebody else's; a sentence of our own needs no introduction */
  const introduced = (by: string) => (words === message ? `${by}: ${message}` : words);

  if (isAbortError(error)) return new AuditAbortedError();

  // A refusal by the network policy rides inside fetch's "fetch failed" as a
  // cause; name it, or it reads as an unreachable site.
  const refused = findPrivateAddressError(error);
  if (refused) {
    return new AuditError('private-address', refused.message, { cause: error });
  }

  const proxy = proxyFailure(error instanceof Error ? error.cause : undefined);
  if (proxy) {
    return new AuditError('unreachable', proxy, {
      cause: error,
      hint: 'HTTPS_PROXY or HTTP_PROXY sends requests through that proxy. Check its address and that it allows this site, or name the host in NO_PROXY to ask it directly.',
    });
  }

  // The answer started and broke off: the codes are those such errors always had
  const body = findBodyReadError(error);
  if (body) {
    const code = body.problem === 'cut-short' ? 'unreachable' : body.problem === 'stalled' ? 'timeout' : 'unknown';
    return new AuditError(code, words, { cause: error, hint: BODY_HINTS[body.problem] });
  }

  // `fetch` refuses the ports of other protocols (1, 25, 6000 …) without asking
  if (cause?.message === 'bad port') {
    return new AuditError('unreachable', words, { cause: error, hint: 'Serve the site on another port, such as 3000 or 8080, and audit that address.' });
  }

  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) {
    return new AuditError('dns', introduced('Could not resolve the hostname'), { cause: error });
  }
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_SOCKET/.test(causeCode)) {
    return new AuditError('unreachable', words, { cause: error });
  }
  if (/ERR_SSL|EPROTO/.test(causeCode)) {
    // No certificate was seen, so the one hint about certificates would name another reason
    return new AuditError('tls', words, { cause: error, hint: 'If the site is served without HTTPS, audit its http:// address.' });
  }
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(causeCode)) {
    return new AuditError('tls', words, { cause: error });
  }
  if (codeOf(error) === 'UND_ERR_CONNECT_TIMEOUT') {
    // The connection has a limit of its own, which --timeout does not move
    return new AuditError('timeout', introduced('The site did not respond in time'), {
      cause: error,
      hint: 'No connection to the server came about. Check your network, VPN or firewall, and whether the site blocks this address, then try again.',
    });
  }
  if (/TimeoutError|timed out|timeout|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT/i.test(text)) {
    return new AuditError('timeout', introduced('The site did not respond in time'), { cause: error });
  }
  if (isBrowserLaunchError(text)) {
    return new AuditError('playwright-missing', `The browser could not be started: ${message}`, { cause: error });
  }
  return new AuditError('unknown', words, { cause: error });
}
