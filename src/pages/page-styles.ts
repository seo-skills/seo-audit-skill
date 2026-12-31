/**
 * The `<style>` blocks of a page, by where they hold: a stylesheet inside a
 * declarative shadow root (`<template shadowrootmode>`) is about what is in that
 * root, and the page's own does not reach into one. What any other
 * `<template>` holds is drawn nowhere.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { inTemplate } from '../crawler/image-source.js';
import { oncePerDocument } from './page-document.js';

/** The `<template>` of a shadow root, or null for the page itself */
export type StyleScope = Element | null;

const hasShadowRoot = oncePerDocument(($: CheerioAPI): boolean => $('template[shadowrootmode]').length > 0);

/** The nearest shadow root an element or a `<style>` is in */
export function scopeOf($: CheerioAPI, el: AnyNode): StyleScope {
  if (!hasShadowRoot($)) return null;
  for (let at = el.parent; at; at = at.parent) {
    if ('name' in at && at.name === 'template' && 'shadowrootmode' in at.attribs) return at;
  }
  return null;
}

/** The page's `<style>` elements that a browser reads, in their order */
export const drawnStyles = oncePerDocument(($: CheerioAPI): readonly Element[] => $('style').toArray().filter((el) => !inTemplate(el)));

/** The CSS of a page's `<style>` blocks, joined for each scope that has one */
export const cssByScope = oncePerDocument(($: CheerioAPI): ReadonlyMap<StyleScope, string> => {
  const css = new Map<StyleScope, string>();
  for (const el of drawnStyles($)) {
    const scope = scopeOf($, el);
    const before = css.get(scope);
    css.set(scope, before === undefined ? $(el).text() : `${before}\n${$(el).text()}`);
  }
  return css;
});
