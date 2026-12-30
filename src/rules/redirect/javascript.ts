import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { addressChanges } from './script-redirects.js';

/**
 * Rule: JavaScript Redirect Detection
 *
 * Checks for JavaScript-based redirects in inline scripts: an address changed as
 * the page loads, `<body onload="...">` included. One changed by a click or a form
 * is navigation, and one behind a condition that this address does not meet is another page's.
 * Search engines may not execute JavaScript, so JS redirects
 * can prevent proper crawling and indexing. Server-side 301
 * redirects are the recommended approach.
 */
export const javascriptRedirectRule = defineRule({
  id: 'redirect-javascript',
  name: 'No JavaScript Redirects',
  description: 'Checks for JavaScript-based redirects that search engines may not follow',
  category: 'redirect',
  weight: 12,
  run: (context: AuditContext) => {
    const { $ } = context;

    const inlineScripts: string[] = [];
    $('script:not([src])').each((_, el) => {
      const text = $(el).text();
      if (text.trim()) {
        inlineScripts.push(text);
      }
    });

    // `<body onload="go()">` redirects when one of the scripts says that `go` does
    const onload = ($('body').attr('onload') ?? '').trim();
    if (inlineScripts.length === 0 && onload === '') {
      return pass('redirect-javascript', 'No inline scripts found');
    }
    const code = onload === '' ? inlineScripts : [onload, ...inlineScripts.map((script) => `${script}\n;${onload}`)];

    const patterns = new Set<string>();
    let later = 0;
    for (const script of code) {
      const changes = addressChanges(script, finalUrlOf(context));
      for (const change of changes.onLoad) patterns.add(change);
      later += changes.later;
    }
    const uniquePatterns = [...patterns];

    if (uniquePatterns.length === 0) {
      return later === 0
        ? pass('redirect-javascript', 'No JavaScript redirects detected in inline scripts')
        : pass('redirect-javascript', 'Inline scripts change the address only when called on, by a click, a form, a #fragment or another address for example, not for a visit to this page', {
            onAction: later,
          });
    }

    return warn(
      'redirect-javascript',
      `JavaScript redirect detected (${counted(uniquePatterns.length, 'pattern')} found); search engines may not follow`,
      {
        matchedPatterns: uniquePatterns,
        inlineScriptCount: inlineScripts.length,
        ...(onload !== '' && { bodyOnload: onload.slice(0, 200) }),
      }
    );
  },
});
