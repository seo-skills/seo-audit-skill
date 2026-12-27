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

/** Whether a link's whole text says nothing to a reader who hears it on its own */
export function isGenericLinkText(text: string): boolean {
  return linkTexts.has(fold(text));
}

/** Whether a link's whole text says nothing to a search engine about the page it leads to */
export function isGenericAnchorText(text: string): boolean {
  return anchorTexts.has(fold(text));
}
