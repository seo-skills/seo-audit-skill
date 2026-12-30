import { isHomepageUrl } from '../content/page-kind.js';

/** Whether a section moved to a host of its own name: `/explore/` to `explore.example.com`, `/status` to `example-status.com` */
function movedToOwnHost(url: string, finalUrl: string): boolean {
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
