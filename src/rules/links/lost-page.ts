import { isHomepageUrl } from '../content/page-kind.js';

/** Whether a section moved to a host of its own name: `/explore/` to `explore.example.com`, `/status` to `example-status.com` */
export function movedToOwnHost(url: string, finalUrl: string): boolean {
  const from = new URL(url);
  const to = new URL(finalUrl);
  const names = to.hostname.replace(/^www\./, '').split('.')[0]!;
  const steps = from.pathname.toLowerCase().split('/').filter(Boolean);
  return from.host !== to.host && steps.some((step) => step === names || names.split('-').includes(step));
}

/** Whether an inner address that redirects to a home page has probably lost its page */
export function endsAtHome({ url, finalUrl }: { url: string; finalUrl: string }): boolean {
  return isHomepageUrl(finalUrl) && !isHomepageUrl(url) && !movedToOwnHost(url, finalUrl);
}

/** Whether an address redirects to a section above it on the same site: `/blog/some-article` to `/blog` */
export function endsAtSection({ url, finalUrl }: { url: string; finalUrl: string }): boolean {
  const [from, to] = [new URL(url), new URL(finalUrl)];
  const host = ({ hostname }: URL) => hostname.replace(/^www\./, '');
  const section = `${to.pathname.replace(/\/+$/, '')}/`;
  return section !== '/' && host(from) === host(to) && from.pathname.replace(/\/+$/, '').startsWith(section);
}

/** What to say of a link that `endsAtSection` */
export const AT_SECTION_ADVICE = 'Where a link ends at the section above it, the page it named may be gone: see whether the section still says what you link to.';
