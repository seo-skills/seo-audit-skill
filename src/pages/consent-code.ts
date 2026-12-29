/**
 * What a script's text says of a cookie banner it can show.
 *
 * A banner is often drawn seconds after the page has loaded, or only for some
 * visitors, so the page a render read may not have it while a script of that
 * page does.
 */

/** Hosts consent services are loaded from */
export const CONSENT_SERVICES = [
  'cookieyes.com',
  'onetrust.com',
  'cookiebot.com',
  'cookie-script.com',
  'termly.io',
  'quantcast.com',
  'trustarc.com',
  'iubenda.com',
  'osano.com',
  'civiccomputing.com',
  'usercentrics.eu',
  'privacy-center.org',
  'consentmanager.net',
  'cookiehub.net',
  'cookieinformation.com',
  'cookiefirst.com',
  'axept.io',
  'efilli.com',
];

/** An address on one of them, also as a string in a string has it: `https:\/\/` */
const SERVICE_ADDRESS = new RegExp(`/\\\\?/(?:[\\w-]+\\.)*(${CONSENT_SERVICES.map((host) => host.replaceAll('.', '\\.')).join('|')})(?![\\w.-])`, 'i');
/** Not `gdpr_consent` or `gdprConsent`: ad and analytics libraries, the common tag manager among them, call the consent string so */
const BANNER_NAME = /cookies?[-_]?(?:consent|banner|notice|popup|modal|bar(?![a-z]))|gdpr(?:-consent|[-_]?(?:banner|notice|popup|modal|bar(?![a-z])))/gi;
/** A name longer than this is a sentence or an encoded blob */
const LONGEST_NAME = 80;

/**
 * The consent service or banner a script names, or undefined. A name counts
 * where code has one, right after a quote, a dot or a hash
 * (`"cookie-consent-panel"`, `#gdpr_banner`): not in a sentence, nor in the
 * address of an article about cookie banners.
 */
export function consentNamedIn(source: string): string | undefined {
  const service = SERVICE_ADDRESS.exec(source)?.[1];
  if (service) return service.toLowerCase();
  for (const { index, 0: found } of source.matchAll(BANNER_NAME)) {
    let start = index;
    while (start > 0 && index - start <= LONGEST_NAME && /[\w-]/.test(source[start - 1]!)) start--;
    if (start === 0 || !/["'`.#]/.test(source[start - 1]!)) continue;
    const rest = /^[\w-]*/.exec(source.slice(index + found.length, index + found.length + LONGEST_NAME))![0];
    const name = source.slice(start, index + found.length + rest.length);
    if (name.length <= LONGEST_NAME) return name;
  }
  return undefined;
}
