import type { AuditContext } from '../../types.js';
import { siteName } from '../../shared/site-name.js';
import { hostOf } from '../../crawler/scope.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isStopword } from '../content/utils/stopwords.js';
import { listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted, every } from '../count.js';

/**
 * Generic or non-descriptive alt text patterns
 */
export const GENERIC_ALT_PATTERNS = [
  'image',
  'picture',
  'photo',
  'img',
  'pic',
  'graphic',
  'icon',
  'link',
  'arrow',
  'logo',
  'banner',
  'untitled',
  'screenshot',
  'screen shot',
  'placeholder',
  'test',
  'undefined',
  'null',
  'none',
  'blank',
  'spacer',
  '.',
  '-',
  '_',
];

/**
 * The same in Turkish and German, for sites in those: "Görsel 1", "Vorschaubild 3".
 * Apart from the list above, which also judges link text. Kept short: a word is
 * here only when it names a kind of picture and never what one shows.
 */
const GENERIC_WORDS = new Set([
  ...GENERIC_ALT_PATTERNS.filter((word) => /^\p{L}+$/u.test(word)),
  'thumbnail', 'media', 'chevron',
  'görsel', 'gorsel', 'resim', 'fotoğraf', 'fotograf', 'foto', 'ikon', 'simge', 'ok', 'önizleme', 'adsız',
  'bild', 'medien', 'vorschaubild', 'symbol', 'pfeil',
]);

/** Words that say no more only beside a word for a picture: "product image", "Product 1 Image", "ürün görseli"; alone each can be a name */
const QUALIFIERS = new Set(['product', 'ürün', 'urun', 'produkt']);
/** "Image of the …" in Turkish: it needs the word before it */
const POSSESSED = new Set(['görseli', 'gorseli', 'resmi', 'fotoğrafı', 'fotografi']);

/** Which way an arrow points, which describes no more than "arrow" does; "rigth" is on real pages */
const DIRECTIONS = new Set(['right', 'rigth', 'left', 'up', 'down', 'sağ', 'sol', 'yukarı', 'aşağı', 'rechts', 'links', 'oben', 'unten']);
const ARROWS = new Set(['arrow', 'chevron', 'ok', 'pfeil']);
/** Drawings that say nothing of their own; a logo or a photo does */
const DECORATIVE = new Set([...ARROWS, 'icon', 'ikon', 'simge', 'symbol', 'spacer', 'blank']);

export const wordsOf = (alt: string): string[] => alt.normalize('NFC').replace(/\u0307/g, '').match(/\p{L}+|\d+/gu) ?? [];

/** Whether an alt holds nothing but generic words, numbers and the way an arrow points: "Görsel 1", "arrow rigth", "image (116)" */
export function isOnlyGeneric(words: string[]): boolean {
  const arrow = words.some((word) => ARROWS.has(word));
  const ofProduct = words.some((word) => QUALIFIERS.has(word));
  const isGeneric = (word: string) => GENERIC_WORDS.has(word) || (ofProduct && POSSESSED.has(word));
  return (
    words.some(isGeneric) &&
    words.every((word, i) => isGeneric(word) || QUALIFIERS.has(word) || (i > 0 && /^\d+$/.test(word)) || (arrow && DIRECTIONS.has(word)))
  );
}

/** A file name left as the alt: with its type ("hero.png"), or as a screenshot tool or a design tool writes it */
const FILE_NAME = [
  /[\p{L}\p{N})\]_-]\.(?:png|jpe?g|webp|gif|svg|avif|bmp|tiff?|heic)$/iu,
  /^(img|dsc|pic|photo|image|screenshot)[_-]?\d+/i,
  /^_?(?:[a-z]{2,4})_\d{4,}$/i, // FLB_4394, _MG_0127
  /^(?:screen ?shot|ekran (?:resmi|görüntüsü|alıntısı)|bildschirm\u00ad?foto)[\s_-]+\d/i,
  /^adsız tasarım(?:[\s_-]*\(?\d+\)?)*$/i,
];

/** What a template prints where its text is missing: "[unpopulated]", "{{ image.alt }}", "%alt%" */
const UNFILLED = /^(?:\[[\p{L}_.-]+\]|\{\{.*\}\}|\$\{.*\}|<%.*%>|%[a-z_.]+%)$/iu;

/**
 * An identifier, as storage services name their files: one long run without a
 * space that keeps changing between small letters, capitals and digits. Words
 * joined by hyphens ("Galaxy-S27-Ultra-Kamera-4K") change now and then.
 */
function isIdentifier(alt: string): boolean {
  if (!/^[\w-]{20,}$/.test(alt)) return false;
  const changes = alt.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g)?.length ?? 0;
  return changes / alt.length >= 0.2;
}

const EMPTY_ALT_ADVICE = 'Write alt="" if it only decorates. If it is all a link or button holds, say what that does instead';

/**
 * One word this large a part of the alt is stuffing. A long description repeats
 * "the" or a product name without being one.
 */
const STUFFED_SHARE = 1 / 3;

/** Articles, prepositions and "and" of three letters or more, which a sentence repeats; the English ones are the stopword list's */
const FUNCTION_WORDS = new Set(
  ('een het van met voor der die das den dem des ein eine einen einem einer und mit von für auf les des une dans pour avec sur par ' +
    'los las una del con por para der gli che per nel della dei uma com dos das ile için bir').split(' ')
);

/** The names the site gives itself: its address, `og:site_name`, and an organization's in its structured data */
function siteNames(context: AuditContext): Set<string> {
  const { $ } = context;
  const names = [siteName(hostOf(finalUrlOf(context))), $('meta[property="og:site_name" i]').attr('content')];
  $('script[type="application/ld+json" i]').each((_, el) => {
    for (const [, name] of $(el).text().matchAll(/"@type"\s*:\s*"(?:Organization|Corporation|WebSite)"\s*,\s*"name"\s*:\s*"([^"\\]+)"/g)) names.push(name);
  });
  return new Set(names.flatMap((name) => (name?.trim() ? [name.trim().toLowerCase()] : [])));
}

/**
 * Whether a repeated word is the first of several names, in a text that writes
 * other words small: "a grid showing Magic Media, Magic Grab and Magic Design"
 */
function startsNames(alt: string, word: string): boolean {
  const written = alt.split(/\s+/);
  const followed = new Set<string>();
  for (const [at, text] of written.entries()) {
    if (text.toLowerCase() !== word) continue;
    const next = written[at + 1] ?? '';
    if (!/^\p{Lu}/u.test(text) || !/^\p{Lu}/u.test(next) || followed.has(next)) return false;
    followed.add(next);
  }
  return written.filter((text) => /^\p{Ll}{4,}/u.test(text)).length >= 3;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Rule: Check alt text quality
 * Warns if alt text is generic, a file name, or stuffed with keywords.
 *
 * A short alt is often the right one ("Visa", "SMS", a brand of two letters),
 * and a long one is images-alt-length's finding. The site's own name is one,
 * whatever word it is: "Logo" on the site of a company called Logo. So is a
 * title the page writes too, though it repeats a word.
 */
export const altQualityRule = defineRule({
  id: 'images-alt-quality',
  name: 'Image Alt Text Quality',
  description: 'Checks that image alt text is descriptive and not generic like "image" or "photo"',
  category: 'images',
  weight: 15,
  run: (context: AuditContext) => {
    const { images } = context;

    // Only check images that have alt attributes
    const imagesWithAlt = images.filter((img) => img.hasAlt);

    if (imagesWithAlt.length === 0) {
      return pass(
        'images-alt-quality',
        'No images with alt attributes to evaluate',
        { imageCount: 0 }
      );
    }

    const issues: Array<{
      src: string;
      alt: string;
      issue: string;
      fix?: string;
    }> = [];

    const own = siteNames(context);
    /** Titles and link texts of the page; read for an alt that looks stuffed */
    let titles: Set<string> | undefined;
    const isTitle = (alt: string): boolean => {
      titles ??= new Set(context.$('title, h1, h2, h3, h4, a, cite, figcaption').toArray().map((el) => oneLine(context.$(el).text())));
      return titles.has(oneLine(alt));
    };

    for (const img of imagesWithAlt) {
      const alt = img.alt.trim().toLowerCase();

      // Skip empty alt (handled by alt-present rule)
      if (!alt) {
        continue;
      }

      if (own.has(alt)) continue;

      // Punctuation alone ("-", ".", "...") describes nothing
      if (alt !== '' && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(alt)) {
        issues.push({ src: img.src, alt: img.alt, issue: 'Alt text has no words' });
        continue;
      }

      // A bare number ("1", "#2", "03.") is a position in a list or a file
      // name; "24/7" and "50%" say something
      if (/^[\s#._()-]*\d+[\s._()-]*$/.test(alt)) {
        issues.push({ src: img.src, alt: img.alt, issue: 'Alt text is only a number' });
        continue;
      }

      // Check for generic patterns
      const isGeneric = GENERIC_ALT_PATTERNS.some(
        (pattern) => alt === pattern || new RegExp(`^${pattern.replace(/[.]/g, '\\.')} ?\\d+$`).test(alt)
      );

      const words = wordsOf(alt);
      if (isGeneric || isOnlyGeneric(words)) {
        issues.push({
          src: img.src,
          alt: img.alt,
          issue: 'Generic or non-descriptive alt text',
          ...(words.some((word) => DECORATIVE.has(word)) && { fix: EMPTY_ALT_ADVICE }),
        });
        continue;
      }

      // Check for file name patterns (e.g., "IMG_1234.jpg", "DSC_0001")
      if (FILE_NAME.some((pattern) => pattern.test(alt))) {
        issues.push({
          src: img.src,
          alt: img.alt,
          issue: 'Alt text appears to be a file name',
        });
        continue;
      }

      if (UNFILLED.test(alt) || isIdentifier(img.alt.trim())) {
        issues.push({ src: img.src, alt: img.alt, issue: UNFILLED.test(alt) ? 'Alt text is a template placeholder that was not filled in' : 'Alt text is a machine-made identifier' });
        continue;
      }

      // Check for keyword stuffing (repeated words)
      const written = alt.split(/\s+/);
      const wordCounts = new Map<string, number>();
      for (const word of written) {
        if (word.length > 2 && !FUNCTION_WORDS.has(word) && !isStopword(word)) {
          wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
        }
      }
      const maxRepeat = Math.max(...Array.from(wordCounts.values()), 0);
      if (maxRepeat > 3 && written.length > 5 && maxRepeat / written.length >= STUFFED_SHARE && !isTitle(alt) && !startsNames(img.alt.trim(), [...wordCounts].find(([, count]) => count === maxRepeat)![0])) {
        issues.push({
          src: img.src,
          alt: img.alt,
          issue: 'Alt text may contain keyword stuffing',
        });
      }
    }

    if (issues.length > 0) {
      const percentage = ((issues.length / imagesWithAlt.length) * 100).toFixed(1);

      return warn(
        'images-alt-quality',
        `Found ${counted(issues.length, 'image')} with low-quality alt text (${percentage}% of images with alt)`,
        {
          issueCount: issues.length,
          totalImagesWithAlt: imagesWithAlt.length,
          issues: listed(issues),
          suggestion:
            'Say what each image shows. One that only decorates, such as an arrow or an icon beside its own label, gets an empty alt (alt=""), not a description; if it is all a link or button holds, say what that does',
        }
      );
    }

    return pass(
      'images-alt-quality',
      `${every(imagesWithAlt.length, 'image')} ${imagesWithAlt.length === 1 ? 'has' : 'have'} quality alt text`,
      { totalImagesWithAlt: imagesWithAlt.length }
    );
  },
});
