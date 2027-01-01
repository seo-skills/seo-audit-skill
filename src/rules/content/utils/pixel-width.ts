/** Font size of a result's title on a desktop results page, in CSS pixels */
export const TITLE_FONT_PX = 20;
/** Font size of a result's description on a desktop results page */
export const DESCRIPTION_FONT_PX = 14;

/** A title or a description as a results page writes it: a line break or several spaces in the HTML are one space */
export const onOneLine = (text: string): string => text.replace(/[ \t\n\r\f]+/g, ' ').trim();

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

/**
 * Arial's kerning: how much closer the letters after the first one are drawn,
 * in thousandths of the font size. Browsers apply it to a results page, and it
 * takes about 6px off a title with two "Yo" in it.
 */
const ARIAL_KERNING: Array<[string, Array<[string, number]>]> = [
  [' ', [['A', 55], ['TY', 18]]],
  ['1', [['1', 74]]],
  ['A', [[' ', 55], ['TVY', 74], ['W', 37], ['vwy', 18]]],
  ['F', [[',.', 111], ['A', 55]]],
  ['L', [[' y', 37], ['TVWY', 74]]],
  ['P', [[' ', 18], [',.', 129], ['A', 74]]],
  ['R', [['TVWY', 18]]],
  ['T', [[' O', 18], [',.:;aceos', 111], ['-wy', 55], ['A', 74], ['iru', 37]]],
  ['V', [[',.', 92], ['-eo', 55], [':;ruy', 37], ['Aa', 74], ['i', 18]]],
  ['W', [[',.', 55], ['-:;eoru', 18], ['Aa', 37], ['y', 9]]],
  ['Y', [[' ', 18], [',.', 129], ['-eoq', 92], [':uv', 55], [';', 65], ['Aap', 74], ['i', 37]]],
  ['f', [['f', 18]]],
  ['r', [[',.', 55]]],
  ['v', [[',.', 74]]],
  ['w', [[',.', 55]]],
  ['y', [[',.', 74]]],
];

const KERNING = new Map<string, number>(
  ARIAL_KERNING.flatMap(([first, after]) => after.flatMap(([chars, by]) => [...chars].map((char): [string, number] => [first + char, by])))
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
  let before = '';
  for (const char of text) {
    width += charWidth(char) - (KERNING.get(before + char) ?? 0);
    before = char;
  }
  return Math.round((width * fontPx) / 1000);
}
