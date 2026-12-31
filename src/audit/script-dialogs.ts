/** The windows a script puts over a page: consent, a newsletter, the choice of a country */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { SPEAKS_OF_CONSENT } from '../pages/consent-window.js';
import { isAddedByScript } from './served-elements.js';

const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

/**
 * The dialogs the served HTML does not have, and the regions with a button that
 * ask about cookies. What they link says nothing of the page: they are gone with
 * a click. A box around the page itself is none.
 */
export function scriptDialogs(served$: CheerioAPI, rendered$: CheerioAPI): Element[] {
  const regions = (rendered$('[role="region"], section[aria-label], aside').toArray() as Element[]).filter(
    (el) => rendered$(el).closest('footer, main, [role="main"]').length === 0 && rendered$(el).find('button, [role="button"]').length > 0 && SPEAKS_OF_CONSENT.test(rendered$(el).text())
  );
  return [...(rendered$(DIALOG).toArray() as Element[]), ...regions].filter(
    (el) => rendered$(el).find('main, [role="main"]').length === 0 && isAddedByScript(served$, el)
  );
}
