/**
 * The colours behind a contrast finding.
 *
 * One colour of a theme fails on every page that uses it. A count of pages and
 * elements hides that; the pair of colours says what to change, once.
 */

/** Text of one colour on one background, too faint to read */
export interface ContrastPair {
  text: string;
  background: string;
  /** Contrast ratio axe measured, such as 4.17 */
  ratio: number;
  /** What WCAG asks of text this size, such as 4.5 */
  needed: number;
  /** Elements that have it */
  elements: number;
}

/** A pair, and the pages it is on */
export interface SitePair extends ContrastPair {
  pages: number;
}

const isPair = (value: unknown): value is ContrastPair => {
  if (value === null || typeof value !== 'object') return false;
  const { text, background, ratio, needed, elements } = value as Record<string, unknown>;
  return typeof text === 'string' && typeof background === 'string' && [ratio, needed, elements].every((n) => typeof n === 'number');
};

/** The rule whose cause is read off all its pages: one colour of a theme fails on every page that uses it */
export const CONTRAST_RULE = 'a11y-color-contrast';

/** The colour pairs in the details of a contrast finding; none in one stored before they were kept */
export function contrastPairsOf(details: Record<string, unknown> | null | undefined): ContrastPair[] {
  const violations = details?.['violations'];
  if (!Array.isArray(violations)) return [];
  return violations.flatMap((violation: { colors?: unknown } | null) => (Array.isArray(violation?.colors) ? violation.colors.filter(isPair) : []));
}

/** Each pair once, with how many pages and elements have it, the one on the most pages first */
export function pairsAcrossPages(pages: Iterable<ContrastPair[]>): SitePair[] {
  const found = new Map<string, SitePair>();
  for (const pairs of pages) {
    const onPage = new Set<string>();
    for (const pair of pairs) {
      const key = `${pair.text} ${pair.background} ${pair.needed}`;
      let site = found.get(key);
      if (!site) found.set(key, (site = { ...pair, elements: 0, pages: 0 }));
      site.elements += pair.elements;
      if (!onPage.has(key)) site.pages++;
      onPage.add(key);
    }
  }
  return [...found.values()].sort((a, b) => b.pages - a.pages || b.elements - a.elements);
}

/** "#737373 on #0a0a0a (4.17:1, needs 4.5:1)" */
export function describePair({ text, background, ratio, needed }: ContrastPair): string {
  return `${text} on ${background} (${ratio}:1, needs ${needed}:1)`;
}
