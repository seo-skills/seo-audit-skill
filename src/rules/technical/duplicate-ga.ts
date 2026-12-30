import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { GA4_ID, renderedGoogleTags, tagCode, tagIdsInData } from './google-tags.js';

const GA_ID_PATTERN = new RegExp(String.raw`\bUA-\d+(?:-\d+)?\b|${GA4_ID}`, 'gu');
const TAG_MANAGER = /googletagmanager\.com\/(?:gtm\.js|ns\.html)|\bGTM-(?=[A-Z]*\d)[A-Z0-9]{4,}\b/;
/** The settings of a Firebase app name an Analytics property, which only its Analytics module reports to */
const FIREBASE_ID = /\\?["']?measurementId\\?["']?\s*:\s*\\?["'](G-[A-Z0-9]+)\\?["']/g;
const FIREBASE_ANALYTICS = /firebase-analytics|\bgetAnalytics\s*\(|\.analytics\s*\(/;

/** A comment that begins its line. One after code is left: `//` stands in addresses too */
const COMMENT = /^[ \t]*(?:\/\/.*$|\/\*[\s\S]*?\*\/)/gm;

function collectGaPropertyIds($: AuditContext['$'], rendered: string[]): string[] {
  const ids = new Set<string>();

  const firebaseAnalytics = $('script').toArray().some((el) => FIREBASE_ANALYTICS.test(`${el.attribs['src'] ?? ''}\n${$(el).html() ?? ''}`));

  $('script').each((_, script) => {
    // Structured data describes the page: `G-` there is part of a name
    if (/ld\+json/i.test(script.attribs['type'] ?? '')) return;
    const src = $(script).attr('src') ?? '';
    // An ID only a comment names measures nothing
    const html = ($(script).html() ?? '').replace(COMMENT, '');
    const inline = firebaseAnalytics ? html : html.replace(FIREBASE_ID, '');

    for (const text of [src, inline]) {
      const matches = text.match(GA_ID_PATTERN);
      if (matches) {
        for (const id of matches) {
          ids.add(id);
        }
      }
    }
  });

  for (const src of [...rendered, ...tagIdsInData($)]) for (const id of src.match(GA_ID_PATTERN) ?? []) ids.add(id);

  return [...ids].sort();
}

export const duplicateGaRule = defineRule({
  id: 'technical-duplicate-ga',
  name: 'Multiple Google Analytics Properties',
  description:
    'Detects pages embedding more than one distinct Google Analytics property ID (UA- or G-)',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;

    if (!$) {
      return notMeasured(
        'technical-duplicate-ga',
        'Page HTML was not collected; cannot scan for Analytics properties'
      );
    }

    const propertyIds = collectGaPropertyIds($, renderedGoogleTags(context));

    if (propertyIds.length > 1) {
      return warn(
        'technical-duplicate-ga',
        `Page contains ${propertyIds.length} distinct Google Analytics properties: ${propertyIds.join(', ')}`,
        {
          propertyIds,
          fix: 'Verify all properties are intentional; remove duplicate or legacy tracking codes where possible',
        }
      );
    }

    // A container holds its tags where the served page does not show them
    if (propertyIds.length === 0 && !context.rendered$ && TAG_MANAGER.test(tagCode($))) {
      return notMeasured(
        'technical-duplicate-ga',
        'The page loads Google Tag Manager, whose container may add Analytics properties: rerun with --render to see them',
        { propertyIds, tagManager: true },
        'needs-render'
      );
    }

    return pass(
      'technical-duplicate-ga',
      propertyIds.length === 1
        ? `Page contains a single Google Analytics property: ${propertyIds[0]}`
        : 'No Google Analytics properties found',
      { propertyIds }
    );
  },
});
