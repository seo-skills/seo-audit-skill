import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, warn, fail, readRuleOptions } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { certificateFor } from './tls-reading.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * When a certificate counts as about to expire: the time left is under a share
 * of its own lifetime, and under a number of days.
 *
 * A certificate that renews itself must never be flagged while its renewal is
 * on schedule, and one renewed by hand needs days, not hours, of notice. A
 * fixed number of days cannot do both, because lifetimes run from 6 days to
 * 398:
 *
 * | Lifetime                         | Renews with | Warns under | Fails under |
 * |----------------------------------|-------------|-------------|-------------|
 * | 398 days (bought, often by hand) | -           | 14 days     | 2 days      |
 * | 90 days (Let's Encrypt)          | 30 days     | 14 days     | 2 days      |
 * | 45 days                          | 15 days     | 7.5 days    | 1.5 days    |
 * | 30 days (some CDNs)              | 7 days      | 5 days      | 1 day       |
 * | 14 days (some CDNs)              | 3 days      | 2.3 days    | 11 hours    |
 * | 6 days (short-lived)             | 3 days      | 1 day       | 5 hours     |
 *
 * Let's Encrypt asks for renewal with a third of the lifetime left, and half
 * under 10 days (https://letsencrypt.org/docs/integration-guide/). The latest
 * published schedule we found is Cloudflare's 3 of 14 days, about a fifth
 * (https://developers.cloudflare.com/ssl/reference/certificate-validity-periods/).
 * Under a sixth, then, a renewal was missed. Under a thirtieth, little time is
 * left for a retry or for a person to notice.
 */
const WARN_SHARE = 1 / 6;
const FAIL_SHARE = 1 / 30;
const WARN_DAYS = 14;
const FAIL_DAYS = 2;

/** Alternative names kept in the details; a CDN's certificate can list hundreds */
const MAX_NAMES = 10;

/** A length of time in whole days, or in hours when it is under two days */
function duration(ms: number): string {
  const [count, unit] = ms >= 2 * DAY ? [Math.floor(ms / DAY), 'day'] : [Math.floor(ms / HOUR), 'hour'];
  if (count === 0) return 'less than an hour';
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/**
 * Rule: the certificate of the host that served the page is valid, and is not
 * about to expire.
 *
 * It reads the certificate itself (`context.tls`, one handshake per host). A
 * browser shows a full-page warning in place of the site from the minute the
 * certificate expires, and crawlers stop fetching it.
 */
export const sslExpiryRule = defineRule({
  id: 'security-ssl-expiry',
  name: 'SSL Certificate Health',
  description: "Checks that the site's TLS certificate is valid, trusted and not about to expire",
  category: 'security',
  weight: 8,
  options: {
    warn_days: {
      type: 'number',
      default: WARN_DAYS,
      min: 0,
      max: 398,
      description: 'Warn when fewer days than this are left, or a sixth of the certificate lifetime if that is less',
    },
    fail_days: {
      type: 'number',
      default: FAIL_DAYS,
      min: 0,
      max: 398,
      description: 'Fail when fewer days than this are left, or a thirtieth of the certificate lifetime if that is less',
    },
  },
  run: (context: AuditContext, options?: RuleOptionValues) => {
    const id = 'security-ssl-expiry';
    // The certificate is the one of the host that served the page
    if (!finalUrlOf(context).startsWith('https://')) {
      return fail(id, 'Page is served over HTTP; no SSL certificate in use', {
        isHttps: false,
        recommendation: 'Install an SSL certificate and serve the site over HTTPS',
      });
    }

    const certificate = certificateFor(id, context);
    if ('ruleId' in certificate) return certificate;

    const opts = readRuleOptions(sslExpiryRule, options);
    const { host, checkedAt, validFrom, validTo, altNames, untrusted } = certificate;
    const lifetime = validTo - validFrom;
    const left = validTo - checkedAt;
    const warnUnder = Math.min(lifetime * WARN_SHARE, (opts.warn_days as number) * DAY);
    const failUnder = Math.min(lifetime * FAIL_SHARE, (opts.fail_days as number) * DAY);

    const { organization, name } = certificate.issuer;
    const issuer = organization ?? name ?? 'an unnamed authority';
    const details = {
      isHttps: true,
      host,
      daysLeft: oneDecimal(left / DAY),
      expires: new Date(validTo).toISOString(),
      validFrom: new Date(validFrom).toISOString(),
      lifetimeDays: oneDecimal(lifetime / DAY),
      issuer: [organization, name].filter(Boolean).join(', ') || null,
      subject: certificate.subject,
      altNames: altNames.slice(0, MAX_NAMES),
      altNameCount: altNames.length,
      warnUnderDays: oneDecimal(warnUnder / DAY),
      failUnderDays: oneDecimal(failUnder / DAY),
      ...(untrusted && { untrusted }),
    };
    const which = `The certificate of ${host} (issued by ${issuer})`;

    if (left <= 0) {
      return fail(id, `${which} expired on ${day(validTo)}, ${duration(-left)} ago; browsers refuse the site`, {
        ...details,
        recommendation: 'Renew the certificate now and load the new one on every server that answers for this host',
      });
    }
    if (checkedAt < validFrom) {
      return fail(id, `${which} is not valid until ${day(validFrom)}; browsers refuse the site`, {
        ...details,
        recommendation: 'Serve a certificate that is already valid, or check the clock of the server that issued it',
      });
    }
    // Only a run that was told not to verify, or a stored crawl, gets here
    // with a page: any other fetch would have been refused
    if (untrusted) {
      return fail(id, `${which} is not trusted for this host (${untrusted}); browsers refuse the site`, {
        ...details,
        recommendation: 'Serve a certificate from a public authority that names this host, with its intermediate certificates',
      });
    }

    const remaining = `expires in ${duration(left)}, on ${day(validTo)}`;
    if (left < failUnder) {
      return fail(id, `${which} ${remaining}`, { ...details, recommendation: 'Renew the certificate now' });
    }
    if (left < warnUnder) {
      return warn(id, `${which} ${remaining}`, {
        ...details,
        recommendation: 'Renew the certificate; if it renews automatically, find out why the last renewal did not happen',
      });
    }
    return pass(id, `${which} ${remaining}`, details);
  },
});
