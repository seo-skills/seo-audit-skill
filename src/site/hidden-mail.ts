/**
 * Mail addresses Cloudflare hides.
 *
 * It writes each mail address of a page as a link to one address of the site,
 * `/cdn-cgi/l/email-protection`, and the script it adds to the page turns the
 * link back into `mailto:`. A program that asks for the address itself gets a
 * 404, which no visitor sees.
 */
import type { AuditContext } from '../types.js';

/** Whether a link's address, without its fragment, stands for a hidden mail address: no page of the site */
export function isHiddenMailUrl(url: string): boolean {
  return /^https?:\/\/[^/]+\/cdn-cgi\/l\/email-protection$/.test(url);
}

/** Whether the page carries the script that restores such links. A copy of a page without it keeps links that lead nowhere */
export function restoresHiddenMail($: AuditContext['$']): boolean {
  return $('script[src*="/email-decode"]').length > 0;
}
