/** Font size of a result's title on a desktop results page, in CSS pixels */
export const TITLE_FONT_PX = 20;
/** Font size of a result's description on a desktop results page */
export const DESCRIPTION_FONT_PX = 14;

/** Arial's advance widths, in thousandths of the font size */
const ARIAL_WIDTHS: Array<[string, number]> = [
  ["'", 191],
  ['ijl\u2018\u2019', 222],
  ['|', 260],
  [' !,./:;I[]\\ft\u00a0\u0131\u0130', 278],
  ['()-`r{}\u201c\u201d\u00b7', 333],
  ['"\u2022', 355],
  ['*', 389],
  ['^', 469],
  ['Jcksvxyz', 500],
  ['#$0123456789?L_abdeghnopqu\u2013\u20ac', 556],
  ['+<=>~', 584],
  ['FTZ\u00df\u00f8', 611],
  ['&ABEKPSVXY', 667],
  ['CDHNRUw', 722],
  ['\u00a9\u00ae', 737],
  ['GOQ', 778],
  ['Mm', 833],
  ['%\u00e6', 889],
  ['W', 944],
  ['\u2014\u2026\u2122\u2192', 1000],
  ['@', 1015],
];

const WIDTHS = new Map<string, number>(
  ARIAL_WIDTHS.flatMap(([chars, width]) => [...chars].map((char): [string, number] => [char, width]))
);

/** Scripts and emoji drawn about one em wide */
const FULL_WIDTH =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\u3000-\u303f\uff01-\uff60]/u;

/**
 * Arabic and Hebrew letters, by their average advance in Arial over running
 * text. Joined Arabic letters are much narrower than Latin ones.
 */
const NARROW_SCRIPTS: Array<[RegExp, number]> = [
  [/\p{Script=Arabic}/u, 361],
  [/\p{Script=Hebrew}/u, 457],
];

/** A letter Arial draws at about the average lowercase width */
const DEFAULT_WIDTH = 556;

function charWidth(char: string): number {
  const known = WIDTHS.get(char);
  if (known !== undefined) return known;
  // Marks that join the letter before them take no room of their own
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: one code point is tested, and a joiner is one of those meant
  if (/^[\p{Mn}\u200b-\u200d\ufe0f]$/u.test(char)) return 0;
  if (FULL_WIDTH.test(char)) return 1000;
  const narrow = NARROW_SCRIPTS.find(([script]) => script.test(char));
  if (narrow) return narrow[1];
  // Arial draws an accented letter as wide as its base letter
  const base = char.normalize('NFD')[0];
  return WIDTHS.get(base) ?? DEFAULT_WIDTH;
}

/**
 * Width of a line of text in Arial at a font size, in CSS pixels.
 *
 * An estimate of what a results page draws: the font there is Arial on most
 * desktops, titles at 20px and descriptions at 14px, so the same text is wider
 * as a title than as a description.
 */
export function estimatePixelWidth(text: string, fontPx: number): number {
  let width = 0;
  for (const char of text) width += charWidth(char);
  return Math.round((width * fontPx) / 1000);
}
