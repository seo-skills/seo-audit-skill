/** What a page without text or headings shows in their place, and what in it only counts the visit. */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { isInvisible, isOffPage, NOT_DRAWN, neverDrawn } from '../rules/a11y/visible-text.js';
import { drawnSize } from '../rules/images/css-box.js';
import { MEASUREMENT_HOST } from '../rules/js/failed-requests.js';
import { AD_SERVERS } from '../rules/perf/image-encoding.js';
import { CONSENT_SERVICES } from './consent-code.js';

const CHAT_HOST = /(?:^|\.)(?:intercom\.io|intercomcdn\.com|zendesk\.com|zdassets\.com|crisp\.chat|drift\.com|driftt\.com|tawk\.to|livechatinc\.com|tidio\.co)$/i;

/** Whether a host serves what is added to any site: visit counters, ads, cookie banners, chats */
export const isAddOnHost = (host: string): boolean =>
  MEASUREMENT_HOST.test(host) || AD_SERVERS.test(host) || CHAT_HOST.test(host) || CONSENT_SERVICES.some((service) => host === service || host.endsWith(`.${service}`));

/** Where an address in the page leads, or null when it is none of the web */
export function webAddress(context: AuditContext, written: string | undefined): URL | null {
  const page = finalUrlOf(context);
  if (!written?.trim() || !URL.canParse(written, page)) return null;
  const address = new URL(written, page);
  return /^https?:$/.test(address.protocol) ? address : null;
}

/** Whether a visitor sees an image or a frame: not one a tag manager or a widget hides, nor one of a pixel */
function isSeen($: CheerioAPI, el: Element): boolean {
  if ($(el).closest('noscript, [aria-hidden="true"]').length > 0 || isOffPage($, el) || isInvisible($, el)) return false;
  if ([el, ...$(el).parents().toArray()].some((node) => neverDrawn($, node))) return false;
  const { width, height } = drawnSize($, el, 'laptop');
  return (width === null || width > 1) && (height === null || height > 1);
}

/** The host of the first frame a visitor sees, or null; an ad's, a tracker's and a chat's show nothing of the page */
export function framedHost(context: AuditContext): string | null {
  const { $ } = context;
  for (const frame of $('body iframe').toArray()) {
    const address = ['src', 'data-src', 'data-lazy-src'].map((name) => webAddress(context, frame.attribs[name])).find((found) => found !== null);
    if (address && !isAddOnHost(address.hostname) && isSeen($, frame)) return address.hostname;
  }
  return null;
}

/** What is on the screen while a page loads, by its class or id; `lazyloading` is on a picture of the page */
const LOADER = /(?:^|[\s_-])(?:pre-?)?load(?:er|ing)|spinner|splash/i;
const LAZY = /lazy[\s_-]?load/i;
const LOADER_FILE = /(?:loading|loader|spinner)[^/]*$/i;

/** Whether an element belongs to what is shown while the page loads. A class on `<body>` says what state the page is in */
function isLoader($: CheerioAPI, el: Element): boolean {
  if (LOADER_FILE.test(el.attribs['src'] ?? '')) return true;
  return [el, ...$(el).parentsUntil('body').toArray()].some(({ attribs }) =>
    [attribs['class'] ?? '', attribs['id'] ?? ''].some((name) => LOADER.test(name) && !LAZY.test(name)));
}

/** How many pictures a visitor sees, without those that turn while the page loads */
export const picturesSeen = ($: CheerioAPI, within = 'body'): number =>
  $(within).find('img, svg, video, canvas, object, embed').toArray().filter((el) => $(el).parent().closest('svg, video, object').length === 0 && !isLoader($, el) && isSeen($, el)).length;

const NOT_PAGE_TEXT = `script, style, noscript, template, title, a[href], ${NOT_DRAWN}`;
const LOADING_TEXT = /^(?:loading|please wait|just a moment|yükleniyor|lütfen bekleyin|wird geladen|cargando|chargement)(?!\p{L})/iu;

/** Whether the body has text to read, other than a loading line and the names of links */
export function hasOwnText({ $ }: AuditContext): boolean {
  const body = $('body').clone();
  body.find(NOT_PAGE_TEXT).remove();
  body.find('[class], [id]').filter((_, el) => isLoader($, el)).remove();
  const text = body.text().trim();
  return /[\p{L}\p{N}]/u.test(text) && !LOADING_TEXT.test(text);
}

/** The file of a script that turns the pages of a booklet or draws a PDF */
const DOCUMENT_VIEWER = /(?:^|\/)(?:dflip|pageflip\d*|flipbook|turn|pdf|pdfjs|pdfobject)[.-][^/]*$/i;
const PDF_ADDRESS = /\.pdf(?=["'?#]|$)/i;

/** Whether a script shows a document on the page, such as a brochure: a viewer is loaded, or a PDF is named for one */
export const opensDocument = ($: CheerioAPI): boolean =>
  $('script[src]').toArray().some((el) => DOCUMENT_VIEWER.test(el.attribs['src']!.replace(/[?#].*$/, ''))) ||
  $('script:not([src])').toArray().some((el) => PDF_ADDRESS.test($(el).text())) ||
  $('body *').toArray().some((el) => Object.values(el.attribs).some((value) => PDF_ADDRESS.test(value)));
