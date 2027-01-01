import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { optimizeIds, renderedGoogleTags, tagCode, tagIdsInData } from './google-tags.js';

const GTM_ID_PATTERN = /\bGTM-[A-Z0-9]+\b/g;

function collectGtmContainerIds($: AuditContext['$'], rendered: string[]): string[] {
  const ids = new Set<string>();

  $('script').each((_, script) => {
    const src = $(script).attr('src') ?? '';
    const inline = $(script).html() ?? '';

    for (const text of [src, inline]) {
      const matches = text.match(GTM_ID_PATTERN);
      if (matches) {
        for (const id of matches) {
          ids.add(id);
        }
      }
    }
  });

  for (const src of [...rendered, ...tagIdsInData($)]) for (const id of src.match(GTM_ID_PATTERN) ?? []) ids.add(id);

  const code = [tagCode($), ...rendered].join('\n');
  for (const id of optimizeIds(code)) ids.delete(id);

  return [...ids].sort();
}

export const duplicateGtmRule = defineRule({
  id: 'technical-duplicate-gtm',
  name: 'Multiple Google Tag Manager Containers',
  description:
    'Detects pages embedding more than one distinct Google Tag Manager container ID',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;

    if (!$) {
      return notMeasured(
        'technical-duplicate-gtm',
        'Page HTML was not collected; cannot scan for Tag Manager containers'
      );
    }

    const containerIds = collectGtmContainerIds($, renderedGoogleTags(context));

    if (containerIds.length > 1) {
      return warn(
        'technical-duplicate-gtm',
        `Page contains ${containerIds.length} distinct Google Tag Manager containers: ${containerIds.join(', ')}`,
        {
          containerIds,
          fix: 'Verify all containers are intentional; consolidate into a single container where possible',
        }
      );
    }

    return pass(
      'technical-duplicate-gtm',
      containerIds.length === 1
        ? `Page contains a single Google Tag Manager container: ${containerIds[0]}`
        : 'No Google Tag Manager containers found',
      { containerIds }
    );
  },
});
