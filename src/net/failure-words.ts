/**
 * Why a request got no page, in words a reader can act on.
 *
 * `fetch` says "fetch failed" when no answer came and "terminated" when one
 * broke off, and puts the reason, if any, in the error's cause as a code.
 * Every place that prints or stores such a reason takes its sentence from
 * here. The code stays in the sentence, in brackets, for looking it up.
 */
import { findPrivateAddressError } from './address.js';
import { proxyFailure } from './proxy.js';

/** What Node, undici and OpenSSL put on an error, as far as it is read here */
interface Reason {
  code?: string;
  message?: string;
  hostname?: string;
  address?: string;
  port?: number;
}

/** The part of a failed answer that was read, and why the rest was not */
export type BodyProblem = 'cut-short' | 'not-unpacked' | 'stalled' | 'malformed';

/** An answer whose body could not be read to its end */
export class BodyReadError extends Error {
  constructor(
    readonly problem: BodyProblem,
    /** Bytes read before it broke off, unpacked when the answer was compressed */
    readonly received: number,
    /** The size its `Content-Length` promised; undefined without one, or when it counts packed bytes */
    readonly promised: number | undefined,
    cause: unknown
  ) {
    super(bodyWords(problem, received, promised, codeOf(cause)), { cause });
    this.name = 'BodyReadError';
  }
}

/** Codes of zlib, Brotli and Zstandard */
const UNPACK_CODE = /^(?:Z_|ZSTD_|BROTLI_|ERR_?_?BROTLI|ERR__ERROR_FORMAT)/;

const bytes = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'byte' : 'bytes'}`;

function bodyWords(problem: BodyProblem, received: number, promised: number | undefined, code: string): string {
  const named = code ? ` (${code})` : '';
  const amount = promised !== undefined ? `${received.toLocaleString('en-US')} of ${bytes(promised)} arrived` : `${bytes(received)} arrived`;
  switch (problem) {
    case 'not-unpacked':
      return `The compressed answer could not be unpacked: it is damaged, or not compressed the way its Content-Encoding header says${named}`;
    case 'stalled':
      return `The server stopped sending before the whole answer arrived: ${amount}${named}`;
    case 'malformed':
      return `The server sent an answer that breaks the rules of HTTP: ${amount}`;
    case 'cut-short':
      return `The connection closed before the whole answer arrived: ${amount}${named}`;
  }
}

/** The error a broken body read is reported as; `headers` are its answer's */
export function bodyReadError(error: unknown, received: number, headers: Headers): BodyReadError {
  const reason = reasonOf(error);
  const code = reason?.code ?? '';
  const problem: BodyProblem = UNPACK_CODE.test(code)
    ? 'not-unpacked'
    : code === 'UND_ERR_BODY_TIMEOUT'
      ? 'stalled'
      : isHttpParseError(reason) && !endedEarly(reason)
        ? 'malformed'
        : 'cut-short';
  const stated = headers.get('content-length');
  const promised = stated !== null && /^\d+$/.test(stated) && !headers.get('content-encoding') ? Number(stated) : undefined;
  return new BodyReadError(problem, received, promised, error);
}

/** The body error in `error`'s cause chain, when there is one */
export function findBodyReadError(error: unknown): BodyReadError | undefined {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    if (current instanceof BodyReadError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** The first error down the cause chain that carries a code; a refusal on every address of a name lists one for each */
function reasonOf(error: unknown): Reason | undefined {
  let last: Reason | undefined;
  for (let current = error, depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    const { errors } = current as { errors?: Reason[] };
    const reason = errors?.find((one) => one?.code !== undefined) ?? (current as Reason);
    if (typeof reason.code === 'string') return reason;
    last = reason;
    current = (current as { cause?: unknown }).cause;
  }
  return last;
}

/** The code that says why, from anywhere in an error's cause chain; '' without one */
export const codeOf = (error: unknown): string => reasonOf(error)?.code ?? '';

/** Whether the server did answer, with more response headers than are read */
export const isHeadersOverflow = (error: unknown): boolean => codeOf(error) === 'UND_ERR_HEADERS_OVERFLOW';

const isHttpParseError = (reason: Reason | undefined): boolean =>
  /^HPE_/.test(reason?.code ?? '') || /does not match the HTTP\/1\.1 protocol/.test(reason?.message ?? '');

/** The parser's word for a chunked answer whose connection closed before its last chunk */
const endedEarly = (reason: Reason | undefined): boolean => reason?.code === 'HPE_INVALID_EOF_STATE' || /Invalid EOF state/i.test(reason?.message ?? '');

const CERTIFICATES: Record<string, string> = {
  CERT_HAS_EXPIRED: "The site's HTTPS certificate has expired",
  CERT_NOT_YET_VALID: "The site's HTTPS certificate is not valid yet",
  CERT_REVOKED: "The site's HTTPS certificate was revoked",
  ERR_TLS_CERT_ALTNAME_INVALID: "The site's HTTPS certificate is for another host name",
  DEPTH_ZERO_SELF_SIGNED_CERT: "The site's HTTPS certificate is signed by the site itself, not by a known authority",
  SELF_SIGNED_CERT_IN_CHAIN: "The site's HTTPS certificate leads to an authority this machine does not know",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The site's HTTPS certificate cannot be checked: the server does not send the certificate that signed it",
  UNABLE_TO_GET_ISSUER_CERT: "The site's HTTPS certificate cannot be checked: the certificate that signed it is missing",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "The site's HTTPS certificate leads to an authority this machine does not know",
};

function sentenceFor(reason: Reason): string | undefined {
  const { code = '', message = '', hostname, address, port } = reason;
  const at = address ? ` at ${address.includes(':') ? `[${address}]` : address}${port ? `:${port}` : ''}` : '';
  switch (code) {
    case 'ENOTFOUND':
      return `The host name ${hostname ? `${hostname} ` : ''}could not be found: it has no DNS record`;
    case 'EAI_AGAIN':
      return `The host name ${hostname ? `${hostname} ` : ''}could not be looked up: the DNS server did not answer`;
    case 'ECONNREFUSED':
      return `Nothing accepts connections${at}: the connection was refused`;
    case 'ECONNRESET':
    case 'ECONNABORTED':
    case 'EPIPE':
    case 'UND_ERR_SOCKET':
      return 'The server closed the connection without answering';
    case 'EHOSTUNREACH':
    case 'EHOSTDOWN':
    case 'ENETUNREACH':
    case 'ENETDOWN':
      return `The network has no way to reach the server${at}`;
    case 'ETIMEDOUT':
    case 'UND_ERR_CONNECT_TIMEOUT':
      return `The server${at} did not accept a connection in time`;
    case 'UND_ERR_HEADERS_TIMEOUT':
      return 'The server accepted the connection and did not answer in time';
    case 'UND_ERR_HEADERS_OVERFLOW':
      return 'The server answered with more response headers than a browser accepts';
    case 'ERR_SSL_WRONG_VERSION_NUMBER':
      return 'The server does not speak HTTPS on that port';
    case 'ERR_INVALID_URL':
      return 'It redirects to an address that is not a valid URL';
  }
  if (CERTIFICATES[code]) return CERTIFICATES[code];
  if (/^(?:ERR_SSL|EPROTO)/.test(code)) return 'A secure connection could not be set up with the server';
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code)) return "The site's HTTPS certificate was rejected";
  if (isHttpParseError(reason)) return 'The server sent an answer that is not HTTP';
  if (message === 'bad port') return 'Requests to that port are refused: it belongs to another protocol, and browsers do not open it either';
  if (message === 'redirect count exceeded') return 'It redirects too many times';
  return undefined;
}

/**
 * Why a request failed, in one sentence without a full stop. An error made
 * by this program, and one nothing is known about, keeps its own message.
 */
export function requestFailureWords(error: unknown): string {
  const own = error instanceof Error ? error.message : String(error);
  const refused = findPrivateAddressError(error);
  if (refused) return refused.message;
  const body = findBodyReadError(error);
  if (body) return body.message;
  const proxy = proxyFailure(error instanceof Error ? error.cause : undefined);
  if (proxy) return proxy;
  const reason = reasonOf(error);
  const sentence = reason && sentenceFor(reason);
  if (sentence) return reason.code ? `${sentence} (${reason.code})` : sentence;
  if (own !== 'fetch failed' && own !== 'terminated') return own;
  return reason?.message && reason.message !== own ? `The request failed: ${reason.message}` : 'The request failed, and nothing says why';
}
