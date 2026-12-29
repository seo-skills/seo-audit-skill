/**
 * Whether a file's name carries a hash of its content, as build tools write
 * it: `app-Bbl3T5xM.js`, `main.3f9c1a7e.css`, `chunk-7QWE3KLD.js`. A changed
 * file gets a new name, so a browser never has to ask whether the old one is
 * still good.
 *
 * A name proves nothing by itself, so only the shapes build tools make are
 * taken. Words, dates, versions, sizes, photo and record ids are not hashes. A
 * hash that is not recognised is treated as a file without one, which only
 * leaves the file unjudged.
 */

/** Digest lengths build tools cut to, in hex digits; 24 is left out, the length of a database record id */
const HEX_LENGTHS = new Set([8, 10, 12, 16, 20, 32, 40, 64]);

/** A file named by its digest alone, from this length: a shorter one is as likely an id, and an image's needs a whole MD5 */
const MIN_BARE_HEX = { code: 16, media: 32 };

const CODE_FILE = /\.(?:m?js|css|woff2?|ttf|otf)$/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** `iPhone15`, `HowToUse`, `Web3Apps`: capitals that start words, and numbers */
const WORDS = /^(?:[A-Z]?[a-z]+|\d+)+$/;

function isHexDigest(token: string): boolean {
  // Digits alone are a date, a timestamp or an id; letters alone may be a word
  return HEX_LENGTHS.has(token.length) && /^[0-9a-f]+$/.test(token) && /\d/.test(token) && /[a-f]/.test(token);
}

/**
 * The eight characters Vite and Rollup (base64url) and esbuild (base32) add,
 * told from words and codes by how often they change between lower case,
 * capitals and digits. A capital that starts a word is not counted.
 */
function isShortHash(token: string): boolean {
  if (!/^[\w-]{8}$/.test(token)) return false;
  const kinds = [...token.replace(/[-_]/g, '')].map((char) => (/[a-z]/.test(char) ? 'a' : /[A-Z]/.test(char) ? 'A' : '0'));
  let changes = 0;
  for (let i = 1; i < kinds.length; i++) {
    if (kinds[i] !== kinds[i - 1] && !(kinds[i - 1] === 'A' && kinds[i] === 'a')) changes++;
  }
  return changes >= 3 || (changes === 2 && kinds.length === token.length && !WORDS.test(token));
}

/** @param url - The file's address; only its name is read, not its folders or query */
export function hasContentHash(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const name = new URL(url).pathname.split('/').pop()!;
  const stem = name.replace(/(?:\.min)?\.[a-z0-9]+$/i, '');
  if (stem === name || UUID.test(name)) return false;
  if (isHexDigest(stem)) return stem.length >= (CODE_FILE.test(name) ? MIN_BARE_HEX.code : MIN_BARE_HEX.media);
  // The hash ends the name, after a dot or a dash; a photo's id follows an underscore
  if (isHexDigest(stem.match(/[.-]([0-9a-f]+)$/)?.[1] ?? '')) return true;
  // This one may hold a dash itself, so it is taken by its length. Not from an
  // image or a video: editors end those names in codes of the same shape
  return CODE_FILE.test(name) && /[.-]/.test(stem.at(-9) ?? '') && isShortHash(stem.slice(-8));
}
