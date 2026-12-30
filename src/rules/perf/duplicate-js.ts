import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';

const LIBRARIES = ['react-dom', 'react', 'jquery', 'lodash', 'moment', 'vue', 'angular'];

/** What a library's own file name may carry besides the name: a build, a format, an environment */
const BUILD_WORD =
  /^(?:min|slim|latest|core|full|prod|production|dev|development|debug|global|runtime|browser|bundle|bundled|pack|packed|umd|cjs|esm|es|module|common|legacy|compat|with|locales|all|js|git)$/;

/**
 * Library name from a script filename. Plugins and companions carry the
 * library's name too (jquery.blockUI, jquery-migrate, vue-router,
 * moment-timezone, react-dom) and are other code, so whatever follows the name
 * must be a version, a content hash or a word for the build.
 */
function libraryOf(src: string): string | null {
  const file = (src.split(/[?#]/)[0].split('/').pop() ?? '').toLowerCase().replace(/\.[mc]?js(?![a-z]).*$/, '');
  const library = LIBRARIES.find((name) => file === name || (file.startsWith(name) && /^[-._@\d]/.test(file.slice(name.length))));
  if (!library) return null;
  const rest = file.slice(library.length).split(/[-._@+]/).filter(Boolean);
  // jQuery has no build of that name: jquery_browser.js is a plugin that brings $.browser back
  if (library === 'jquery' && rest.includes('browser')) return null;
  const own = rest.every((part) => BUILD_WORD.test(part) || /^v?\d+(?:x|rc\d*|beta\d*|alpha\d*)?$/.test(part) || /^(?=.*\d)[a-f\d]{6,}$/.test(part));
  return own ? library : null;
}

/**
 * Rule: Same library loaded twice
 *
 * Two script tags for one library, or two versions of it, make the browser
 * download and parse the code twice.
 */
export const duplicateJsRule = defineRule({
  id: 'perf-duplicate-js',
  name: 'Duplicate JavaScript Libraries',
  description: 'Checks that a known library is not loaded from more than one script URL',
  category: 'perf',
  weight: 4,
  run: (context: AuditContext) => {
    const byLibrary = new Map<string, string[]>();

    context.$('script[src]').each((_, el) => {
      const src = context.$(el).attr('src') || '';
      const library = libraryOf(src);
      if (!library) return;
      const list = byLibrary.get(library) ?? [];
      if (!list.includes(src)) list.push(src);
      byLibrary.set(library, list);
    });

    const duplicates = [...byLibrary.entries()].filter(([, srcs]) => srcs.length > 1);
    if (duplicates.length === 0) {
      return pass('perf-duplicate-js', 'No known library is loaded more than once', {
        libraries: [...byLibrary.keys()],
      });
    }

    const summary = duplicates.map(([name, srcs]) => `${name} (${srcs.length})`).join(', ');
    return warn('perf-duplicate-js', `Library loaded more than once: ${summary}`, {
      duplicates: Object.fromEntries(duplicates),
      recommendation: 'Keep one script URL per library, and one version of it.',
    });
  },
});
