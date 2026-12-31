import type { AuditContext } from '../types.js';
import { baseUrlOf, finalUrlOf } from '../crawler/url-filter.js';
import { pagesOfOneList } from '../pages/indexability.js';
import { visibleText } from './a11y/visible-text.js';
import { foldAccents } from './eeat/fold-accents.js';

/**
 * Link texts that say nothing about where the link goes, in the languages the
 * contact, privacy and terms rules read. The one list for every rule that
 * judges link wording.
 *
 * Each language holds the same ideas as English: "click here", "here", "read
 * more", "more", "learn more", "see more", "details", "link", "this link",
 * "go", "continue". The page's language is not asked, since a German page can
 * carry an English "Read more", so a word that names something in another
 * language is left out: Turkish "git" (go), French "plus" (more), Spanish
 * "leer" (read).
 */
const GENERIC: Record<string, readonly string[]> = {
  en: [
    'click here', 'click', 'here', 'read more', 'more', 'learn more', 'see more', 'view more', 'more info',
    'more information', 'continue reading', 'details', 'link', 'this', 'this link', 'go', 'continue', 'info',
  ],
  tr: [
    'buraya tıklayın', 'buraya tıklayınız', 'buraya tıkla', 'tıklayın', 'tıklayınız', 'tıkla', 'burada', 'buradan', 'buraya',
    'devamını oku', 'devamını okuyun', 'devamı', 'devam', 'devam et', 'devam edin', 'okumaya devam et', 'daha fazla',
    'daha fazlası', 'daha fazla oku', 'daha fazla göster', 'daha fazla bilgi', 'daha fazla bilgi al',
    'daha fazla bilgi edin', 'daha fazla bilgi edinin', 'detay', 'detaylar', 'detaylı bilgi', 'ayrıntılar',
    'ayrıntılı bilgi', 'bağlantı', 'bu bağlantı', 'bu link',
  ],
  de: [
    'hier klicken', 'klicken sie hier', 'bitte hier klicken', 'klick hier', 'klicke hier', 'klicken', 'hier', 'weiterlesen',
    'mehr lesen', 'mehr', 'mehr erfahren', 'erfahren sie mehr', 'erfahre mehr', 'mehr dazu', 'mehr anzeigen', 'mehr sehen',
    'mehr infos', 'mehr informationen', 'weitere infos', 'weitere informationen', 'weiter', 'einzelheiten',
    'dieser link', 'zum link',
  ],
  fr: [
    'cliquez ici', 'cliquer ici', 'clique ici', 'cliquez', 'ici', 'lire la suite', 'lire plus', 'en savoir plus', 'voir plus',
    'afficher plus', "plus d'infos", "plus d'informations", 'la suite', 'détails', 'lien', 'ce lien', 'continuer',
    'continuer la lecture',
  ],
  es: [
    'haz clic aquí', 'haga clic aquí', 'clic aquí', 'pulse aquí', 'pincha aquí', 'aquí', 'leer más', 'más', 'saber más', 'ver más',
    'más info', 'más información', 'seguir leyendo', 'continuar leyendo', 'continuar', 'detalles', 'enlace', 'este enlace',
  ],
  it: [
    'clicca qui', 'cliccate qui', 'fai clic qui', 'qui', 'leggi di più', 'leggi tutto', 'scopri di più', 'di più',
    'per saperne di più', 'vedi di più', 'mostra di più', 'maggiori informazioni', 'continua a leggere', 'continua',
    'dettagli', 'questo link',
  ],
  pt: [
    'clique aqui', 'aqui', 'leia mais', 'ler mais', 'mais', 'saiba mais', 'saber mais', 'ver mais', 'mais informações',
    'continuar lendo', 'continue lendo', 'continuar a ler', 'detalhes', 'este link',
  ],
};

/**
 * Vague to someone hearing the links of a page one after the other. As the
 * anchor of an address they can be its name: a site's "Download" page.
 */
const OUT_OF_CONTEXT = [
  'information', 'download', 'pdf',
  'bilgi', 'indir',
  'informationen', 'herunterladen',
  'informations', 'télécharger',
  'información', 'descargar',
  'informazioni', 'scarica',
  'informações', 'baixar',
];

/** Says nothing about the target to a search engine; beside a company's name, "Website" is clear to a reader */
const SITE_WORDS = [
  'page', 'website', 'site',
  'sayfa', 'web sitesi',
  'seite', 'webseite',
  'site web',
  'página', 'sitio web',
  'pagina', 'sito', 'sito web',
];

/**
 * The generic words that can be what a page is called: the documentation of a
 * `Link` component, of the `details` element or of the language Go. "More",
 * "here" and "continue" point somewhere and name nothing.
 */
const CAN_BE_A_NAME = [
  'link', 'info', 'details', 'go', 'this',
  'bağlantı', 'detay', 'detaylar', 'ayrıntılar',
  'einzelheiten',
  'détails', 'lien',
  'detalles', 'enlace',
  'dettagli',
  'detalhes',
];

/**
 * A text as the lists compare it: case, accents, spaces, soft hyphens and
 * closing dots aside. Turkish `I` and `ı` read as `i`, as does `İ`, and `ß`
 * as `ss`, so capitals match whichever language's rules made them.
 */
function fold(text: string): string {
  return foldAccents(text.toLowerCase())
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .replace(/’/g, "'")
    .replace(/[\s\u00ad\u200b-\u200d\u2060\ufeff]+/g, '')
    .replace(/(?:\.{2,}|…)$/, '');
}

const setOf = (...lists: ReadonlyArray<readonly string[]>): ReadonlySet<string> => new Set(lists.flat().map(fold));
const linkTexts = setOf(...Object.values(GENERIC), OUT_OF_CONTEXT);
const anchorTexts = setOf(...Object.values(GENERIC), SITE_WORDS);
/** The generic words a page or a heading can be called by: a UI kit's "Page" or "Link" component */
const names = setOf(CAN_BE_A_NAME, OUT_OF_CONTEXT, SITE_WORDS);

/** Whether a link's whole text says nothing to a reader who hears it on its own */
export function isGenericLinkText(text: string): boolean {
  return linkTexts.has(fold(text));
}

/** Whether a link's whole text says nothing to a search engine about the page it leads to */
export function isGenericAnchorText(text: string): boolean {
  return anchorTexts.has(fold(text));
}

/** The last part of an address's path as `fold` writes it: `/prop-types/link.html` is `link` */
function lastSegment(url: string): string {
  const segment = new URL(url).pathname.replace(/\/+$/, '').split('/').at(-1) ?? '';
  try {
    return fold(decodeURIComponent(segment).replace(/\.(?:html?|php|aspx?)$/i, '').replace(/[-_+]/g, ' '));
  } catch {
    return '';
  }
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6';

/** The element an address within this page leads to; null for any other address */
function targetOf(context: AuditContext, to: string) {
  const { $ } = context;
  const [page, id] = to.split('#');
  if (!id || page !== finalUrlOf(context).split('#')[0]) return null;
  let name = id;
  try {
    name = decodeURIComponent(id);
  } catch {
    // An id with a bare "%" is looked for as written
  }
  return $('[id]').filter((_, el) => $(el).attr('id') === name).first();
}

/** The heading an address within this page leads to, by its text; '' for any other address */
function headingAt(context: AuditContext, to: string): string {
  const target = targetOf(context, to);
  if (target === null) return '';
  const heading = target.closest(HEADINGS);
  return visibleText((heading.length > 0 ? heading : target.find(HEADINGS).first()).text());
}

/** The part of an address after `#`, as text */
function fragmentOf(url: string): string {
  const [, fragment = ''] = url.split('#');
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** Whether a word is the name of the entry it leads to on this page: "page" on `#param-page`, where the row of the field `page` starts */
function namesEntryHere(context: AuditContext, to: string, word: string): boolean {
  if (fold(fragmentOf(to).split(/[-_.:]/).at(-1)!) !== word) return false;
  const target = targetOf(context, to);
  if (target === null) return false;
  // The first words written there, in whichever cell or tag they stand
  const first = target.find('*').addBack().contents().toArray().find((node) => node.type === 'text' && visibleText(node.data) !== '');
  return first?.type === 'text' && fold(visibleText(first.data).split(/\s/)[0]!) === word;
}

/** Whether a word is the site's own name on a link to its home page: "Go" on the logo of `go.example` */
function isSiteName(context: AuditContext, to: string, word: string): boolean {
  const url = new URL(to);
  const here = new URL(finalUrlOf(context));
  if (url.pathname !== '/' || url.search !== '' || url.hostname !== here.hostname) return false;
  const stated = context.$('meta[property="og:site_name"]').attr('content') ?? '';
  return fold(url.hostname.replace(/^www\./, '').split('.')[0]!) === word || fold(stated) === word;
}

/**
 * Whether a generic word is the right one for this link after all: it is the
 * name of the page or of the heading here it leads to ("Link" on
 * `/prop-types/link`, "Page" on `#component-page`, "Go" on `/languages#go`), or of
 * the field described here ("page" on `#param-page`),
 * it is the site's own name on the link to its home page, or it turns the pages of
 * the list it stands on ("Weiter" on `?page=2`). A word that leads to several
 * addresses here (`/a/details`, `/b/details`) names none.
 */
export function genericTextFits(context: AuditContext, text: string, href: string): boolean {
  let to: string;
  try {
    to = new URL(href, baseUrlOf(context)).href;
  } catch {
    return false;
  }
  if (pagesOfOneList(to, finalUrlOf(context))) return true;
  const word = fold(text);
  // An entry of a table of contents repeats its heading, whatever the heading says. It may hold a link to itself: "# site"
  if (fold(headingAt(context, to).replace(/^[#¶\s]+|[#¶\s]+$/g, '')) === word) return true;
  if (!names.has(word)) return false;
  if (isSiteName(context, to, word) || fold(fragmentOf(to)) === word || namesEntryHere(context, to, word)) return true;
  const { $ } = context;
  const segment = lastSegment(to);
  if ((segment === 'dl' || segment === 'downloads' ? 'download' : segment) !== word) return false;
  return $('a[href]').toArray().every((el) => {
    if (fold($(el).text()) !== word) return true;
    try {
      return new URL($(el).attr('href')!, baseUrlOf(context)).href.replace(/#.*$/, '') === to.replace(/#.*$/, '');
    } catch {
      return true;
    }
  });
}
