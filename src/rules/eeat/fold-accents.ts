/**
 * Text with its accents removed, so one pattern matches a word however the
 * page wrote it: "Política" and "Politica", "Serviço" and "Servico". NFD
 * splits a letter from its accent and the accent is dropped. A letter that
 * is not a base letter plus an accent stays as it is (Turkish ı, German ß),
 * so patterns for those name the letter themselves.
 */
export function foldAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * A link's href for matching: percent-decoded, so `/pol%C3%ADtica` reads as
 * `/política`, then with its accents removed. A malformed escape leaves the
 * href as written.
 */
export function foldHref(href: string): string {
  let decoded = href;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    // Not valid percent-encoding: match the raw form
  }
  return foldAccents(decoded);
}
