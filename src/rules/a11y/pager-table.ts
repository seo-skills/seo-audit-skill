import type { Cheerio } from 'cheerio';
import type { Element } from 'domhandler';

/**
 * Whether a table lays out navigation and holds no data: the "Prev, Up, Next"
 * row that documentation generators put around a page. It has no header and no
 * caption, and its `summary`, or the box around it, says navigation. That most
 * cells are links is not enough: a list of links without headers is a finding.
 */
export function isPagerTable($table: Cheerio<Element>): boolean {
  if ($table.find('th, caption').length > 0) return false;
  return (
    /^\s*navigation\b/i.test($table.attr('summary') ?? '') ||
    $table.closest('nav, [role="navigation"], .navheader, .navfooter').length > 0
  );
}
