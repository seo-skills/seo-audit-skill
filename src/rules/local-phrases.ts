/**
 * What pages in other languages than English call the same things, for the
 * rules that recognise a page or a link by its words. One list per meaning,
 * by language; the English phrases stay with the rule that reads them.
 *
 * Add a language here, not in a rule.
 */

export type LocalLanguage = 'de' | 'es' | 'fr' | 'it' | 'nl' | 'pt' | 'tr';

type LinkText = Partial<Record<LocalLanguage, RegExp[]>>;

/** Text of a link to the contact page; matched as written */
export const CONTACT_LINK_TEXT: LinkText = {
  de: [/^kontakt$/i],
  fr: [/^contactez[-\s]nous$/i],
  es: [/^contacto$/i],
  it: [/^contatti$/i],
  tr: [/^(?:bize\s+ula(?:ş|s)(?:ı|i)n|(?:i|İ|ı)leti(?:ş|s)im)$/i],
  pt: [/^contato$/i],
};

/** Text of a link to the about page; matched as written */
export const ABOUT_LINK_TEXT: LinkText = {
  de: [/^\u00fcber\s*uns$/i],
  fr: [/^qui\s+sommes[-\s]nous$/i, /^(?:à|a)\s+propos(?:\s+de\s+nous)?$/i],
  es: [/^sobre\s+nosotros$/i],
  it: [/^chi\s+siamo$/i],
  tr: [/^hakk(?:ı|i)m(?:ı|i)zda$/i],
  pt: [/^(?:quem\s+somos|sobre\s+n(?:ó|o)s)$/i],
  nl: [/^over\s+ons$/i],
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
  // KVKK is the law that requires the "aydınlatma metni", the notice a
  // Turkish site links for privacy
  tr: [
    /gizlilik\s*(politikas[ıi]|bildirimi|sozlesmesi)/i,
    /kisisel\s*verilerin\s*korunmas[ıi]/i,
    /ayd[ıi]nlatma\s*metni/i,
    /\bkvkk\b/i,
  ],
};

/** Text of a link to the terms of service, matched like {@link PRIVACY_LINK_TEXT} */
export const TERMS_LINK_TEXT: LinkText = {
  de: [/nutzungsbedingungen/i],
  fr: [/conditions\s*d'utilisation/i],
  es: [/terminos\s*(y\s*condiciones|de\s*servicio)/i],
  it: [/termini\s*(di\s*servizio|e\s*condizioni)/i],
  pt: [/termos\s*(de\s*(servico|uso)|e\s*condicoes)/i],
  tr: [
    /kullan[ıi]m\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /hizmet\s*(kosullar[ıi]|sartlar[ıi]|sozlesmesi)/i,
    /uyelik\s*sozlesmesi/i,
  ],
};

/** The patterns of every language in one list */
export function everyLanguage(text: LinkText): RegExp[] {
  return Object.values(text).flat();
}
