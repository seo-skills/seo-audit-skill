import type { AuditContext } from '../../types.js';
import { uninspectedRows } from '../../site/resources.js';
import { defineRule, pass, fail, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';

const MAX_LISTED = 20;

type Asset = NonNullable<AuditContext['assets']>[number];

/**
 * The looping requests of one resource together. A browser follows a loop some
 * twenty times before it gives up, and the capture may hold a row for each
 * step: rows that share an address, their own or one of their chain, are one loop.
 */
function loopsOf(rows: Asset[]): Array<{ first: Asset; addresses: Set<string>; chainLength: number }> {
  let loops: ReturnType<typeof loopsOf> = [];
  for (const row of rows) {
    const addresses = new Set([row.url, ...row.redirectChain.map((hop) => hop.url)]);
    const same = loops.filter((loop) => [...addresses].some((address) => loop.addresses.has(address)));
    const merged = {
      first: same[0]?.first ?? row,
      addresses: new Set([...same.flatMap((loop) => [...loop.addresses]), ...addresses]),
      chainLength: Math.max(row.redirectChain.length, ...same.map((loop) => loop.chainLength)),
    };
    loops = same.length === 0 ? [...loops, merged] : loops.flatMap((loop) => (loop === same[0] ? [merged] : same.includes(loop) ? [] : [loop]));
  }
  return loops;
}

export const resourceLoopRedirectRule = defineRule({
  id: 'redirect-resource-loop',
  name: 'No Resource Redirect Loops',
  description: 'Checks that page resources are not caught in redirect loops',
  category: 'redirect',
  weight: 12,
  requiresRender: true,
  run: (context: AuditContext) => {
    const assets = context.assets;

    if (!assets) {
      return renderRecordMissing(
        'redirect-resource-loop',
        context,
        'the files the page loads',
        'Rendered page assets not captured - run with --render to measure resource redirects'
      );
    }

    const looping = loopsOf(assets.filter((asset) => asset.redirectLoop));

    if (looping.length === 0) {
      const uninspected = uninspectedRows(context.resourceLedger);
      return pass('redirect-resource-loop', `No resource redirect loops detected${uninspected.suffix}`, {
        assetsChecked: assets.length,
        ...uninspected.details,
      });
    }

    return fail(
      'redirect-resource-loop',
      `${counted(looping.length, 'page resource')} ${agree(looping.length, 'is', 'are')} caught in a redirect loop and never ${agree(looping.length, 'resolves', 'resolve')}`,
      {
        loopCount: looping.length,
        assetsChecked: assets.length,
        resources: looping.slice(0, MAX_LISTED).map(({ first, addresses, chainLength }) => ({
          url: first.url,
          resourceType: first.resourceType,
          chainLength,
          ...(addresses.size > 1 && { addresses: [...addresses].slice(0, 10) }),
        })),
        recommendation: 'Fix the redirect target so the chain resolves to a final resource instead of looping',
      }
    );
  },
});
