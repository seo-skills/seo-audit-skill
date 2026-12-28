import type { CheerioAPI } from 'cheerio';
import { visibleText } from '../../a11y/visible-text.js';

/**
 * Compare a specific element between raw and rendered DOM.
 * Returns null if rendered DOM is not available.
 */
export function compareDomElement(
  raw$: CheerioAPI,
  rendered$: CheerioAPI | undefined,
  selector: string
): { rawText: string; renderedText: string; differs: boolean } | null {
  if (!rendered$) return null;

  const rawText = visibleText(raw$(selector).first().text());
  const renderedText = visibleText(rendered$(selector).first().text());

  return {
    rawText,
    renderedText,
    differs: rawText !== renderedText,
  };
}

/**
 * Check if an element exists in rendered but not raw DOM (or vice versa).
 */
export function elementPresenceChanged(
  raw$: CheerioAPI,
  rendered$: CheerioAPI | undefined,
  selector: string
): { rawPresent: boolean; renderedPresent: boolean; changed: boolean } | null {
  if (!rendered$) return null;

  const rawPresent = raw$(selector).length > 0;
  const renderedPresent = rendered$(selector).length > 0;

  return {
    rawPresent,
    renderedPresent,
    changed: rawPresent !== renderedPresent,
  };
}

/**
 * Get element attribute from both DOMs.
 */
export function compareAttribute(
  raw$: CheerioAPI,
  rendered$: CheerioAPI | undefined,
  selector: string,
  attribute: string
): { rawValue: string | undefined; renderedValue: string | undefined; differs: boolean } | null {
  if (!rendered$) return null;

  const rawValue = raw$(selector).first().attr(attribute);
  const renderedValue = rendered$(selector).first().attr(attribute);

  return {
    rawValue,
    renderedValue,
    differs: rawValue !== renderedValue,
  };
}

/**
 * Where an element missing from the rendered DOM went missing, for the
 * details of the rule reporting it: a script removed it, or the server never
 * sent it, which on a page without a JavaScript framework is the usual case.
 *
 * @param inHtml - The element's value in the raw HTML, empty when it has none
 * @param tag - How the advice names the element
 * @param emptyInHtml - The HTML has the element, with nothing in it
 */
export function missingAfterRender(inHtml: string | undefined, tag: string, emptyInHtml = false): { inRawHtml: boolean; recommendation: string } {
  return inHtml
    ? { inRawHtml: true, recommendation: `The HTML has ${tag} and a script removed or emptied it: keep it when the page renders` }
    : emptyInHtml
    ? { inRawHtml: true, recommendation: `The HTML the server sends has ${tag} without a value: fill it in there` }
    : { inRawHtml: false, recommendation: `Put ${tag} in the HTML the server sends; the HTML does not have it either` };
}
