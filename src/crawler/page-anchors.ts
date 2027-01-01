/**
 * The links of a page as its visitors have them, and which of them belong to
 * the frame around every page of the site.
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { inTemplate } from './image-source.js';

/** Every `<a href>` that is part of the page: what an inert `<template>` holds is only a pattern for a script (`<a href="${url}">`) */
export function pageAnchors($: CheerioAPI): Element[] {
  const anchors = $('a[href]').toArray();
  return $('template').length === 0 ? anchors : anchors.filter((el) => !inTemplate(el));
}

/**
 * Whether a `<template>` holds a ready link to another page of the site, one a
 * script may put on the page: Vue draws `<template v-if="open">` in place. Not
 * a pattern (`${url}`, `{{ url }}`), a `#` or another site's address.
 */
export function hasLinksInTemplates($: CheerioAPI): boolean {
  return $('template').length > 0 && $('a[href]').toArray().some((el) => inTemplate(el) && /^\/(?!\/)[^{}$]*$/.test(el.attribs['href']!.trim()));
}

const FRAME = 'nav, [role="navigation"], [role="banner"], [role="contentinfo"]';

/** Names themes give the header and the footer of the site: `site-header`, `masthead`, `colophon`, `#footer` */
const FRAME_NAME =
  /(?:^|[\s_-])(?:masthead|colophon)(?:$|[\s_-])|(?:^|\s)(?:\w+-)?(?:site|global|main|usa)[-_]{1,2}(?:header|footer)(?:$|\s)/i;

/**
 * Whether a `<header>` or `<footer>` is the site's own, not that of the
 * article, the section or the card it stands in (HTML-AAM gives only the
 * first the role of a banner or of page information). Some sites wrap the
 * whole page in one of these elements, their frame included: a header or
 * footer with a navigation in it, a name of the site's own or a copyright
 * line stays the site's.
 */
function isSiteFrame($: CheerioAPI, el: Element): boolean {
  const $el = $(el);
  // What it stands in, up to `<main>`
  let holder: string | undefined;
  for (let at = el.parent; at && 'name' in at; at = at.parent) {
    if (at.name === 'article' || at.name === 'section' || at.name === 'aside') {
      holder = 'section';
      break;
    }
    if (at.name === 'main') {
      holder = 'main';
      break;
    }
  }
  if (holder === undefined) return true;
  if ($el.find(FRAME).length > 0 || FRAME_NAME.test(el.attribs['class'] ?? '') || /^(?:header|footer)$/i.test(el.attribs['id'] ?? '') || FRAME_NAME.test(el.attribs['id'] ?? '')) return true;
  // Straight in `<main>`, a header with the heading of the page is the page's; a footer may be anyone's
  if (holder === 'main') return el.name === 'footer' || $el.find('h1, h2, h3, h4, h5, h6').length === 0;
  return el.name === 'footer' && /©|\bcopyright\b/i.test($el.text());
}

/** Whether a link is in the navigation, the header or the footer of the site; `known` remembers the headers and footers already judged */
export function isInSiteFrame($: CheerioAPI, el: Element, known: Map<Element, boolean>): boolean {
  if ($(el).closest(FRAME).length > 0) return true;
  return ($(el).parents('header, footer').toArray() as Element[]).some((box) => {
    let framed = known.get(box);
    if (framed === undefined) known.set(box, (framed = isSiteFrame($, box)));
    return framed;
  });
}
