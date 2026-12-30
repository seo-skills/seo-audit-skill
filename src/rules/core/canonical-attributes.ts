import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { agree } from '../count.js';

const INVALID_ATTRIBUTES = ['hreflang', 'lang', 'media', 'type'];

const ALLOWED_ATTRIBUTES = ['rel', 'href'];

/** A site's own notes to its scripts, which frameworks write on every head tag; HTML gives them no meaning */
const isDataAttribute = (name: string): boolean => name.startsWith('data-');

export const canonicalAttributesRule = defineRule({
  id: 'core-canonical-attributes',
  name: 'Canonical Attributes',
  description: 'Checks that <link rel="canonical"> elements carry only rel and href attributes, data-* aside',
  category: 'core',
  weight: 7,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const canonicals = $('link[rel="canonical"]');
    if (canonicals.length === 0) {
      return pass(
        'core-canonical-attributes',
        'No canonical element present',
        { found: false }
      );
    }

    const invalid = new Set<string>();
    const superfluous = new Set<string>();
    let hasData = false;

    canonicals.each((_, el) => {
      const attribs = (el as { attribs?: Record<string, string> }).attribs ?? {};
      for (const name of Object.keys(attribs)) {
        const lower = name.toLowerCase();
        if (isDataAttribute(lower)) {
          hasData = true;
          continue;
        }
        if (ALLOWED_ATTRIBUTES.includes(lower)) continue;
        if (INVALID_ATTRIBUTES.includes(lower)) {
          invalid.add(lower);
        } else {
          superfluous.add(lower);
        }
      }
    });

    if (invalid.size > 0) {
      const invalidList = [...invalid].join(', ');
      return fail(
        'core-canonical-attributes',
        `Canonical element carries invalid ${agree(invalid.size, 'attribute', 'attributes')}: ${invalidList}`,
        {
          invalidAttributes: [...invalid],
          superfluousAttributes: [...superfluous],
          impact: 'These attributes change the canonical semantics and cause search engines to ignore the annotation',
          recommendation: 'Remove invalid attributes from the canonical element; use alternate annotations (e.g. hreflang links) where appropriate',
        }
      );
    }

    if (superfluous.size > 0) {
      const superfluousList = [...superfluous].join(', ');
      return warn(
        'core-canonical-attributes',
        `Canonical element carries superfluous ${agree(superfluous.size, 'attribute', 'attributes')}: ${superfluousList}`,
        {
          superfluousAttributes: [...superfluous],
          impact: 'Attributes other than rel and href are ignored on canonical elements',
          recommendation: 'Simplify the canonical element to only rel and href attributes',
        }
      );
    }

    return pass(
      'core-canonical-attributes',
      hasData ? 'Canonical element carries only rel and href, and data-* attributes, which change nothing' : 'Canonical element carries only rel and href attributes',
      { found: true }
    );
  },
});
