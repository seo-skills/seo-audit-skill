import type { Cheerio, CheerioAPI } from 'cheerio';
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

/** What of a table is its own: the cells of a table inside one of its cells are that table's */
export const own = ($: CheerioAPI, $table: Cheerio<Element>, selector: string): Cheerio<Element> =>
  $table.find(selector).filter((_, el) => $(el).closest('table').is($table)) as Cheerio<Element>;

/** What a cell can show beside text */
const SHOWN = 'img, picture, svg, input, button, select, textarea, video, audio, iframe, object, embed, canvas';

/** Whether a table is a grid of pictures: every cell with anything in it has one, a name under it or not */
function isPictureGrid($: CheerioAPI, $table: Cheerio<Element>): boolean {
  if (own($, $table, 'th, caption').length > 0) return false;
  const filled = own($, $table, 'td').toArray().filter((cell) => $(cell).text().trim() !== '' || $(cell).find(SHOWN).length > 0);
  return filled.length > 0 && filled.every((cell) => $(cell).find('img, picture').length > 0);
}

/**
 * Whether a table lays out the page and holds no data: it says so by its role
 * or its class, it is a pager, or it has other tables in its cells and neither
 * a header nor a caption of its own, as the frame of an old page or of an
 * e-mail has, or it is a grid of pictures. A plain table without headers is not one: it may be a finding.
 */
export function isLayoutTable($: CheerioAPI, $table: Cheerio<Element>): boolean {
  const role = ($table.attr('role') ?? '').trim().toLowerCase();
  if (role === 'presentation' || role === 'none' || $table.hasClass('layout') || isPagerTable($table)) return true;
  return ($table.find('table').length > 0 && own($, $table, 'th, caption').length === 0) || isPictureGrid($, $table);
}
