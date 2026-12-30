/**
 * What a build or a request changes in a page's HTML without anyone editing it.
 *
 * Two pieces of HTML are compared by their normal form: the same text with
 * each such value replaced by a mark (`[hash]`, `[nonce]`). A piece whose
 * normal form did not change differs by noise only, and the caller counts it.
 *
 * Every pattern here names a value by where it stands (a `nonce` attribute, a
 * hashed script name, a `buildId` key) or by a shape no prose has (a UUID).
 * When in doubt a value is left in: noise shown as a change costs a glance, a
 * change taken for noise is one nobody sees. So the names of images are left
 * alone (a new hash there is a new picture), and so are dates in text, in
 * structured data and in `<time>`.
 *
 * What a tool says it generated needs no pattern: `generated-names.ts` reads
 * those names from the page, and gives what each is replaced by.
 */

export type NoiseKind =
  /** Spacing, attribute order, quotes, letter case of names */
  | 'formatting'
  /** Hashed names of scripts, styles and fonts */
  | 'asset-hash'
  /** Build and deployment ids */
  | 'build-id'
  /** `nonce` and `integrity` attributes, nonces in scripts */
  | 'nonce'
  /** CSRF tokens, session and request ids, view state */
  | 'token'
  /** Version or time in an asset's query string, and cache-buster parameters */
  | 'cache-buster'
  /** The time a page was made: in comments, in state, "3 minutes ago" */
  | 'timestamp'
  /** Class names and ids a tool generates */
  | 'generated-name'
  /** Styles a tool generates, with the same rules at another place in the sheet */
  | 'moved-style';

/** What to write in place of each generated name of one document (see `generated-names.ts`) */
export type GeneratedNames = ReadonlyMap<string, string>;

/** What kind of HTML a piece is, which decides what counts as noise in it */
export type PieceType = 'tag' | 'text' | 'comment' | 'script' | 'style' | 'data';

/** Told of each value replaced */
export type NoiseListener = (kind: NoiseKind, value: string) => void;

const HEX = /^[0-9a-f]+$/i;
const DIGITS = /^\d+$/;

/** Whether part of a file name is a content hash, as bundlers write them, and not a word or a version */
export function isHash(part: string): boolean {
  if (DIGITS.test(part)) return part.length >= 8;
  const digit = /\d/.test(part);
  if (HEX.test(part)) return part.length >= 6 && digit;
  if (part.length < 8 || !/^[A-Za-z0-9_-]+$/.test(part) || !/[A-Za-z]/.test(part)) return false;
  const upper = (part.match(/[A-Z]/g) ?? []).length;
  const lower = /[a-z]/.test(part);
  if (digit) return (upper > 0 && lower) || /\d[a-z]+\d/.test(part) || (upper > 0 && /\d[A-Z]+\d/.test(part));
  // Letters only: base64url hashes come in these lengths, and mix cases inside words
  return (part.length === 8 || part.length === 10) && upper >= 2 && lower && !/^(?:[A-Z][a-z]+)+$/.test(part) && /[A-Z]{2}|[a-z][A-Z].*[A-Z]/.test(part);
}

const SCRIPT_LIKE = 'm?js|cjs|css|map|woff2?|ttf|otf|eot|wasm|json';
const PICTURES = 'png|jpe?g|gif|webp|avif|svg|ico';
const ASSET = new RegExp(`\\.(?:(${SCRIPT_LIKE})|${PICTURES})(?![\\w(-])`, 'gi');
/** Where a URL starts, looking back from its extension */
const URL_EDGE = /[\s"'()<>=,;?#\\|{}[\]]/;
/** The longest file path looked at, so a page of one endless line stays cheap */
const LONGEST_PATH = 400;

/**
 * Folders only bundlers write to. A hash there needs less to be known by:
 * one in twelve of Vite's reads like a word (`TuerXxSc`).
 */
const BUNDLER_FOLDER = /\/(?:_nuxt|assets|_astro|_app\/immutable(?:\/\w+)?)\/$/;
const VITE_HASH = /^(|.*[-.])((?=.*[A-Z0-9])[A-Za-z0-9_-]{8})$/;
/** Turbopack names a chunk by its hash alone: `0wqvz2~gzszw.js` */
const TURBOPACK_FOLDER = /\/_next\/static\/chunks\/$/;
const TURBOPACK_HASH = /^((?:turbopack-)?)([0-9a-z_.~-]{12,17})$/;

/** The name in a bundler's folder with its hash replaced; undefined when it has none of that form */
function plainBundled(folder: string, name: string, note: (value: string) => void): string | undefined {
  const found = BUNDLER_FOLDER.test(folder)
    ? VITE_HASH.exec(name)
    : TURBOPACK_FOLDER.test(folder) && !/^(?:main|webpack|framework|polyfills|pages|\d+)-/.test(name)
      ? TURBOPACK_HASH.exec(name)
      : null;
  if (!found) return undefined;
  note(found[2]!);
  return `${found[1]}[hash]`;
}

/** `main.3f9a1c` to `main.[hash]`; the name without its extension */
function plainName(name: string, note: (value: string) => void): string {
  const swap = (value: string) => {
    note(value);
    return '[hash]';
  };
  const parts = name.split('.').map((part) => {
    // The hash behind a separator first: `main-5a79385877` as a whole looks like one too
    // Vite: name-BkX3-9_z, whose 8 characters may hold the separator
    const tail = part.slice(-8);
    if (part.length > 9 && /[-_]/.test(part.at(-9)!) && isHash(tail)) return part.slice(0, -8) + swap(tail);
    const cut = Math.max(part.lastIndexOf('-'), part.lastIndexOf('_'), part.lastIndexOf('~'));
    if (cut > 0 && isHash(part.slice(cut + 1))) return part.slice(0, cut + 1) + swap(part.slice(cut + 1));
    return isHash(part) ? swap(part) : part;
  });
  const joined = parts.join('.');
  // webpack: 1234-[hash], where the number belongs to the build as well
  return joined.replace(/^\d+(?=[-.]\[hash\])/, (id) => {
    note(id);
    return '[n]';
  });
}

/** Parameters that are never part of an address's meaning */
const BUSTERS = /([?&](?:amp;)?(?:_|ts|timestamp|cb|cachebuster|cache_?bust|nocache|no_cache|dpl|sid|sessionid|phpsessid|jsessionid|_wpnonce|nonce|csrf_?token)=)([^&"'\s#<>\\]+)/gi;

/** Hashed file names and cache-busters, wherever they stand in `text` */
function plainAssets(text: string, note: NoiseListener): string {
  let out = '';
  let from = 0;
  ASSET.lastIndex = 0;
  for (let found = ASSET.exec(text); found; found = ASSET.exec(text)) {
    const end = found.index;
    let start = end;
    while (start > from && end - start < LONGEST_PATH && !URL_EDGE.test(text[start - 1]!)) start--;
    let path = text.slice(start, end);
    if (found[1]) {
      const segments = path.split('/');
      const last = segments.length - 1;
      path = segments
        .map((segment, i) => {
          if (i === last) {
            const hash = (value: string) => note('asset-hash', value);
            return plainBundled(path.slice(0, path.length - segment.length), segment, hash) ?? plainName(segment, hash);
          }
          if (!(HEX.test(segment) && segment.length >= 7 && isHash(segment))) return segment;
          note('build-id', segment);
          return '[build]';
        })
        .join('/');
    }
    out += text.slice(from, start) + path + found[0];
    from = ASSET.lastIndex;
    // An asset's own query is a version or a time: ?ver=6.4.2, ?v=1719238, ?3f9a1c
    const query = /^\?[^"'\s#<>\\)]{1,300}/.exec(text.slice(from, from + 301))?.[0];
    if (query) {
      const plain = query
        .replace(/([?&](?:amp;)?(?:v|ver|version|t|time|h|hash|rev|build|bust|m|mtime)=)([^&]+)/gi, (_, name: string, value: string) => {
          note('cache-buster', value);
          return `${name}[v]`;
        })
        .replace(/^\?([\w.-]+)$/, (whole, value: string) => {
          if (!isHash(value) && !/^[\d.]+$/.test(value)) return whole;
          note('cache-buster', value);
          return '?[v]';
        });
      out += plain;
      from += query.length;
      ASSET.lastIndex = from;
    }
  }
  return (out + text.slice(from)).replace(BUSTERS, (_, name: string, value: string) => {
    note('cache-buster', value);
    return `${name}[v]`;
  });
}

/** Next.js puts the build id in a folder name: /_next/static/<id>/, /_next/data/<id>/ */
const NEXT_BUILD = /(\/_next\/(?:static|data)\/)(?!(?:chunks|css|media|development|runtime|webpack|image|pages)\/)([\w.~-]+)(?=\/)/g;

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const LONG_HEX = /\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{16,128}\b/gi;
const RELATIVE_TIME = /\b(?:\d+|an?|one|a few)\s+(?:second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b|\bjust now\b/gi;

function plainTokens(text: string, note: NoiseListener): string {
  const swap = (value: string) => {
    note('token', value);
    return '[id]';
  };
  return text.replace(UUID, swap).replace(LONG_HEX, swap);
}

const ISO_TIME = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const EPOCH = /\b1[5-9]\d{8}(?:\d{3})?(?:\.\d+)?\b/g;
const CLOCK = /\b\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?[ap]m)?\b/gi;
const WRITTEN_DATE =
  /\b(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\s+)?(?:(?:\d{1,2}\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?\d{4})\b|\b\d{4}[-/]\d{2}[-/]\d{2}\b/gi;
const TOOK = /\b\d+(?:\.\d+)?(?=\s?(?:seconds?|secs?|ms|milliseconds?|s|queries|MB|KB)\b)/gi;

function plainTimes(text: string, note: NoiseListener, everywhere: boolean): string {
  const swap = (value: string) => {
    note('timestamp', value);
    return '[time]';
  };
  const plain = text.replace(ISO_TIME, swap).replace(EPOCH, swap);
  // "Page generated 2026-12-25 in 0.2 seconds": in a comment every date is one
  return everywhere ? plain.replace(WRITTEN_DATE, swap).replace(CLOCK, swap).replace(TOOK, swap) : plain;
}

/** JSON or object keys whose value belongs to the build or the request, quotes perhaps escaped */
const STATE_KEY =
  /((?:\\*["'])?\b([\w-]*(?:nonce|csrf|xsrf)[\w-]*|build_?id|deployment_?id|session_?id|request_?id|trace_?id|correlation_?id|visitor_?id|access_?token|auth_?token|_?token|timestamp|generated_?at|rendered_?at|server_?time|now)(?:\\*["'])?\s*[:=]\s*)(\\*["'])([^"'\\]*)\3/gi;
const STATE_NUMBER = /((?:\\*["'])?\b(?:timestamp|generated_?at|rendered_?at|server_?time|now|ts)(?:\\*["'])?\s*[:=]\s*)(\d+(?:\.\d+)?)/gi;
/** A quoted id: one long word that mixes cases and digits, as nanoid and base64 give */
const QUOTED_ID = /(["'])(?=[A-Za-z_-]*\d)(?=[^A-Z"']*[A-Z])(?=[^a-z"']*[a-z])([A-Za-z0-9_-]{16,256}={0,2})(?=\\*["'])/g;
/** Cloudflare's challenge script: __CF$cv$params={r:'8f1…',t:'MTcz…'} */
const CLOUDFLARE = /(__CF\$cv\$params\s*=\s*)\{[^}]*\}/g;

function plainScript(text: string, note: NoiseListener): string {
  return text
    .replace(CLOUDFLARE, (whole, name: string) => {
      note('token', whole.slice(name.length));
      return `${name}[id]`;
    })
    .replace(STATE_KEY, (_, before: string, key: string, quote: string, value: string) => {
      const kind: NoiseKind = /nonce/i.test(key) ? 'nonce' : /build|deploy/i.test(key) ? 'build-id' : /time|now|_?at$/i.test(key) ? 'timestamp' : 'token';
      note(kind, value);
      return `${before}${quote}[${kind}]${quote}`;
    })
    .replace(STATE_NUMBER, (_, before: string, value: string) => {
      note('timestamp', value);
      return `${before}[time]`;
    })
    .replace(QUOTED_ID, (_, quote: string, value: string) => {
      note('token', value);
      return `${quote}[id]`;
    });
}

/** React's useId, Radix, Headless UI and React Aria number the elements of a render */
const RENDER_ID = /:[rR][0-9a-zA-Z]*:|«[rR][0-9a-zA-Z]*»|\b_[rR]_[0-9a-z]+_|\b(?<=react-aria-?)\d+(?:-\d+)*/g;

/** `Button_root__x3Yz9`, `css-1q2w3e`, `sc-bdVaJa` to the part a person wrote */
function plainClass(name: string, note: NoiseListener): string {
  const mixed = (tail: string) => (/[A-Z]/.test(tail) && /[a-z]/.test(tail)) || /\d[a-zA-Z]/.test(tail);
  const made = /^(css|jsx|svelte|astro|emotion|sc)-([A-Za-z0-9]{5,12})(-\d+)?$/.exec(name);
  if (made && (/\d/.test(made[2]!) || mixed(made[2]!))) {
    note('generated-name', made[2]!);
    return `${made[1]}-[hash]`;
  }
  const module = /^(.+__)([A-Za-z0-9_+-]{5,10})$/.exec(name);
  if (module && mixed(module[2]!)) {
    note('generated-name', module[2]!);
    return `${module[1]}[hash]`;
  }
  // next/font: __className_3f9a1c, __Inter_3f9a1c
  const font = /^(__[A-Za-z]\w*_)([0-9a-f]{6})$/.exec(name);
  if (font) {
    note('generated-name', font[2]!);
    return `${font[1]}[hash]`;
  }
  return name;
}

/** styled-components numbers its components in the order they were loaded: `data-styled.g36[id="…"]` */
const STYLED_GROUP = /(\bdata-styled\.g)(\d+)(?=\[id=)/g;

/** The generated names in CSS: in selectors, `@keyframes`, `animation` and styled-components' own markers */
function plainStyled(css: string, note: NoiseListener, generated: GeneratedNames | undefined): string {
  const named = generated
    ? css.replace(/[A-Za-z_][\w-]*/g, (word) => {
        const known = generated.get(word);
        if (known === undefined) return word;
        note('generated-name', word);
        return known;
      })
    : css;
  return named.replace(STYLED_GROUP, (_, before: string, group: string) => {
    note('generated-name', group);
    return `${before}[n]`;
  });
}

const SCOPE_ATTRIBUTE = /^(data-v-|data-astro-cid-|data-s-|data-svelte-h|_ngcontent-|_nghost-)(.*)$/;
const SECRET_NAME = /csrf|xsrf|authenticity|requestverification|viewstate|eventvalidation|_token$|^_?token$|nonce|sess(?:ion)?_?-?id|request_?-?id|trace_?-?id/i;
const DATED_NAME = /build-?(?:id|time)|timestamp|generated-?at|rendered-?at|deployment-?id/i;
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;

function plainTag(tag: string, note: NoiseListener, generated?: GeneratedNames): string {
  const head = /^<\/?([^\s/>]+)/.exec(tag);
  if (!head) return tag.replace(/\s+/g, ' ');
  const attributes: Array<[string, string | undefined]> = [];
  ATTRIBUTE.lastIndex = head[0].length;
  for (let found = ATTRIBUTE.exec(tag); found; found = ATTRIBUTE.exec(tag)) {
    const quoted = found[2];
    attributes.push([found[1]!.toLowerCase(), quoted === undefined ? undefined : /^["']/.test(quoted) ? quoted.slice(1, -1) : quoted]);
  }
  // `<meta name="csrf-token" content="…">`, `<input name="_token" value="…">`
  const secret = attributes.some(([name, value]) => (name === 'name' || name === 'id') && value !== undefined && SECRET_NAME.test(value));

  const plain = attributes.map(([name, value]) => {
    const scope = SCOPE_ATTRIBUTE.exec(name);
    if (scope && scope[2] !== undefined && (scope[2] !== '' || value)) {
      note('generated-name', scope[2] + (value ?? ''));
      return `${scope[1]}[hash]`;
    }
    if (value === undefined || value === '') return name;
    const swap = (kind: NoiseKind, whole: string) => {
      note(kind, whole);
      return `${name}="[${kind}]"`;
    };
    if (name === 'nonce' || name === 'integrity') return swap('nonce', value);
    if ((name === 'content' || name === 'value') && secret) return swap('token', value);
    if (name === 'data-emotion') {
      // The names of the styles in the sheet: `css 1q2w3e 9o8i7u`
      const [key, ...names] = value.trim().split(/\s+/);
      if (names.length > 0) note('generated-name', value);
      return `${name}="${[key, ...names.map(() => '[hash]')].join(' ')}"`;
    }
    if (name === 'data-cfemail') return swap('token', value);
    if (name.startsWith('data-') && SECRET_NAME.test(name)) return swap('token', value);
    if (name.startsWith('data-') && DATED_NAME.test(name)) return swap('build-id', value);
    if (name === 'class') {
      const names = value.split(/\s+/).filter(Boolean);
      const styled = names.some((one) => one.startsWith('sc-'));
      return `class="${names
        .map((one) => {
          const known = generated?.get(one);
          if (known !== undefined) {
            note('generated-name', one);
            return known;
          }
          // styled-components adds a second, bare hash beside its `sc-` name
          if (styled && /^[A-Za-z]{5,7}$/.test(one) && /[a-z][A-Z]/.test(one)) {
            note('generated-name', one);
            return '[hash]';
          }
          return plainClass(one, note);
        })
        .join(' ')}"`;
    }
    const spaced = value.replace(/\s+/g, ' ').trim();
    return `${name}="${plainHref(spaced, note)}"`;
  });
  return `${tag.startsWith('</') ? '</' : '<'}${head[1]!.toLowerCase()}${plain.sort().map((one) => ` ${one}`).join('')}>`;
}

/** An address, or any other attribute value, with its noise replaced */
export function plainHref(value: string, note: NoiseListener = ignore): string {
  const ids = value.replace(RENDER_ID, (id) => {
    note('generated-name', id);
    return '[id]';
  });
  return plainAddress(ids, note);
}

function plainAddress(value: string, note: NoiseListener): string {
  const built = value
    .replace(NEXT_BUILD, (_, before: string, id: string) => {
      note('build-id', id);
      return `${before}[build]`;
    })
    .replace(/(\/cdn-cgi\/l\/email-protection#)([0-9a-f]+)/gi, (_, before: string, id: string) => {
      note('token', id);
      return `${before}[id]`;
    });
  return plainAssets(built, note);
}

/**
 * A tag cut into its attributes, each with its normal form; joined, the texts
 * are the tag. For showing which part of a changed tag is the change.
 */
export function tagParts(tag: string, generated?: GeneratedNames): Array<{ text: string; key: string }> {
  const cut = tag.match(/^<\/?[^\s/>]+|\s+[^\s=/>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?|[\s\S]/g) ?? [];
  return cut.map((text) => ({ text, key: /^\s+\S/.test(text) ? plainTag(`<x${text}>`, ignore, generated) : text }));
}

const ignore: NoiseListener = () => {};

/** A piece of HTML with its noise replaced; two pieces with the same normal form say the same thing */
export function normalForm(piece: string, type: PieceType, note: NoiseListener = ignore, generated?: GeneratedNames): string {
  switch (type) {
    case 'tag':
      return plainTag(piece, note, generated);
    case 'text':
      return plainText(piece, note);
    case 'comment':
      return plainTimes(plainTokens(plainAddress(piece.replace(/\s+/g, ' ').trim(), note), note), note, true);
    case 'script':
      return plainTimes(plainTokens(plainAddress(plainScript(piece.replace(/\s+/g, ' ').trim(), note), note), note), note, false);
    case 'style':
      return plainStyled(plainAddress(piece.replace(/\s+/g, ' ').trim(), note), note, generated)
        .replace(/\.([A-Za-z_][\w-]*)/g, (_, name: string) => `.${plainClass(name, note)}`)
        .replace(/\[(data-v-|data-astro-cid-)([\w-]+)/g, (_, name: string, hash: string) => {
          note('generated-name', hash);
          return `[${name}[hash]`;
        });
    // Structured data is content: a new `dateModified` is a change
    case 'data':
      return piece.replace(/\s+/g, ' ').trim();
  }
}

/** Text a visitor reads: only what no writer types counts as noise */
export function plainText(text: string, note: NoiseListener = ignore): string {
  return plainTokens(text.replace(/\s+/g, ' ').trim(), note).replace(RELATIVE_TIME, (value) => {
    note('timestamp', value);
    return '[time]';
  });
}
