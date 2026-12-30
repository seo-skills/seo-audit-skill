/**
 * Why a site's certificate was refused, with its date.
 *
 * `fetch` says a certificate was rejected and shows nothing of it. When a page
 * request fails that way the host's certificate is read once more, by one
 * handshake that sends no request, to say which one it is and when it expired.
 * A page is never fetched over a connection that did not verify.
 */
import { AuditError } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { failedUrlOf } from '../crawler/fetcher.js';
import { isTlsUnreadable, outsideItsDates, type TlsReading } from './tls.js';

/**
 * `error` as every entry point reports it: a certificate outside its dates is
 * named, with the dates in `details.certificate`; any other error comes back
 * unchanged.
 *
 * @param url - The start URL, for an error that does not carry the one that failed
 * @param read - Reads the certificate of an `https:` URL's host
 */
export async function explainCertificateError(error: unknown, url: string, read: (url: string) => Promise<TlsReading>): Promise<unknown> {
  const failedUrl = failedUrlOf(error) ?? url;
  if (classifyError(error).code !== 'tls' || !failedUrl.startsWith('https:')) return error;
  const reading = await read(failedUrl);
  const outside = isTlsUnreadable(reading) ? null : outsideItsDates(reading);
  if (isTlsUnreadable(reading) || !outside) return error;
  return new AuditError('tls', `${outside.message}. The site was not audited: browsers and crawlers refuse it too`, {
    cause: error,
    hint:
      outside.kind === 'expired'
        ? 'Renew the certificate, load the new one on every server or CDN that answers for this host, then rerun.'
        : 'Serve a certificate that is already valid, or check the clock of this machine, then rerun.',
    details: {
      certificate: {
        host: reading.host,
        problem: outside.kind,
        validFrom: new Date(reading.validFrom).toISOString(),
        expires: new Date(reading.validTo).toISOString(),
        issuer: [reading.issuer.organization, reading.issuer.name].filter(Boolean).join(', ') || null,
      },
    },
  });
}
