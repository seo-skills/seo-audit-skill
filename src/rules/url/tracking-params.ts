import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { writtenSiteUrls } from './written-urls.js';
import { agree, counted } from '../count.js';

/**
 * Known tracking parameter names that should not appear in indexed URLs.
 * These create duplicate content if not handled with canonical tags.
 */
const TRACKING_PARAMS = new Set([
  // Google Analytics / Ads
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',

  // Google Ads
  'gclid',
  'gclsrc',
  'dclid',
  'wbraid',
  'gbraid',

  // Facebook / Meta
  'fbclid',
  'fb_action_ids',
  'fb_action_types',
  'fb_source',

  // Microsoft Ads
  'msclkid',

  // Mailchimp
  'mc_cid',
  'mc_eid',

  // HubSpot
  '_hsenc',
  '_hsmi',
  '__hstc',
  '__hsfp',
  'hsCtaTracking',

  // Other common trackers
  'ref',
  'affiliate_id',
  'zanpid',
  'spm',
]);

/** Whether a query parameter only says where a visit came from */
export function isTrackingParam(name: string): boolean {
  return TRACKING_PARAMS.has(name) || /^(?:utm_|_ga)/i.test(name);
}

/**
 * Rule: Check for tracking parameters in URL
 *
 * Tracking parameters create numerous URL variations pointing to the same
 * content. Without proper canonical tags, they fragment link equity and
 * waste crawl budget.
 */
export const trackingParamsRule = defineRule({
  id: 'url-tracking-params',
  name: 'Tracking Parameters in URL',
  description:
    'Checks for common tracking parameters (UTM, gclid, fbclid, etc.) that create duplicate URL variations',
  category: 'url',
  weight: 5,
  run: async (context: AuditContext) => {
    const { url } = context;
    const { linked } = writtenSiteUrls(context);

    // The site's own links, as written: a crawl requests every URL with its
    // tracking parameters dropped, so only the href still shows them
    const linkedWithTrackers: Array<{ url: string; parameters: string[] }> = [];
    for (const href of linked) {
      const parameters = trackersIn(href);
      if (parameters.length > 0) linkedWithTrackers.push({ url: href, parameters });
    }
    const linkedDetails =
      linkedWithTrackers.length > 0
        ? {
            linkedUrlsWithTrackingCount: linkedWithTrackers.length,
            linkedUrlsWithTracking: linkedWithTrackers.slice(0, MAX_LISTED),
          }
        : {};

    let foundTrackers: string[];
    try {
      new URL(url);
      foundTrackers = trackersIn(url);
    } catch {
      return pass('url-tracking-params', 'Could not parse URL', { url });
    }

    if (foundTrackers.length > 0) {
      return warn(
        'url-tracking-params',
        `URL contains ${counted(foundTrackers.length, 'tracking parameter')}: ${foundTrackers.join(', ')}`,
        {
          url,
          trackingParameters: foundTrackers,
          trackingParameterCount: foundTrackers.length,
          ...linkedDetails,
          fix: 'Use canonical tags to point to the clean URL without tracking parameters',
        }
      );
    }

    if (linkedWithTrackers.length > 0) {
      const names = [...new Set(linkedWithTrackers.flatMap((entry) => entry.parameters))];
      return warn(
        'url-tracking-params',
        `${counted(linkedWithTrackers.length, 'internal link')} ${agree(linkedWithTrackers.length, 'carries', 'carry')} tracking parameters: ${names.join(', ')}`,
        {
          url,
          trackingParameters: names,
          trackingParameterCount: names.length,
          ...linkedDetails,
          fix: 'Link to the clean URL; keep tracking parameters for links from outside the site',
        }
      );
    }

    return pass('url-tracking-params', 'No tracking parameters found in URL', { url, linkedUrlsChecked: linked.length });
  },
});

/** How many offending links to list in details */
const MAX_LISTED = 10;

/** The tracking parameter names in a URL's query string, as written */
function trackersIn(url: string): string[] {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const key of params.keys()) {
    if (TRACKING_PARAMS.has(key.toLowerCase()) && !found.includes(key)) found.push(key);
  }
  return found;
}
