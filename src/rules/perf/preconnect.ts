import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { drawnSize } from '../images/css-box.js';
import { firstScreenImages, isSmall } from '../images/first-screen.js';

/**
 * Known critical third-party origins that benefit from preconnect
 */
const CRITICAL_ORIGINS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.google-analytics.com',
  'www.googletagmanager.com',
  'connect.facebook.net',
  'platform.twitter.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'unpkg.com',
  'ajax.googleapis.com',
];

interface PreconnectAnalysis {
  preconnects: string[];
  dnsPrefetches: string[];
  thirdPartyOrigins: string[];
  missingPreconnects: string[];
}

/**
 * The origin a URL on the page connects to, a scheme-relative
 * `//cdn.example.com` included
 */
function extractOrigin(url: string, pageUrl: string): string | null {
  try {
    const parsed = new URL(url, pageUrl);
    // data:, blob: and about: open no connection
    return /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** A script the parser does not wait for: `async`, `defer`, or a module, which is deferred */
const isLateScript = ($el: ReturnType<AuditContext['$']>): boolean =>
  $el.is('script') &&
  ($el.attr('async') !== undefined || $el.attr('defer') !== undefined || $el.attr('type')?.trim().toLowerCase() === 'module');

/**
 * The images the first view waits for: likely on the first screen, and larger
 * than an icon. A sign-in button's 24-pixel logo in the footer is no reason to
 * open a connection before the page's own files.
 */
function firstViewImages($: AuditContext['$']): Set<unknown> {
  return new Set([...firstScreenImages($)].filter((el) => !(['laptop', 'phone'] as const).every((view) => isSmall(drawnSize($, el, view)))));
}

/**
 * Analyze preconnect hints on the page
 */
function analyzePreconnects($: AuditContext['$'], pageUrl: string): PreconnectAnalysis {
  const preconnects: string[] = [];
  const dnsPrefetches: string[] = [];
  const thirdPartyOrigins = new Set<string>();
  // Origins of anything but an async, deferred or module script, or an image
  // the first view does not wait for
  const neededEarly = new Set<string>();

  // Get page origin for comparison
  let pageOrigin: string;
  try {
    pageOrigin = new URL(pageUrl).origin;
  } catch {
    pageOrigin = '';
  }

  // Collect existing preconnects
  $('link[rel="preconnect"]').each((_, el) => {
    const href = $(el).attr('href');
    if (href) {
      const origin = extractOrigin(href, pageUrl);
      if (origin && !preconnects.includes(origin)) preconnects.push(origin);
    }
  });

  // Collect existing dns-prefetch
  $('link[rel="dns-prefetch"]').each((_, el) => {
    const href = $(el).attr('href');
    if (href) {
      const origin = extractOrigin(href, pageUrl);
      if (origin && !dnsPrefetches.includes(origin)) dnsPrefetches.push(origin);
    }
  });

  // Find third-party origins from various resources
  const collectOrigins = (selector: string, attr: string, isEarly = (el: unknown): boolean => !isLateScript($(el as never))) => {
    $(selector).each((_, el) => {
      const url = $(el).attr(attr);
      if (url) {
        const origin = extractOrigin(url, pageUrl);
        if (origin && origin !== pageOrigin) {
          thirdPartyOrigins.add(origin);
          if (isEarly(el)) neededEarly.add(origin);
        }
      }
    });
  };

  // Scripts
  collectOrigins('script[src]', 'src');
  // Images
  let firstView: Set<unknown> | undefined;
  collectOrigins('img[src]', 'src', (el) => (firstView ??= firstViewImages($)).has(el));
  // Stylesheets
  collectOrigins('link[rel="stylesheet"]', 'href');
  // Iframes
  collectOrigins('iframe[src]', 'src');

  // Find missing preconnects for critical origins
  const existingHints = new Set([...preconnects, ...dnsPrefetches]);

  const missingPreconnects: string[] = [];
  for (const origin of thirdPartyOrigins) {
    // Check if it's a critical origin that should have preconnect. One that
    // serves only files the first view does not wait for is not: a connection
    // opened early for them competes with the files the first view needs
    // (web.dev, "Establish network connections early": only critical ones)
    if (!neededEarly.has(origin)) continue;
    const hostname = new URL(origin).hostname;
    const isCritical = CRITICAL_ORIGINS.some(
      (critical) => hostname === critical || hostname.endsWith(`.${critical}`)
    );

    if (isCritical && !existingHints.has(origin)) {
      missingPreconnects.push(origin);
    }
  }

  return {
    preconnects,
    dnsPrefetches,
    thirdPartyOrigins: Array.from(thirdPartyOrigins),
    missingPreconnects,
  };
}

/**
 * Rule: Check for preconnect hints to critical third-party origins
 *
 * Preconnect hints tell the browser to establish early connections
 * to third-party origins, reducing latency for critical resources.
 * Priority origins: fonts, analytics, CDNs, unless the page uses one only
 * for async or deferred scripts, or for images that are icons or further down
 */
export const preconnectRule = defineRule({
  id: 'perf-preconnect',
  name: 'Preconnect Hints',
  description: 'Checks that key third-party hosts, such as font, analytics and CDN origins, get a preconnect hint',
  category: 'perf',
  weight: 15,
  run: (context: AuditContext) => {
    const { $ } = context;
    // Third party means another origin than the one that served the page
    const analysis = analyzePreconnects($, finalUrlOf(context));

    const details = {
      preconnects: analysis.preconnects,
      dnsPrefetches: analysis.dnsPrefetches,
      thirdPartyOrigins: analysis.thirdPartyOrigins.slice(0, 10),
      missingPreconnects: analysis.missingPreconnects,
      criticalOrigins: CRITICAL_ORIGINS,
    };

    // No third-party resources
    if (analysis.thirdPartyOrigins.length === 0) {
      return pass('perf-preconnect', 'No third-party origins detected', details);
    }

    // Check for missing preconnects
    if (analysis.missingPreconnects.length > 0) {
      const missing = analysis.missingPreconnects.slice(0, 5);
      return warn(
        'perf-preconnect',
        `Missing preconnect for ${counted(analysis.missingPreconnects.length, 'critical origin')}: ${missing.join(', ')}`,
        details
      );
    }

    // All critical origins have preconnect/dns-prefetch
    const dnsOnly = analysis.dnsPrefetches.filter((origin) => !analysis.preconnects.includes(origin)).length;
    if (analysis.preconnects.length === 0 && dnsOnly > 0) {
      return pass(
        'perf-preconnect',
        `DNS prefetch hints configured (${counted(dnsOnly, 'origin')}), no preconnect; a preconnect also opens the connection`,
        details
      );
    }
    if (analysis.preconnects.length > 0) {
      return pass(
        'perf-preconnect',
        `Preconnect hints configured (${counted(analysis.preconnects.length, 'origin')})${dnsOnly > 0 ? `; ${dnsOnly} more with dns-prefetch only` : ''}`,
        details
      );
    }

    // No critical origins used, but has third-party resources
    return pass(
      'perf-preconnect',
      `${counted(analysis.thirdPartyOrigins.length, 'third-party origin')} detected (no critical origins requiring preconnect)`,
      details
    );
  },
});
