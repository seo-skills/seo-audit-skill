/**
 * What the window that asks for consent to cookies is called. A script adds it
 * to the page, and it is none of the page's content.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from './page-document.js';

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
  'fc-consent-root',
  'cc-window$',
];

/**
 * Ids of such roots that a site may as well give a class of its own: `cc-main`
 * is a column of text somewhere, `cmpbox` a box to compare products
 */
const SERVICE_IDS = /^(?:cc-+(?:main|banner)|cmp(?:box|wrapper)|klaro|coioverlay)$/i;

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

/** The id or the class that names an element a consent window */
export function consentWindowName({ attribs }: Element): string | undefined {
  const id = attribs['id'] ?? '';
  return SERVICE_IDS.test(id) ? id : [id, ...(attribs['class'] ?? '').split(/\s+/)].find((name) => CONSENT_WINDOW.test(name));
}

const NOT_TEXT = new Set(['script', 'style', 'noscript', 'template']);

function wordsIn(node: AnyNode): number {
  if (node.type === 'text') return node.data.split(/\s+/).filter(Boolean).length;
  if (!('children' in node) || ('name' in node && NOT_TEXT.has(node.name))) return 0;
  return node.children.reduce((words, child) => words + wordsIn(child), 0);
}

const wordsAround = oncePerDocument(() => new Map<AnyNode, number>());

/**
 * Whether an element is the window that asks about cookies: by its name, unless
 * it is the page's content all the same. The content is what holds the `<main>`,
 * an article or the H1, and what holds most of the text of the `<main>` it is in.
 * On a page without one, that is most of all the text, and not a word of consent:
 * the window on a short page is often the longer of the two.
 */
export function isConsentWindow($: CheerioAPI, el: Element): boolean {
  if (consentWindowName(el) === undefined || $(el).find(`${CONTENT}, h1`).length > 0) return false;
  const main = $(el).closest(CONTENT).get(0);
  if (!main && ($('main, [role="main"]').length > 0 || SPEAKS_OF_CONSENT.test($(el).text()))) return true;
  const around = main ?? $('body').get(0);
  if (!around) return true;
  const known = wordsAround($);
  let words = known.get(around);
  if (words === undefined) known.set(around, (words = wordsIn(around)));
  return wordsIn(el) <= words / 2;
}

const CONTENT = 'main, [role="main"], article';

/** What such a window speaks of, in any language a site is likely to be in */
export const SPEAKS_OF_CONSENT = /cookie|consent|gdpr|kvkk|[çc]erez|куки|クッキー/i;
