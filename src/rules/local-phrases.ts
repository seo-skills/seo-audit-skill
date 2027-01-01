import { foldAccents } from './eeat/fold-accents.js';

/**
 * What pages in other languages than English call the same things, for the
 * rules that recognise a page or a link by its words. One list per meaning,
 * by language; the English phrases stay with the rule that reads them.
 *
 * Add a language here, not in a rule.
 */

export type LocalLanguage = 'ar' | 'az' | 'de' | 'es' | 'fr' | 'hu' | 'id' | 'it' | 'ku' | 'nl' | 'pt' | 'sv' | 'tr';

type LinkText = Partial<Record<LocalLanguage, RegExp[]>>;

/** Text of a link to the contact page; matched by `readsAs`, as written and without its accents */
export const CONTACT_LINK_TEXT: LinkText = {
  de: [/^kontakt$/i],
  fr: [/^contactez[-\s]nous$/i],
  es: [/^(?:contacto|cont(?:á|a)ct(?:a|e)(?:nos|me))$/i],
  hu: [/^kapcsolat$/i],
  id: [/^(?:kontak(?:\s+kami)?|hubungi\s+kami)$/i],
  it: [/^contatt(?:i|o|aci)$/i],
  tr: [/^(?:bize\s+ula(?:ş|s)(?:ı|i)n|(?:i|İ|ı)let(?:i|ı)(?:ş|s)(?:i|ı)m(?:\s+(?:formu|b(?:i|ı)lg(?:i|ı)ler(?:i|ı)(?:m(?:i|ı)z)?|sayfas(?:ı|i)))?)$/i],
  ar: [/^(?:اتصل|تواصل)\s+(?:بنا|معنا)$/],
  az: [/^(?:bizimlə\s+)?(?:ə|e)laq(?:ə|e)$/i],
  pt: [/^contato$/i],
  // The whole text: "têkilî" is also the word for a relation
  ku: [/^(?:peywend(?:î|i)|t(?:ê|e)kil(?:î|i))$/i],
};

/** Text of a link to the about page; matched by `readsAs`, as written and without its accents */
export const ABOUT_LINK_TEXT: LinkText = {
  de: [/^\u00fcber\s*(?:uns|mich)$/i],
  fr: [/^qui\s+(?:sommes[-\s]nous|suis[-\s]je)\s*\??$/i, /^(?:à|a)\s+propos(?:\s+de\s+nous)?$/i],
  es: [/^sobre\s+(?:nosotros|m(?:í|i))$/i, /^qui(?:é|e)n\s+soy$/i],
  it: [/^chi\s+(?:siamo|sono)$/i],
  tr: [
    /^hakk(?:ı|i)(?:m(?:ı|i)z|m|n)da$/i,
    /^b(?:i|ı)z\s+k(?:i|ı)m(?:i|ı)z\s*\??$/i,
    /^b(?:i|ı)z(?:i|ı)\s+tan(?:ı|i)(?:y(?:ı|i)n)?$/i,
    /^(?:b(?:i|ı)z(?:i|ı)m\s+)?h(?:i|ı)k(?:a|â)yem(?:i|ı)z$/i,
    // What a body writes in place of one page about itself: what it wants to be, and how it came to be
    /^(?:v(?:i|ı)zyon|m(?:i|ı)syon)(?:umuz)?(?:\s*(?:ve|&|[-/,])\s*(?:v(?:i|ı)zyon|m(?:i|ı)syon)(?:umuz)?)?$/i,
    /^tar(?:i|ı)h(?:ç|c)e(?:m(?:i|ı)z)?$/i,
    // "About the company", said of a town hall, a foundation or a school
    /^(?:beled(?:i|ı)ye|kurum|(?:ş|s)(?:i|ı)rket|vak(?:ı|i)f|dernek|okul|(?:ü|u)n(?:i|ı)vers(?:i|ı)te)(?:m(?:i|ı|u|ü)z)?\s+hakk(?:ı|i)nda$/i,
    // Who publishes a newspaper or a magazine
    /^k(?:ü|u)nye(?:m(?:i|ı)z)?$/i,
  ],
  ar: [/^من\s+نحن\s*[?؟]?$/],
  az: [/^haqq(?:ı|i)m(?:ı|i)zda$/i],
  pt: [/^(?:quem\s+(?:somos|sou)|sobre\s+(?:n(?:ó|o)s|mim))$/i],
  nl: [/^over\s+(?:ons|mij)$/i],
  ku: [/^derbar(?:ê|e)\s+me(?:\s+de)?$/i],
  // Danish and Norwegian write "om os" and "om oss"
  sv: [/^om\s+(?:oss?|mig|meg)$/i],
};

/**
 * The same link where the site writes its own name in it: "Über Example",
 * "Example hakkında". The group is the name. Matched without accents; a rule
 * has to compare the name, as "Over privacy" is about something else.
 */
export const ABOUT_NAME_TEXT: LinkText = {
  // An address writes "ueber"
  de: [/^ue?ber\s+(?:(?:die|das|den)\s+)?(.+)$/i, /^wer\s+ist\s+(.+?)\s*\??$/i],
  fr: [/^a\s+propos\s+(?:de\s+(?:la\s+|l['’]\s*)?|du\s+|des\s+|d['’]\s*)(.+)$/i, /^qui\s+est\s+(.+?)\s*\??$/i],
  es: [/^(?:sobre|acerca\s+de)\s+(?:(?:el|la|los|las)\s+)?(.+)$/i, /^¿?\s*quien\s+es\s+(.+?)\s*\??$/i],
  // Not bare: "Control" ends the same way
  hu: [/^az?\s+(.+?)-?r[oe]l$/i, /^(.+?)-r[oe]l$/i],
  id: [/^tentang\s+(.+)$/i],
  it: [/^(?:informazioni\s+)?su(?:l|lla|ll['’])?\s+(.+)$/i, /^chi\s+e\s+(.+?)\s*\??$/i],
  tr: [/^(.+?)\s+(?:hakk[ıi]nda|k[ıi]md[ıi]r\s*\??)$/i],
  ar: [/^(?:نبذة\s+)?(?:عن|حول)\s+(.+)$/],
  az: [/^(.+?)\s+haqq[ıi]nda$/i],
  pt: [/^sobre\s+(?:[oa]s?\s+)?(.+)$/i, /^quem\s+e\s+(.+?)\s*\??$/i],
  nl: [/^over\s+(?:(?:de|het)\s+)?(.+)$/i],
  ku: [/^derbare\s+(.+?)(?:\s+de)?$/i],
  sv: [/^om\s+(.+)$/i],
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
  de: [/(?:affiliate|partner|werbe)[-\s]?links?/i, /\bprovision(?:en)?\b[^.]{0,60}\b(?:erhalten|bekommen|zahl(?:en|t))|\b(?:erhalten|bekommen|zahl(?:en|t))\b[^.]{0,60}\bprovision/i, /bezahlte\s+(?:partnerschaft|werbung)/i],
  fr: [/liens?\s+(?:d['’]affiliation|affiliés?|sponsorisés?)/i, /(?:partenariat|collaboration)\s+(?:rémunérée?|commerciale?)/i],
  es: [/enlaces?\s+de\s+afiliad/i, /(?:contenido|colaboración)\s+(?:patrocinad|pagad)/i],
  it: [/link\s+(?:di\s+)?affilia/i, /contenuto\s+sponsorizzato/i],
  nl: [/affiliate[-\s]?links?/i, /betaalde\s+(?:samenwerking|promotie)/i],
  pt: [/links?\s+de\s+afiliad/i, /conteúdo\s+patrocinado/i],
  tr: [
    /(?:marka|ticari|ücretli)\s+(?:i|İ)ş\s*birliğ?i/i,
    /(?:satış\s+ortaklığı|affiliate|ortaklık)\s+(?:link|bağlantı)/i,
    /sponsorlu\s+(?:içerik|yazı|bağlantı|link)/i,
    /(?:i|İ)ş\s*birliğ?i(?:yle|\s+ile)\s+hazırlan/i,
    /reklam\s+içer(?:ir|mektedir|iyor)/i,
  ],
};

/** How a page says that it informs and does not advise, on health, money or law; matched as written */
export const DISCLAIMER_TEXT: LinkText = {
  de: [/(?:ersetzt|ersetzen)\s+(?:nicht|kein(?:e|en)?)\s+.{0,40}(?:beratung|diagnose|arzt|ärzt|behandlung)/i, /keine\s+(?:anlage|rechts|steuer|finanz)beratung/i],
  es: [/no\s+(?:sustituye|reemplaza|constituye)\s+.{0,40}(?:consejo|asesoramiento|diagnóstico|consulta|recomendación)/i],
  fr: [/ne\s+(?:remplace(?:nt)?|constitue(?:nt)?|se\s+substitue(?:nt)?)\s+(?:pas|en\s+aucun\s+cas)\s+.{0,40}(?:conseil|avis|consultation|diagnostic)/i],
  it: [/non\s+(?:sostituisc(?:e|ono)|costituisc(?:e|ono))\s+.{0,40}(?:parere|consulenza|consiglio|diagnosi|consulto)/i],
  nl: [/(?:vervangt|vervangen|is|vormt)\s+geen\s+.{0,40}advies/i],
  pt: [/não\s+(?:substitu(?:i|em)|constitu(?:i|em))\s+.{0,40}(?:conselho|aconselhamento|consulta|diagnóstico|recomendação)/i],
  tr: [
    /(?:tavsiye|reçete|öneri|teşhis|danışmanlık)(?:si|sı)?\s+niteliği(?:nde)?\s+(?:taşıma|değil)/i,
    /(?:yatırım|hukuki|tıbbi|finansal)\s+(?:tavsiye|danışmanlık)(?:si|sı|ğı)?\s+(?:değil|içermez|yerine\s+geçmez)/i,
    /(?:doktor|hekim|uzman)(?:unuz)?a\s+(?:danış|başvur)/i,
    /bilgilendirme\s+amaçl(?:ı|i)d(?:ı|i)r/i,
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
    /gizlilik\s*(politikas[ıi]|bildirimi|sozlesmesi|merkezi)/i,
    /kisisel\s*veri(?:ler(?:in(?:in)?)?)?\s*(?:korunmas[ıi]|islenmesi|politikas[ıi])/i,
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
  it: [/^(?:note|informazioni|basi)\s+legali$/i],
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
  // One link for both texts ("Privacy & terms") names the terms second
  de: [/nutzungsbedingungen/i, /(?<!\p{L})agb(?!\p{L})|allgemeine\s*geschaftsbedingungen/iu, /datenschutz\s*(?:&|und)\s*(?:agb|bedingungen)\b/i],
  fr: [/conditions\s*(?:d['’]\s*utilisation|generales)/i, /confidentialite\s*(?:&|et)\s*conditions/i],
  es: [/terminos\s*(y\s*condiciones|de\s*servicio)/i, /condiciones\s*(?:del?\s*(?:servicio|uso)|generales)/i, /privacidad\s*(?:&|y)\s*(?:terminos|condiciones)/i],
  it: [/termini\s*(di\s*servizio|e\s*condizioni)/i, /condizioni\s*(?:d['’]\s*uso|di\s*(?:servizio|utilizzo)|generali)/i, /privacy\s*(?:&|e)\s*(?:termini|condizioni)/i],
  pt: [/termos\s*(de\s*(servico|uso)|e\s*condicoes)/i, /condicoes\s*(?:de\s*(?:uso|servico)|gerais)/i, /privacidade\s*(?:&|e)\s*(?:termos|condicoes)/i],
  nl: [/algemene\s*voorwaarden/i, /gebruiksvoorwaarden/i, /privacy\s*(?:&|en)\s*voorwaarden/i],
  tr: [
    /kullan[ıi]m\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /hizmet\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /uyelik\s*sozlesmesi/i,
    // "The contracts": a shop's terms and its notices on one page
    /^\s*sozlesmeler(?:imiz)?\s*$/i,
    /\bsozlesme(?:ler)?\s*(?:ve|&)\s*kosul(?:lar)?\b/i,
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
export const MISSING_PAGE: Record<Exclude<LocalLanguage, 'ar' | 'az' | 'hu' | 'id' | 'ku' | 'sv'>, MissingPagePhrases> = {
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

/**
 * A title or H1 that is this, with or without its number, says that the server
 * failed (`pages/error-screen.ts`). Compared like {@link MISSING_PAGE}.
 */
export const SERVER_ERROR_HEADING: Record<'en' | keyof typeof MISSING_PAGE, readonly string[]> = {
  en: ['server error', 'internal server error', 'temporary server error', 'bad gateway', 'service unavailable', 'service temporarily unavailable', 'gateway timeout', 'gateway time-out'],
  de: ['serverfehler', 'interner serverfehler', 'dienst nicht verfügbar'],
  es: ['error del servidor', 'error de servidor', 'error interno del servidor', 'servicio no disponible'],
  fr: ['erreur serveur', 'erreur du serveur', 'erreur interne du serveur', 'service indisponible'],
  it: ['errore del server', 'errore interno del server', 'servizio non disponibile'],
  nl: ['serverfout', 'interne serverfout', 'dienst niet beschikbaar'],
  pt: ['erro do servidor', 'erro no servidor', 'erro interno do servidor', 'serviço indisponível'],
  tr: ['sunucu hatası', 'sunucu hatası oluştu', 'dahili sunucu hatası', 'iç sunucu hatası', 'hizmet kullanılamıyor'],
};

/** How an error page speaks to the one who met the error. Compared like {@link MISSING_PAGE} */
export const ERROR_APOLOGY: Record<'en' | keyof typeof MISSING_PAGE, readonly string[]> = {
  en: ['the page you requested', "the page you're looking for", 'the page you are looking for', 'please try again', 'try again later', "we're sorry", 'we are sorry', 'we apologize'],
  de: ['versuchen sie es', 'die gesuchte seite', 'wir entschuldigen uns', 'bitte entschuldigen sie'],
  es: ['inténtelo de nuevo', 'inténtalo de nuevo', 'vuelva a intentarlo', 'lo sentimos'],
  fr: ['veuillez réessayer', 'réessayez', 'nous sommes désolés', 'veuillez nous excuser'],
  it: ['riprova più tardi', 'riprovare più tardi', 'ci scusiamo', 'siamo spiacenti'],
  nl: ['probeer het later', 'probeer het opnieuw', 'onze excuses'],
  pt: ['tente novamente', 'lamentamos', 'pedimos desculpa'],
  tr: ['tekrar deneyin', 'tekrar deneyiniz', 'aradığınız sayfa', 'özür dileriz', 'üzgünüz'],
};

/**
 * Whether a text matches a pattern as it is written or with its accents
 * removed: "BİZE ULAŞIN" is "bize ulaşın" only without the dot on its capital.
 */
export function readsAs(text: string, patterns: readonly RegExp[]): boolean {
  const plain = foldAccents(text);
  return patterns.some((pattern) => pattern.test(text) || pattern.test(plain));
}

/** What stands between two names in one link: "Hilfe & Kontakt", "Mentions légales et contact" */
const JOINER = /\s*[/&|+,]\s*|\s+(?:and|und|et|en|och|og|ve|v(?:ə|e)|(?:é|e)s|dan|(?:û|u)|y|e|i|a)\s+|\s+و\s*(?=\p{L})/giu;

/**
 * What else a site calls a page of its own that stands in one link with another:
 * help, questions, where it is and when it is open, who works there. Read
 * without accents. "Media", "advertising" and "information" are left out: they
 * are subjects too ("Medya ve İletişim" is a degree).
 */
const OWN_PAGE_TEXT: LinkText = {
  de: [/^(?:hilfe|impressum|anfahrt|adressen?|standorte?|offnungszeiten|karriere|stellenangebote|presse|kundenservice|kundendienst|barrierefreiheit)$/i],
  fr: [/^(?:aide|assistance|adresses?|horaires?(?:\s+d['’]ouverture)?|plan(?:\s+d['’]acces)?|acces|itineraire|carrieres?|recrutement|presse|service\s+clients?|accessibilite|questions\s+frequentes)$/i],
  es: [/^(?:ayuda|soporte|direccion(?:es)?|ubicacion(?:es)?|horarios?|como\s+llegar|empleo|prensa|atencion\s+al\s+cliente|accesibilidad|preguntas\s+frecuentes)$/i],
  hu: [/^(?:segitseg|impresszum|nyitvatartas|cim|megkozelites|karrier|sajto|rolunk)$/i],
  id: [/^(?:bantuan|alamat|lokasi|karier|tentang(?:\s+kami)?)$/i],
  it: [/^(?:aiuto|assistenza|indirizz[io]|sed[ei]|dove\s+siamo|orari(?:\s+di\s+apertura)?|lavora\s+con\s+noi|stampa|servizio\s+clienti|accessibilita|domande\s+frequenti)$/i],
  nl: [/^(?:help|hulp|klantenservice|adres(?:sen)?|locaties?|route(?:beschrijving)?|bereikbaarheid|openingstijden|vacatures|pers|toegankelijkheid|veelgestelde\s+vragen)$/i],
  pt: [/^(?:ajuda|suporte|enderecos?|localizacao|horarios?|como\s+chegar|carreiras|imprensa|atendimento(?:\s+ao\s+cliente)?|acessibilidade|perguntas\s+frequentes)$/i],
  tr: [/^(?:yard[ıi]m|destek|adres(?:ler|imiz)?|ulas[ıi]m|konum|subeler(?:imiz)?|cal[ıi]sma\s+saatleri|kariyer|bas[ıi]n|musteri\s+hizmetleri|erisilebilirlik|s[ıi]kca\s+sorulan\s+sorular|sss|hakk[ıi]nda)$/i],
  az: [/^(?:komek|yardim|unvan|destek)$/i],
  sv: [/^(?:hjalp|hjelp|hjælp|support|oppettider|apningstider|åpningstider|abningstider|åbningstider|hitta\s+hit|adress(?:er)?|jobba\s+hos\s+oss|tillganglighet)$/i],
};

/** The same in English, and the words every language borrowed */
const OWN_PAGE_ENGLISH =
  /^(?:about(?:\s+us)?|help|support|customer\s+(?:service|support|care)|faqs?|faq['’]s|legal(?:\s+(?:notices?|information))?|imprint|(?:our\s+)?(?:team|staff|people)|address(?:es)?|directions|(?:our\s+)?(?:locations?|offices?)|maps?|(?:opening|business)\s+hours|hours|accessibility|press|careers|jobs|vacancies|feedback)$/i;

/** Every name of a page of the site's own. "Datenschutz und Kontakt" joins the policy, which the lists below name within a longer text */
const OWN_PAGES: readonly RegExp[] = [
  OWN_PAGE_ENGLISH,
  /^(?:privacy|terms)\b/i,
  /^contact(?:\s*us)?$/i,
  // "Help" in Polish, Croatian, Czech, Slovak and Romanian, whose word for contact is the German one or near it
  /^(?:pomoc|napoveda|ajutor)$/i,
  ...[OWN_PAGE_TEXT, CONTACT_LINK_TEXT, ABOUT_LINK_TEXT, LEGAL_LINK_TEXT, EDITORIAL_LINK_TEXT, PRIVACY_LINK_TEXT, TERMS_LINK_TEXT].flatMap(everyLanguage),
];

/**
 * Whether a link names a page by a text that joins two names of a site's own
 * pages, one of them this: "Legal notice and contact", "Hilfe & Kontakt".
 * Beside anything else the word is a subject ("Körper und Kontakt", "Kadın ve
 * İletişim") or a verb ("Restez en contact"). "a" and "i" join two words in
 * Czech and Polish; after the English "contact" they do not ("Contact a team").
 */
export function joinsName(text: string, patterns: readonly RegExp[]): boolean {
  const joiners = [...text.matchAll(JOINER)];
  if (joiners.length !== 1) return false;
  const [{ 0: joiner, index }] = joiners;
  const parts = [text.slice(0, index), text.slice(index + joiner.length)];
  if (/^\s+[ai]\s+$/i.test(joiner) && /^contact$/i.test(parts[0]!.trim())) return false;
  return [parts, [...parts].reverse()].some(([name, other]) => readsAs(name!, patterns) && readsAs(other!, OWN_PAGES));
}

/** The patterns of every language in one list */
export function everyLanguage(text: LinkText): RegExp[] {
  return Object.values(text).flat();
}

/**
 * What stands on the screen where a page could not be shown, or its visitor is
 * checked first. Beside the names of the server errors in `technical-server-error`.
 */
export const ERROR_SCREEN: readonly string[] = [
  'something went wrong',
  'an error occurred',
  'an error has occurred',
  'application error',
  'access denied',
  "site can't be reached",
  'just a moment',
  'verify you are human',
  'are you a robot',
  'checking your browser',
  'bir hata oluştu',
  'bir şeyler ters gitti',
  'erişim engellendi',
  'robot olmadığınızı doğrulayın',
  'ein fehler ist aufgetreten',
  'etwas ist schiefgelaufen',
  'zugriff verweigert',
  "une erreur s'est produite",
  'une erreur est survenue',
  'accès refusé',
  'se ha producido un error',
  'algo salió mal',
  'acceso denegado',
  'si è verificato un errore',
  'qualcosa è andato storto',
  'accesso negato',
  'er is een fout opgetreden',
  'er is iets misgegaan',
  'toegang geweigerd',
  'ocorreu um erro',
  'algo deu errado',
  'acesso negado',
];

/** The title or H1 of a sign-in form */
export const SIGN_IN_HEADING: readonly string[] = [
  'sign in',
  'log in',
  'login',
  'giriş yap',
  'oturum aç',
  'üye girişi',
  'anmelden',
  'einloggen',
  'connexion',
  'se connecter',
  'iniciar sesión',
  'accedi',
  'inloggen',
  'entrar',
];
