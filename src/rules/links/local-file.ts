import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * References that can only name a file on someone's own machine or network,
 * read from the raw attribute. A path such as `/home/` or `/Users/` is an
 * ordinary route on the site and is not one of them. A network (UNC) path has
 * to be read before URL parsing: the parser turns `\\host\share` into
 * `https://host/share`.
 */
const LOCAL_REFERENCES: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /^file:/i, reason: 'file: URL' },
  { pattern: /^[a-z]:[\\/]/i, reason: 'Windows drive path' },
  { pattern: /^\\\\[^\\]/, reason: 'Windows network (UNC) path' },
];

function localReason(raw: string): string | null {
  const value = raw.trim();
  return LOCAL_REFERENCES.find(({ pattern }) => pattern.test(value))?.reason ?? null;
}

/**
 * Rule: Check for file: URLs and local filesystem paths
 *
 * Links or resources pointing at `file:` URLs, Windows drive paths (`C:\...`)
 * or Windows network paths (`\\host\share`) work only on the author's own
 * machine or network, and indicate development artifacts left in production
 * markup.
 */
export const localFileRule = defineRule({
  id: 'links-local-file',
  name: 'No Local File References',
  description: 'Checks for file: URLs, Windows drive paths and Windows network (UNC) paths in href/src attributes',
  category: 'links',
  weight: 8,
  run: (context: AuditContext) => {
    const found: Array<{ element: string; href: string; reason: string }> = [];

    context.$('[href], [src]').each((_i, el) => {
      const node = context.$(el);
      const href = node.attr('href') || node.attr('src') || '';
      if (!href) return;
      const reason = localReason(href);
      if (!reason) return;
      const tag = (el as unknown as { tagName: string }).tagName || 'unknown';
      found.push({ element: tag, href, reason });
    });

    if (found.length > 0) {
      return fail(
        'links-local-file',
        `Found ${counted(found.length, 'local file reference')}`,
        {
          localFileCount: found.length,
          localFiles: found.slice(0, 10),
          recommendation:
            'Replace local file references with proper relative or absolute HTTP/HTTPS URLs',
        }
      );
    }

    return pass(
      'links-local-file',
      'No local file references found',
    );
  },
});
