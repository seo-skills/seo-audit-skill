/**
 * An audit has pages, and some also have files a page linked to like a page: a
 * PDF, an image. The heading of a screen counts the pages; the page list, and
 * a chart of everything the crawl asked for, has both. Every screen that says
 * the larger number says with this what it is made of.
 */

import type { UrlCounts } from '../../src/storage/audits-db/page-explorer.js';
import { PAGES, amount, type ChartUnit } from '../components/charts/model.js';

export type { UrlCounts };

const URLS: ChartUnit = ['URL', 'URLs'];
const FILES: ChartUnit = ['file', 'files'];

/** What one row of a list of all of them is called */
export const rowUnit = (urls: UrlCounts | null | undefined): ChartUnit => (urls && urls.files > 0 ? URLS : PAGES);

/** "169 URLs: 76 pages, 93 files", and "359 pages" where every one is a page */
export function urlsWords({ total, files }: UrlCounts): string {
  return files > 0 ? `${amount(total, URLS)}: ${amount(total - files, PAGES)}, ${amount(files, FILES)}` : amount(total, PAGES);
}
