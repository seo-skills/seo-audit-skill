/**
 * What the window that asks for consent to cookies is called. A script adds it
 * to the page, and it is none of the page's content.
 */

/** The ids and classes the consent services document for the root of their window, or write on it */
const SERVICE_WINDOWS = [
  'onetrust',
  '(?:cybot)?cookiebot',
  'cky-(?:consent|modal|overlay)',
  'didomi-(?:host|popup|notice|consent)',
  'iubenda-cs-',
  'qc-cmp2?-',
  'truste[-_](?:consent|overlay|box)',
  'osano-cm-(?:window|dialog|widget)',
  'termly-code-snippet-support',
  't-consentprompt',
  'axeptio_',
  'usercentrics-(?:root|cmp)',
  'efilli-layout',
  'cmplz-cookiebanner',
  'moove_gdpr_cookie',
  'sp_message_container',
  'cookie-law-info',
  'borlabscookie',
  'ch2-(?:container|dialog)',
  'cookiescript_injected',
  'cookiefirst-root',
  'coioverlay',
  'fc-consent-root',
  'cmp(?:box|wrapper)',
  'klaro$',
  'cc-(?:window|banner|main)$',
];

const CONSENT_WINDOW = new RegExp(
  [
    `^(?:${SERVICE_WINDOWS.join('|')})`,
    // What sites call their own
    '(?:cookie|consent)s?[-_]?(?:(?:policy|law)[-_]?)?(?:banner|bar|pop-?up|notice|modal|dialog|consent|preferences)',
    '(?:gdpr|kvkk|privacy)[-_]?(?:banner|pop-?up|modal|dialog|bar(?![a-z]))',
    'cerez[-_]?(?:uyari|bildirim|banner|pop-?up|modal|bar(?![a-z]))',
  ].join('|'),
  'i'
);

/** Whether an id or one class names the consent window */
export const namesConsentWindow = (name: string): boolean => CONSENT_WINDOW.test(name);

/** What such a window speaks of, in any language a site is likely to be in */
export const SPEAKS_OF_CONSENT = /cookie|consent|gdpr|kvkk|[çc]erez|куки|クッキー/i;
