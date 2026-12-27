import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';
import { agree, counted } from '../count.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';

const ID = 'perf-source-maps';
const MAPPING = /sourceMappingURL\s*=\s*(\S+)/;
/** Script types a browser runs; any other `<script src>` is data */
const RUNS = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

/** A map as a message names it: one written into the file itself can be megabytes long */
const nameOf = (map: string): string => (map.startsWith('data:') ? 'a map inside the file' : map);

/** A script the site serves, not a widget of another company: only its own maps are the site's to remove */
function isOwn(url: URL, page: URL): boolean {
  return (registrableDomain(url.hostname) ?? url.hostname) === (registrableDomain(page.hostname) ?? page.hostname);
}

/**
 * Rule: Exposed source maps
 *
 * A sourceMappingURL comment or a SourceMap header points at a map anyone
 * can fetch. The map is not downloaded; the reference is enough.
 *
 * The comment is nearly always in an external file. A render has read those
 * already; without one they are not requested, and the page is not measured
 * rather than passed.
 */
export const sourceMapsRule = defineRule({
  id: ID,
  name: 'Exposed Source Maps',
  description: "Checks for sourceMappingURL comments in the site's scripts and a SourceMap response header",
  category: 'perf',
  weight: 2,
  run: (context: AuditContext) => {
    const found: string[] = [];
    const header = context.headers['sourcemap'] || context.headers['x-sourcemap'];
    if (header) found.push(`header ${header}`);

    const page = new URL(finalUrlOf(context));
    /** The site's own script files, and whether the render read each */
    const files = new Map<string, boolean>();
    context.$('script').each((_, el) => {
      const script = context.$(el);
      const match = (script.html() || '').match(MAPPING);
      if (match) found.push(nameOf(match[1]));
      const src = script.attr('src')?.trim();
      if (!src || !RUNS.test(script.attr('type')?.trim() ?? '')) return;
      try {
        const url = new URL(src, baseUrlOf(context));
        url.hash = '';
        if (/^https?:$/.test(url.protocol) && isOwn(url, page)) files.set(url.href, false);
      } catch {
        // Not a URL: no file to read
      }
    });

    for (const file of context.coverage?.js ?? []) {
      let url: URL;
      try {
        url = new URL(file.url);
      } catch {
        continue;
      }
      url.hash = '';
      if (!isOwn(url, page)) continue;
      files.set(url.href, true);
      if (file.sourceMap) found.push(`${nameOf(file.sourceMap)} (${url.pathname})`);
    }

    const unread = [...files].filter(([, read]) => !read).map(([url]) => url);
    const details = {
      found: found.slice(0, 5),
      filesRead: files.size - unread.length,
      ...(unread.length > 0 && { filesNotRead: unread.length }),
    };

    if (found.length > 0) {
      return warn(ID, `Source map reference exposed: ${found.slice(0, 3).join(', ')}`, {
        ...details,
        recommendation:
          'Stop publishing sourceMappingURL and the SourceMap header on production responses, or restrict the map files.',
      });
    }

    if (unread.length > 0) {
      const unreadFiles = `${counted(unread.length, 'script file')} of the site ${agree(unread.length, 'was', 'were')} not read`;
      return context.renderedHtml === undefined
        ? notMeasured(ID, `No source map reference in the page itself; ${unreadFiles}. Rerun with --render to read them`, details, 'needs-render')
        : notMeasured(ID, `No source map reference in what was read; ${unreadFiles}`, details, 'could-not-verify');
    }

    return pass(ID, "No source map reference in the page, its response headers or the site's scripts", details);
  },
});
