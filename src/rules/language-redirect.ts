/** A first path segment that names a language or a country: `en`, `en-US`, `zh-Hans`, `es-419` */
const LOCALE = /^[a-z]{2}(?:[-_](?:[a-z]{2}|[a-z]{4}|\d{3}))?$/i;

/**
 * Whether a redirect only put another language or country in place of the one
 * asked for: `/en-jp/shop` to `/en-eu/shop`. The site then answers by where the
 * visitor is, and the version asked for is not to be had from there.
 */
export function changesLanguage(from: string, to: string): boolean {
  try {
    const [asked, ended] = [new URL(from), new URL(to)];
    if (asked.host !== ended.host || asked.search !== ended.search) return false;
    const [[was = '', ...path], [is = '', ...rest]] = [asked, ended].map(({ pathname }) => pathname.split('/').filter(Boolean)) as [string[], string[]];
    return LOCALE.test(was) && LOCALE.test(is) && was.toLowerCase() !== is.toLowerCase() && path.join('/') === rest.join('/');
  } catch {
    return false;
  }
}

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

/** What a home page is called when its address names it */
const HOME_NAME = /^home(?:-?page)?$/i;

/**
 * Whether a home page redirected to its version for one country or language:
 * `/` to `/tr/en/`, `/us-en/home` or `/eu/?ir=1`. Where the visitor is decides
 * which one, so it is no new address for everybody.
 */
export function leadsToLocalHome(from: string, to: string): boolean {
  try {
    const [asked, ended] = [new URL(from), new URL(to)];
    if (asked.host !== ended.host || asked.pathname !== '/') return false;
    const steps = ended.pathname.split('/').filter(Boolean);
    if (HOME_NAME.test(steps.at(-1) ?? '')) steps.pop();
    return (steps.length === 1 || steps.length === 2) && steps.every((step) => LOCALE.test(step));
  } catch {
    return false;
  }
}
