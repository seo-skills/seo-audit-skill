import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { resolveHreflangOut } from '../crawl/site-page-utils.js';

const ID = 'i18n-hreflang-x-default-missing';

/**
 * Rule: hreflang set without x-default (advisory)
 *
 * A visitor whose language is in none of the alternates gets whichever version
 * the search engine picks. `x-default` names it (Google Search Central, "Tell
 * Google about localized versions of your page"); it is recommended, not
 * required. A set with one language besides the page's own is still a set.
 */
export const hreflangXDefaultMissingRule = defineRule({
  id: ID,
  name: 'Missing x-default Hreflang',
  description: 'Reports a page whose hreflang alternates name no x-default version',
  category: 'i18n',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    const codes = Object.keys(resolveHreflangOut(context)).map((code) => code.trim().toLowerCase());
    const languages = codes.filter((code) => code !== 'x-default');
    if (languages.length < 2) {
      return notMeasured(ID, 'The page names no language alternates, so it needs no x-default', { languages }, 'not-applicable');
    }
    if (codes.includes('x-default')) {
      return pass(ID, `x-default is set beside ${languages.length} language alternate(s)`, { languages });
    }
    return warn(ID, `${languages.length} language alternates (${languages.slice(0, 6).join(', ')}) and no x-default`, {
      languages,
      recommendation: 'Add <link rel="alternate" hreflang="x-default" href="..."> with the version for visitors whose language you do not offer.',
    });
  },
});
