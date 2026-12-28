/** A first path segment that names a language or a country: `en`, `en-US`, `zh-Hans`, `es-419` */
const LOCALE = /^[a-z]{2}(?:[-_](?:[a-z]{2}|[a-z]{4}|\d{3}))?$/i;

/**
 * Whether a redirect only put a language in front of the path: `/privacy/` to
 * `/en-US/privacy/`. The address without one is the site's way to send each
 * visitor to their own language, so where it led this visit is no new address.
 */
export function addsLanguage(from: string, to: string): boolean {
  try {
    const [asked, ended] = [new URL(from), new URL(to)];
    if (asked.host !== ended.host || asked.search !== ended.search) return false;
    const bare = (path: string) => path.split('/').filter(Boolean);
    const [language, ...rest] = bare(ended.pathname);
    const path = bare(asked.pathname);
    if (language === undefined || !LOCALE.test(language) || LOCALE.test(path[0] ?? '')) return false;
    return rest.join('/') === path.join('/');
  } catch {
    return false;
  }
}
