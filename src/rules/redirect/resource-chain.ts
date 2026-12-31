import type { AssetInfo, AuditContext } from '../../types.js';
import { uninspectedRows } from '../../site/resources.js';
import { resourceRequests } from '../../site/resource-requests.js';
import { defineRule, pass, warn, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { leadsToAnotherSite } from '../eeat/page-elements.js';

const MAX_LISTED = 20;

/**
 * Tells the files whose address the HTML holds, or the site itself serves,
 * from those only a script or a style sheet asks another site for: the
 * cookie-sync pixels of an advertising tag are written nowhere on the site,
 * so there is no address on it to change.
 */
function writtenBySite(context: AuditContext): (asset: AssetInfo) => boolean {
  const base = baseUrlOf(context);
  const written = new Set<string>();
  for (const el of context.$('[src], link[href]').toArray()) {
    try {
      const url = new URL(context.$(el).attr('src') ?? context.$(el).attr('href') ?? '', base);
      url.hash = '';
      written.add(url.href);
    } catch {
      // Leads nowhere
    }
  }
  return (asset) => {
    const asked = asset.redirectChain[0]?.url ?? asset.url;
    return !leadsToAnotherSite(context, asked) || written.has(asked) || context.html.includes(asked);
  };
}

export const resourceChainRedirectRule = defineRule({
  id: 'redirect-resource-chain',
  name: 'No Resource Redirect Chains',
  description: 'Checks that page resources do not resolve through multi-hop redirect chains',
  category: 'redirect',
  weight: 8,
  requiresRender: true,
  run: (context: AuditContext) => {
    const assets = context.assets;

    if (!assets) {
      return renderRecordMissing(
        'redirect-resource-chain',
        context,
        'the files the page loads',
        'Rendered page assets not captured - run with --render to measure resource redirects'
      );
    }

    // Once per file: the browser has a row for each redirect on the way too
    const files = resourceRequests(assets).flatMap(({ loop, asset }) => (loop ? [] : [asset]));
    const singleHopCount = files.filter((asset) => asset.redirectChain.length === 1).length;
    const chained = files.filter((asset) => asset.redirectChain.length >= 2);

    if (chained.length === 0) {
      const uninspected = uninspectedRows(context.resourceLedger);
      return pass('redirect-resource-chain', `No multi-hop resource redirect chains detected${uninspected.suffix}`, {
        assetsChecked: assets.length,
        ...uninspected.details,
        singleHopRedirects: singleHopCount,
      });
    }

    const canChange = writtenBySite(context);
    const unwritten = chained.filter((asset) => !canChange(asset)).length;
    const own = chained.length - unwritten;
    const elsewhere = 'are on other sites and not in the HTML: a script or a style sheet asks for them. If it is yours, change the address there. If it is another company\'s, remove the tag if you do not need it, or load it after the page';

    return warn(
      'redirect-resource-chain',
      `${counted(chained.length, 'page resource')} ${agree(chained.length, 'resolves', 'resolve')} through redirect chains of 2 or more hops${
        unwritten === 0 ? '' : `, ${own === 0 ? '' : `${unwritten} of them `}on other sites and not named in the HTML`
      }`,
      {
        chainedCount: chained.length,
        assetsChecked: assets.length,
        singleHopRedirects: singleHopCount,
        ...(unwritten > 0 && { notInHtml: unwritten }),
        resources: chained.slice(0, MAX_LISTED).map((asset) => ({
          url: asset.url,
          resourceType: asset.resourceType,
          chainLength: asset.redirectChain.length,
          finalStatusCode: asset.statusCode,
          ...(!canChange(asset) && { notInHtml: true }),
        })),
        recommendation:
          own === 0
            ? `These files ${elsewhere}`
            : `Update the resource URLs to point directly at the final destination${unwritten > 0 ? `. The others ${elsewhere}` : ''}`,
      }
    );
  },
});
