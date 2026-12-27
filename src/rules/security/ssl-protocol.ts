import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { certificateFor } from './tls-reading.js';
import { notToldFromLoopback } from '../loopback.js';

/** Browsers dropped TLS 1.0 and 1.1 in 2020, and RFC 8996 deprecates both */
const CURRENT = new Set(['TLSv1.2', 'TLSv1.3']);

/**
 * Rule: the connection to the host that served the page uses TLS 1.2 or later.
 *
 * It reads the version negotiated by the run's one handshake with the host
 * (`context.tls`), which is the newest both sides know. A server that offers
 * TLS 1.3 and still accepts 1.0 from an old client therefore passes. Node
 * itself refuses anything older than 1.2 unless started with
 * `--tls-min-v1.0`, so a site stuck on an old version usually cannot be
 * fetched at all.
 */
export const sslProtocolRule = defineRule({
  id: 'security-ssl-protocol',
  name: 'TLS Protocol Configuration',
  description: 'Checks that the site is served over TLS 1.2 or later',
  category: 'security',
  weight: 6,
  run: (context: AuditContext) => {
    const id = 'security-ssl-protocol';
    // The connection is the one that served the page, after redirects
    if (!finalUrlOf(context).startsWith('https://')) {
      const local = notToldFromLoopback(id, context, 'it cannot show which TLS version the live site is served over');
      if (local) return local;
      return notMeasured(
        id,
        'Page is served over HTTP, so there is no TLS version to check; security-https reports it',
        { isHttps: false, recommendation: 'Migrate to HTTPS to enable TLS protection' },
        'not-applicable'
      );
    }

    const certificate = certificateFor(id, context);
    if ('ruleId' in certificate) return certificate;

    const { host, protocol } = certificate;
    const details = { isHttps: true, host, protocol };
    if (!protocol) {
      return notMeasured(id, `The TLS version of ${host} could not be read`, details, 'could-not-verify');
    }
    const version = protocol.replace(/^TLSv1$/, 'TLSv1.0').replace('TLSv', 'TLS ');
    if (CURRENT.has(protocol)) return pass(id, `${host} is served over ${version}`, details);
    return fail(id, `${host} is served over ${version}, which browsers no longer accept`, {
      ...details,
      recommendation: 'Turn on TLS 1.2 and 1.3 on the server or CDN',
    });
  },
});
