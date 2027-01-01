import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { writtenText } from './text-extractor.js';
import { FOR_SCREEN_READERS } from '../../a11y/visible-text.js';

const HIDDEN_FROM_READERS = '[aria-hidden="true"]';
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * A heading's own words, on one line: without the "#" of its anchor link and
 * other parts marked `aria-hidden`. A heading that is nothing but such parts
 * is still drawn, letter by letter where it is animated, and is read whole.
 * The style sheet of an icon in it is none of its words.
 */
export function headingText($: CheerioAPI, el: Element): string {
  const whole = oneLine(writtenText($, el));
  if ($(el).find(HIDDEN_FROM_READERS).length === 0) return whole;
  const read = $(el).clone();
  read.find(HIDDEN_FROM_READERS).remove();
  return oneLine(writtenText($, read.get(0)!)) || whole;
}

/** Whether nobody meets a heading: a class keeps it off the screen, and `aria-hidden` keeps all of it from a screen reader */
export function isForNobody($: CheerioAPI, el: Element): boolean {
  const heading = $(el);
  if (heading.closest(FOR_SCREEN_READERS).length === 0) return false;
  if (heading.closest(HIDDEN_FROM_READERS).length > 0) return true;
  return heading.clone().find(HIDDEN_FROM_READERS).remove().end().text().trim() === '';
}
