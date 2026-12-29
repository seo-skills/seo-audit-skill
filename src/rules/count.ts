/** `1 sitemap URL`, `2 sitemap URLs`: a count as a sentence says it */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `The 1 internal link`, `All 3 internal links`: what a passing check looked at */
export function every(n: number, one: string, many?: string): string {
  return `${n === 1 ? 'The' : 'All'} ${counted(n, one, many)}`;
}

/** The word that goes with a count: `agree(n, 'has', 'have')`, `agree(n, 'its', 'their')` */
export function agree(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * A message with its number agreement taken out, as a key to compare and
 * never as text to show: "1 link is" and "2 links are" keep only their
 * counts apart, and "3 link(s) are", as versions up to 9.0.0 wrote it, is
 * the same as "3 links are".
 */
export function withoutAgreement(message: string): string {
  return message
    .replace(/(?<=\w)\((?:s|es|ies)\)/g, '')
    .replace(/\b(?:The|All) (?=\d)/g, 'All ')
    .replace(/\bare\b/g, 'is')
    .replace(/\bwere\b/g, 'was')
    .replace(/\bhave\b/g, 'has')
    .replace(/\bdo\b/g, 'does')
    .replace(/\bgo\b/g, 'goes')
    .replace(/\bthey\b/g, 'it')
    .replace(/\bthem\b/g, 'it')
    .replace(/\btheir\b/g, 'its')
    .replace(/\bthese\b/g, 'this')
    .replace(/(?<=[A-Za-z]{2})(?<!\bcook)ies\b/g, 'y')
    .replace(/(?<=ss|ch|x)es\b/g, '')
    .replace(/(?<=[A-Za-z]{2})(?<!s)s\b/g, '');
}

/** The "(s)" that versions up to 9.0.0 wrote after a noun they had counted */
const OLD_PLURAL = /(?<=\w)\((?:s|es|ies)\)/;

/**
 * Whether two stored messages say the same, whichever version wrote them.
 * Number agreement is set aside only against an old "(s)": two messages of
 * today are the same when they are equal, or "/page" and "/pages" would be.
 */
export function sameWords(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || !(OLD_PLURAL.test(a) || OLD_PLURAL.test(b))) return false;
  return withoutAgreement(a) === withoutAgreement(b);
}
