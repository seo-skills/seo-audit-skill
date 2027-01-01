import type { AuditContext } from '../../types.js';
import { imageFileName, sourceFile } from '../../crawler/image-proxy.js';
import { registrableDomain } from '../../crawler/scope.js';
import { LISTED, listed } from './markup.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/** A number and nothing else, or with the size a CMS made it in: 12345.jpg, 12345_mini.jpg */
const NUMBER_NAME = /^\d+(?:_(?:mini|thumb|small|large))?\.(jpg|png|gif|webp|avif)/i;

/**
 * Patterns that indicate poor filename quality
 */
const BAD_FILENAME_PATTERNS = [
  /^IMG[_-]?\d+/i, // IMG_001, IMG-001
  /^DSC[_-]?\d+/i, // DSC_001 (camera default)
  /^DCIM[_-]?\d+/i, // DCIM folder naming
  /^image\d*\.(jpg|png|gif|webp|avif)/i, // image.jpg, image1.jpg
  /^photo\d*\.(jpg|png|gif|webp|avif)/i, // photo.jpg
  /^screenshot[_-]?\d*(?:\.\w+)?$/i, // screenshot, screenshot_1, not screenshot-editor.png
  /^screenshot[\s_-]+\d{4}-?\d\d-?\d\d[\s_-]+(?:at[\s_-]+)?\d/i, // the date and time macOS and Android write, whatever follows them
  /^untitled/i, // untitled
  /^unnamed/i, // unnamed
  NUMBER_NAME,
  /^[a-f0-9]{32}\./i, // MD5 hash filenames
  /^[a-f0-9-]{36}\./i, // UUID filenames
];

/** Words that name a kind of file and not what it shows: English, and Turkish and German for sites in those */
const GENERIC_WORDS = new Set([
  'image', 'images', 'img', 'photo', 'picture', 'pic', 'screenshot', 'untitled', 'unnamed',
  'görsel', 'gorsel', 'görüntü', 'goruntu', 'görüntüsü', 'goruntusu', 'resim', 'resmi', 'foto', 'fotoğraf', 'fotograf', 'adsız', 'adsiz',
  'bild', 'bildschirmfoto', 'unbenannt',
]);
/** Layer names a design tool numbers by itself; without the number one can be a real name (a photo frame) */
const LAYER_WORDS = new Set(['frame', 'group', 'rectangle', 'vector', 'layer', 'artboard']);
/** Words that add nothing beside one of those: "Screenshot 2025-05-29 at 16.19.png", "Adsız tasarım (3)" */
const EMPTY_WORDS = new Set(['at', 'am', 'pm', 'from', 'um', 'copy', 'kopya', 'kopyası', 'kopie', 'screen', 'shot', 'ekran', 'tasarım', 'tasarim', 'design', 'png', 'jpg', 'jpeg', 'webp']);

const FILE_TYPE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)$/i;
/** An id a CMS puts before the uploaded name: "65ea489808fe9df99e9c2511_image 42.avif" */
const ID_PREFIX = /^(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})_(?=.)/i;
/** What WordPress and others add to the uploaded name: "-1024x538", "-scaled", "-e1759837165339", "@2x" */
const SIZE_SUFFIX = /(?:-\d+x\d+|-scaled|-e\d{13}|@\dx)$/i;
/** A hash or an id on its own, 16 hexadecimal digits or more with a number among them; Medium writes "1*Ki4zTPyTqv2h6FnkzokfZw" */
const HASH = /^(?=.*\d)[a-f0-9]{16,}$|^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$|^\d\*[\w-]{10,}$/i;

/** Whether a name holds only generic words and numbers, or is a hash */
function saysNothing(filename: string): boolean {
  const typed = FILE_TYPE.test(filename);
  let name = filename.normalize('NFC').replace(/\u00ad/g, '').replace(FILE_TYPE, '').replace(ID_PREFIX, '');
  while (SIZE_SUFFIX.test(name)) name = name.replace(SIZE_SUFFIX, '');
  if (HASH.test(name)) return true;
  // Without a type it is an address, "/avatar/12", not a file someone named
  if (!typed) return false;
  const words = name.toLocaleLowerCase('en').replace(/\u0307/g, '').match(/\p{L}+|\d+/gu) ?? [];
  const numbered = words.some((word) => /^\d/.test(word));
  const isGeneric = (word: string) => GENERIC_WORDS.has(word) || (numbered && LAYER_WORDS.has(word));
  return words.some(isGeneric) && words.every((word) => /^\d/.test(word) || isGeneric(word) || EMPTY_WORDS.has(word));
}

const CAMERA_NUMBER = /^(?:IMG|DSC|DCIM)[_-]?\d+/i;
/** What an editor or a CMS adds to a camera's name */
const EDITED = new Set(['edited', 'edit', 'scaled', 'rotated', 'final', 'crop', 'cropped', 'resized', 'small', 'large', 'thumb', 'düzenlendi', 'bearbeitet']);

/** Whether words someone wrote follow a camera's number: "img_4235-2-ukraine-response2.jpg", not "IMG_4235-edited.jpg" */
function describesAfterNumber(filename: string): boolean {
  if (!CAMERA_NUMBER.test(filename)) return false;
  const words = filename.replace(CAMERA_NUMBER, '').replace(FILE_TYPE, '').toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.some((word) => word.length >= 4 && !EDITED.has(word) && !GENERIC_WORDS.has(word) && !EMPTY_WORDS.has(word));
}

/**
 * Check if filename is descriptive
 */
function hasDescriptiveFilename(
  filename: string
): { isGood: boolean; issue?: string } {
  for (const pattern of BAD_FILENAME_PATTERNS) {
    if (pattern.test(filename) && !describesAfterNumber(filename)) {
      return { isGood: false, issue: 'Non-descriptive filename pattern' };
    }
  }

  return saysNothing(filename) || NUMBER_NAME.test(filename.replace(ID_PREFIX, '')) ? { isGood: false, issue: 'Non-descriptive filename pattern' } : { isGood: true };
}

/** A name a CMS or an image service writes by itself: a hash, a UUID, or a width: "image_540.webp" */
function isGenerated(filename: string): boolean {
  const name = filename.replace(FILE_TYPE, '');
  return HASH.test(name) || ID_PREFIX.test(name) || /^image[_-]\d{2,4}w?$/i.test(name);
}

/** Whether a file is on another registrable domain than the page: `secure.gravatar.com` on `ikas.com`, not `cms.ikas.com` */
function isElsewhere(file: string, page: string): boolean {
  try {
    const [own, other] = [new URL(page).hostname, new URL(file).hostname];
    return (registrableDomain(other) ?? other) !== (registrableDomain(own) ?? own);
  } catch {
    return false;
  }
}

const SHOWN_HOSTS = 3;
/** Each host with its number of files, the most first */
function hostsOf(files: Iterable<string>): Array<{ host: string; files: number }> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const { host } = new URL(file);
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return [...counts].map(([host, count]) => ({ host, files: count })).sort((a, b) => b.files - a.files || a.host.localeCompare(b.host));
}

/** What the result says of the files on other domains; curly quotes hold the hosts, so pages with others group as one finding */
function notJudged(files: ReadonlySet<string>, hosts: ReturnType<typeof hostsOf>): string {
  const named = hosts.slice(0, SHOWN_HOSTS).map(({ host, files: count }) => `${host}: ${count}`).join(', ');
  const more = hosts.length > SHOWN_HOSTS ? `, and ${counted(hosts.length - SHOWN_HOSTS, 'more host')}` : '';
  return `${counted(files.size, 'image')} hosted on another domain ${agree(files.size, 'was', 'were')} not judged (“${named}${more}”): this audit cannot tell whether the site chose ${agree(files.size, 'its name', 'their names')}`;
}

const SHOWN_NAME = 80;
/** A file name for a message; curly quotes hold it, which report grouping reads over */
const quoted = (name: string): string => `“${(name.length > SHOWN_NAME ? `${name.slice(0, SHOWN_NAME)}…` : name).replace(/[“”]/g, '"')}”`;

/**
 * Rule: Check for descriptive image filenames
 *
 * A short name is not a vague one: `de.svg` is a flag and `x.svg` a logo. The
 * name judged is that of the file: an image service (`/_next/image?url=…`)
 * is asked for one by its address. A file counts once, however many places or
 * widths of a service the page shows it in.
 *
 * A file on another registrable domain (Gravatar, Medium, Sanity) is not
 * judged: the page does not say whether that service named it or, as in a
 * site's own storage on a second domain, the site did. The result says how many
 * there are and on which hosts. A page with no other image is not measured, as
 * `not-applicable`: it has no file name this rule judges.
 */
export const filenameQualityRule = defineRule({
  id: 'images-filename-quality',
  name: 'Image Filename Quality',
  description: 'Checks for descriptive image filenames (not IMG_001.jpg)',
  category: 'images',
  weight: 5,
  run: (context: AuditContext) => {
    const { images } = context;

    if (images.length === 0) {
      return pass('images-filename-quality', 'No images found on page', {
        imageCount: 0,
      });
    }

    const poorFilenames: Array<{
      src: string;
      filename: string;
      issue: string;
    }> = [];

    /** Files on other domains, whose names the site may not have chosen */
    const elsewhere = new Set<string>();
    /** Each source file, to the first address the page has for it */
    const files = new Map<string, string>();
    const poorFiles = new Set<string>();
    for (const img of images) {
      const file = sourceFile(img.src);
      if (isElsewhere(file, context.url)) {
        elsewhere.add(file);
        continue;
      }
      const filename = imageFileName(img.src);
      // An address that ends in "/" has no file name to judge
      if (!filename) continue;
      const src = files.get(file) ?? img.src;
      files.set(file, src);
      const { isGood, issue } = hasDescriptiveFilename(filename);

      if (!isGood && issue) {
        poorFiles.add(file);
        poorFilenames.push({ src, filename, issue });
      }
    }

    const hosts = hostsOf(elsewhere);
    const leftOut = elsewhere.size > 0 ? `; ${notJudged(elsewhere, hosts)}` : '';
    const others = { ...(elsewhere.size > 0 && { otherDomainFiles: elsewhere.size, otherDomainHosts: hosts.slice(0, LISTED) }) };
    if (files.size === 0 && elsewhere.size === 0) {
      return notMeasured('images-filename-quality', 'No image address on the page ends in a file name', { totalImages: images.length, totalFiles: 0 }, 'not-applicable');
    }
    if (files.size === 0) {
      return notMeasured(
        'images-filename-quality',
        notJudged(elsewhere, hosts),
        { totalImages: images.length, totalFiles: 0, ...others },
        'not-applicable'
      );
    }
    if (poorFilenames.length > 0) {
      const percentage = ((poorFiles.size / files.size) * 100).toFixed(
        1
      );
      return warn(
        'images-filename-quality',
        `Found ${counted(poorFiles.size, 'image file')} with non-descriptive filenames (${percentage}%)${poorFiles.size === 1 ? `: ${quoted(poorFilenames[0]!.filename)}` : ''}${leftOut}`,
        {
          poorFilenameCount: poorFiles.size,
          totalImages: images.length,
          totalFiles: files.size,
          ...others,
          images: listed(poorFilenames),
          suggestion:
            'Use descriptive filenames like "red-running-shoes.jpg" instead of "IMG_001.jpg". It matters for images meant to be found in image search, not for icons and decoration' +
            (poorFilenames.some(({ filename }) => isGenerated(filename))
              ? '. Where the CMS or an image service wrote the name (a hash, "image_540.webp"), set the name in the CMS, or upload the file again under a descriptive one'
              : ''),
        }
      );
    }

    return pass(
      'images-filename-quality',
      `${every(files.size, 'image file')} ${files.size === 1 ? 'has a descriptive filename' : 'have descriptive filenames'}${leftOut}`,
      { totalImages: images.length, totalFiles: files.size, ...others }
    );
  },
});
