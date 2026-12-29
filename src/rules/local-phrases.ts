/**
 * What pages in other languages than English call the same things, for the
 * rules that recognise a page or a link by its words. One list per meaning,
 * by language; the English phrases stay with the rule that reads them.
 *
 * Add a language here, not in a rule.
 */

export type LocalLanguage = 'de' | 'es' | 'fr' | 'it' | 'ku' | 'nl' | 'pt' | 'tr';

type LinkText = Partial<Record<LocalLanguage, RegExp[]>>;

/** Text of a link to the contact page; matched as written */
export const CONTACT_LINK_TEXT: LinkText = {
  de: [/^kontakt$/i],
  fr: [/^contactez[-\s]nous$/i],
  es: [/^contacto$/i],
  it: [/^contatt(?:i|aci)$/i],
  tr: [/^(?:bize\s+ula(?:ş|s)(?:ı|i)n|(?:i|İ|ı)leti(?:ş|s)im)$/i],
  pt: [/^contato$/i],
  // The whole text: "têkilî" is also the word for a relation
  ku: [/^(?:peywend(?:î|i)|t(?:ê|e)kil(?:î|i))$/i],
};

/** Text of a link to the about page; matched as written */
export const ABOUT_LINK_TEXT: LinkText = {
  de: [/^\u00fcber\s*(?:uns|mich)$/i],
  fr: [/^qui\s+(?:sommes[-\s]nous|suis[-\s]je)\s*\??$/i, /^(?:à|a)\s+propos(?:\s+de\s+nous)?$/i],
  es: [/^sobre\s+(?:nosotros|m(?:í|i))$/i, /^qui(?:é|e)n\s+soy$/i],
  it: [/^chi\s+(?:siamo|sono)$/i],
  tr: [/^hakk(?:ı|i)(?:m(?:ı|i)z|m|n)da$/i],
  pt: [/^(?:quem\s+(?:somos|sou)|sobre\s+(?:n(?:ó|o)s|mim))$/i],
  nl: [/^over\s+(?:ons|mij)$/i],
  ku: [/^derbar(?:ê|e)\s+me(?:\s+de)?$/i],
};

/**
 * Text of a link to the editorial policy; matched as written. The whole text,
 * as an article may be about such a policy, except where it says "our"
 */
export const EDITORIAL_LINK_TEXT: LinkText = {
  de: [/^(?:redaktionelle\s+(?:richtlinien|grunds(?:ä|ae)tze|standards)|redaktionsrichtlinien)$/i],
  fr: [/^(?:politique|charte)\s+(?:é|e)ditoriale$/i],
  es: [/^(?:pol(?:í|i)tica|normas)\s+editorial(?:es)?$/i],
  it: [/^politica\s+editoriale$/i],
  nl: [/^(?:redactioneel\s+beleid|redactiestatuut)$/i],
  pt: [/^pol(?:í|i)tica\s+editorial$/i],
  tr: [
    /^(?:edit(?:ö|o)ryal|yay(?:ı|i)n)\s+(?:standartlar(?:ı|i)|politika(?:sı|si)|(?:i|İ)lkeleri)$/i,
    /^(?:edit(?:ö|o)ryal|yay(?:ı|i)n)\s+(?:standartlar(?:ı|i)|politika|(?:i|İ)lkeleri)m(?:ı|i)z/i,
  ],
};

/** How a page says that its links or its content are paid for; matched as written */
export const DISCLOSURE_TEXT: LinkText = {
  de: [/(?:affiliate|partner|werbe)[-\s]?links?/i, /bezahlte\s+(?:partnerschaft|werbung)/i],
  fr: [/liens?\s+(?:d['’]affiliation|affiliés?|sponsorisés?)/i, /(?:partenariat|collaboration)\s+(?:rémunérée?|commerciale?)/i],
  es: [/enlaces?\s+de\s+afiliad/i, /(?:contenido|colaboración)\s+(?:patrocinad|pagad)/i],
  it: [/link\s+(?:di\s+)?affilia/i, /contenuto\s+sponsorizzato/i],
  nl: [/affiliate[-\s]?links?/i, /betaalde\s+(?:samenwerking|promotie)/i],
  pt: [/links?\s+de\s+afiliad/i, /conteúdo\s+patrocinado/i],
  tr: [
    /(?:marka|ticari|ücretli)\s+(?:i|İ)ş\s*birliğ?i/i,
    /(?:satış\s+ortaklığı|affiliate|ortaklık)\s+(?:link|bağlantı)/i,
    /sponsorlu\s+(?:içerik|yazı|bağlantı|link)/i,
    /reklam\s+içer(?:ir|mektedir|iyor)/i,
  ],
};

/**
 * Text of a link to the privacy policy, matched with its accents removed (see
 * `foldAccents`). Folding keeps the dotless ı, so [ıi] stands for it; an
 * uppercase İ folds to I, which /i matches to i.
 */
export const PRIVACY_LINK_TEXT: LinkText = {
  de: [/datenschutz/i],
  fr: [/politique\s*de\s*confidentialit/i],
  // Also matches Portuguese "privacidade"
  es: [/politica\s*de\s*privacidad/i],
  it: [/informativa\s*privacy/i],
  nl: [/privacy\s*(?:beleid|verklaring)/i],
  // KVKK is the law that requires the "aydınlatma metni", the notice a
  // Turkish site links for privacy
  tr: [
    /gizlilik\s*(politikas[ıi]|bildirimi|sozlesmesi)/i,
    /kisisel\s*verilerin\s*korunmas[ıi]/i,
    /ayd[ıi]nlatma\s*metni/i,
    /\bkvkk\b/i,
  ],
};

/**
 * Text of a link to one page for all legal texts, which may hold the privacy
 * policy and the terms; matched like {@link PRIVACY_LINK_TEXT}
 */
export const LEGAL_LINK_TEXT: LinkText = {
  de: [/^rechtliche(?:s|\s+hinweise|\s+informationen)$/i],
  fr: [/^(?:mentions|informations)\s+legales$/i],
  es: [/^(?:aviso|informacion)\s+legal$/i],
  it: [/^(?:note|informazioni)\s+legali$/i],
  pt: [/^(?:aviso|informacao)\s+legal$/i, /^informacoes\s+legais$/i],
  nl: [/^juridische?(?:\s+(?:informatie|kennisgeving|en\s+privacy))?$/i],
  // "Sözleşmeler", the contracts: where a Turkish shop lists its terms and notices
  tr: [/^yasal(?:\s+(?:uyar[ıi]|bilgi(?:ler|lendirme)?|metinler))?$/i, /^sozlesmeler(?:imiz)?$/i],
};

/** Text of the link that opens the settings of the cookie banner again; matched like {@link PRIVACY_LINK_TEXT} */
export const COOKIE_SETTINGS_TEXT: LinkText = {
  de: [/cookie[-\s]*(?:einstellungen|praferenzen|zustimmung)/i],
  fr: [/(?:parametres|preferences|gestion|gerer)\s+(?:(?:des|les|mes|vos)\s+)?cookies/i],
  es: [/(?:configura\w*|preferencias|ajustes|gestionar)\s+(?:(?:de|las|mis)\s+)*cookies/i],
  it: [/(?:impostazioni|preferenze|gestisci)\s+(?:(?:dei|i)\s+)?cookie/i],
  nl: [/cookie[-\s]*(?:instellingen|voorkeuren)/i],
  pt: [/(?:configura\w*|preferencias|definicoes|gerir|gerenciar)\s+(?:(?:de|os)\s+)?cookies/i],
  tr: [/cerez\s*(?:ayarlar[ıi]|tercihleri|yonetimi)/i],
};

/** Text of a link to the terms of service, matched like {@link PRIVACY_LINK_TEXT} */
export const TERMS_LINK_TEXT: LinkText = {
  de: [/nutzungsbedingungen/i],
  fr: [/conditions\s*d'utilisation/i],
  es: [/terminos\s*(y\s*condiciones|de\s*servicio)/i],
  it: [/termini\s*(di\s*servizio|e\s*condizioni)/i],
  pt: [/termos\s*(de\s*(servico|uso)|e\s*condicoes)/i],
  nl: [/algemene\s*voorwaarden/i, /gebruiksvoorwaarden/i],
  tr: [
    /kullan[ıi]m\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /hizmet\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /uyelik\s*sozlesmesi/i,
  ],
};

export interface MissingPagePhrases {
  /** A title or H1 that is this says the page does not exist */
  heading: string[];
  /** The same by number, which also heads articles about the error */
  number: string[];
  /** Text that says so on a page with next to nothing else on it */
  body: string[];
}

/**
 * How a page says that it does not exist (`technical-soft-404`). Compared in
 * lower case without accents, so "BULUNAMADI" and "bulunamadı" are one.
 *
 * A body phrase names the page ("sayfa bulunamadı") or says that something is
 * gone for good; "bulunamadı" alone is also what a search without results says.
 */
export const MISSING_PAGE: Record<Exclude<LocalLanguage, 'ku'>, MissingPagePhrases> = {
  de: {
    heading: [
      'nicht gefunden',
      'seite nicht gefunden',
      'seite wurde nicht gefunden',
      'die seite wurde nicht gefunden',
      'diese seite wurde nicht gefunden',
      'die angeforderte seite wurde nicht gefunden',
      'seite konnte nicht gefunden werden',
      'die seite konnte nicht gefunden werden',
      'diese seite existiert nicht',
    ],
    number: ['fehler 404', '404 fehler', '404-fehler'],
    body: [
      'seite nicht gefunden',
      'seite wurde nicht gefunden',
      'konnte nicht gefunden werden',
      'seite existiert nicht',
      'existiert nicht mehr',
      'nicht mehr verfügbar',
      'seite wurde entfernt',
      'seite wurde gelöscht',
    ],
  },
  es: {
    heading: [
      'no encontrado',
      'no encontrada',
      'página no encontrada',
      'página no existe',
      'la página no existe',
      'esta página no existe',
      'no se encontró la página',
      'no se ha encontrado la página',
      'no se pudo encontrar la página',
    ],
    number: ['404 error'],
    body: [
      'página no encontrada',
      'página no existe',
      'no se encontró la página',
      'no se ha encontrado la página',
      'no se pudo encontrar',
      'ya no existe',
      'ya no está disponible',
      'página ha sido eliminada',
    ],
  },
  fr: {
    heading: [
      'introuvable',
      'non trouvé',
      'non trouvée',
      'page introuvable',
      'page non trouvée',
      'page inexistante',
      'cette page est introuvable',
      'la page est introuvable',
      "cette page n'existe pas",
      "la page n'existe pas",
    ],
    number: ['erreur 404', '404 erreur'],
    body: [
      'page introuvable',
      'page est introuvable',
      'page non trouvée',
      "n'a pas été trouvée",
      "page n'existe pas",
      "n'existe plus",
      "n'est plus disponible",
      'page a été supprimée',
    ],
  },
  it: {
    heading: [
      'non trovato',
      'non trovata',
      'pagina non trovata',
      'pagina inesistente',
      'la pagina non esiste',
      'questa pagina non esiste',
    ],
    number: ['errore 404', '404 errore'],
    body: [
      'pagina non trovata',
      'pagina non è stata trovata',
      'pagina non esiste',
      'non esiste più',
      'non è più disponibile',
      'pagina è stata rimossa',
    ],
  },
  nl: {
    heading: [
      'niet gevonden',
      'pagina niet gevonden',
      'de pagina is niet gevonden',
      'deze pagina is niet gevonden',
      'deze pagina bestaat niet',
    ],
    number: ['fout 404', '404 fout'],
    body: [
      'pagina niet gevonden',
      'pagina is niet gevonden',
      'kon niet worden gevonden',
      'pagina bestaat niet',
      'bestaat niet meer',
      'niet meer beschikbaar',
      'pagina is verwijderd',
    ],
  },
  pt: {
    heading: [
      'não encontrado',
      'não encontrada',
      'página não encontrada',
      'página inexistente',
      'a página não existe',
      'esta página não existe',
    ],
    number: ['erro 404', '404 erro'],
    body: [
      'página não encontrada',
      'página não foi encontrada',
      'página não existe',
      'não existe mais',
      'já não existe',
      'não está mais disponível',
      'já não está disponível',
      'página foi removida',
    ],
  },
  tr: {
    heading: [
      'bulunamadı',
      'sayfa bulunamadı',
      'bu sayfa bulunamadı',
      'aradığınız sayfa bulunamadı',
      'aradığınız sayfayı bulamadık',
      'sayfa mevcut değil',
      'bu sayfa mevcut değil',
      'böyle bir sayfa yok',
    ],
    number: ['hata 404', '404 hatası', '404 hata'],
    body: [
      'sayfa bulunamadı',
      'sayfayı bulamadık',
      'sayfa mevcut değil',
      'böyle bir sayfa yok',
      'artık mevcut değil',
      'sayfa kaldırıldı',
      'sayfa kaldırılmış',
      'sayfa silinmiş',
      'yayından kaldırıldı',
    ],
  },
};

/** The patterns of every language in one list */
export function everyLanguage(text: LinkText): RegExp[] {
  return Object.values(text).flat();
}
