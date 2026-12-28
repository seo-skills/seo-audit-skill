/**
 * How many characters of a script or stylesheet minification would remove.
 *
 * An estimate, not a minifier: comments are dropped, runs of whitespace are
 * dropped where no token needs them, and string, template and regular
 * expression literals are kept as written. Renaming and other rewrites are
 * not counted, so the estimate errs low, which is the safe side for a check
 * that warns about unminified files.
 *
 * It runs on the text the render's coverage already delivered, while the page
 * is in memory; only the resulting count travels on.
 */

/** Characters that can be part of a name or number; two of these need a separator */
function isWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 36 || // $
    code === 95 || // _
    code === 92 || // backslash (unicode escapes in names)
    code > 127
  );
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11 || code === 0xa0 || code === 0xfeff;
}

/**
 * Reads template literal text from `from` to the backtick that ends it or the
 * `${` that opens an expression, and says which it was
 */
function skipTemplateText(text: string, from: number): { end: number; opens: boolean } {
  for (let i = from; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 92) i++;
    else if (code === 96) return { end: i + 1, opens: false };
    else if (code === 36 && text.charCodeAt(i + 1) === 123) return { end: i + 2, opens: true };
  }
  return { end: text.length, opens: false };
}

/** Index just past the quoted literal starting at `start` (the quote itself) */
function skipQuoted(text: string, start: number): number {
  const quote = text.charCodeAt(start);
  let i = start + 1;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 92) {
      i += 2;
      continue;
    }
    i++;
    if (code === quote) break;
    // An unterminated string ends at the line end
    if (code === 10) break;
  }
  return Math.min(i, text.length);
}

/** Index just past a regular expression literal starting at `start` (the slash) */
function skipRegex(text: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 92) {
      i += 2;
      continue;
    }
    if (code === 10) return i;
    if (code === 91) inClass = true;
    else if (code === 93) inClass = false;
    else if (code === 47 && !inClass) {
      i++;
      while (i < text.length && isWordChar(text.charCodeAt(i))) i++;
      return i;
    }
    i++;
  }
  return i;
}

/** Words after which a slash starts a regular expression, not a division */
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

/**
 * Characters a minified copy of `text` would keep: the length after
 * comments and unneeded whitespace are removed.
 *
 * @param text - The file's source
 * @param kind - `js` for scripts, `css` for stylesheets
 */
export function minifiedLength(text: string, kind: 'js' | 'css'): number {
  let kept = 0;
  let i = 0;
  /** Last kept non-space character, 0 at the start */
  let previous = 0;
  /** The last kept word, to tell a regex from a division after a keyword */
  let lastWord = '';
  let pendingSpace = false;
  /** Open braces inside each `${...}` being read, innermost last: templates nest */
  const templates: number[] = [];
  const n = text.length;

  const keep = (from: number, to: number): void => {
    if (to <= from) return;
    if (pendingSpace) {
      // A separator survives only between two characters that would merge
      const next = text.charCodeAt(from);
      const needed =
        (isWordChar(previous) && isWordChar(next)) ||
        (kind === 'js' && (previous === 43 || previous === 45) && previous === next) || // a + +b, a - -b
        // CSS: around '+' too, which calc() needs spaced
        (kind === 'css' && previous !== 0 && !'{};:,>~('.includes(String.fromCharCode(previous)) && !'{};:,>~)'.includes(String.fromCharCode(next)));
      if (needed) kept++;
      pendingSpace = false;
    }
    kept += to - from;
    previous = text.charCodeAt(to - 1);
  };

  while (i < n) {
    const code = text.charCodeAt(i);
    if (isSpace(code)) {
      pendingSpace = true;
      i++;
      continue;
    }
    // Comments
    if (code === 47 && text.charCodeAt(i + 1) === 42) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      pendingSpace = true;
      continue;
    }
    if (kind === 'js' && code === 47 && text.charCodeAt(i + 1) === 47) {
      const end = text.indexOf('\n', i + 2);
      i = end < 0 ? n : end;
      pendingSpace = true;
      continue;
    }
    if (kind === 'js' && (code === 96 || (code === 125 && templates[templates.length - 1] === 0))) {
      // A template literal starts, or goes on after an expression in it
      if (code === 125) templates.pop();
      const { end, opens } = skipTemplateText(text, i + 1);
      keep(i, end);
      if (opens) templates.push(0);
      lastWord = '';
      i = end;
      continue;
    }
    if (templates.length > 0) {
      if (code === 123) templates[templates.length - 1]++;
      else if (code === 125) templates[templates.length - 1]--;
    }
    // Literals are kept whole
    if (code === 34 || code === 39) {
      const end = skipQuoted(text, i);
      keep(i, end);
      lastWord = '';
      i = end;
      continue;
    }
    if (kind === 'js' && code === 47) {
      const regexStart =
        previous === 0 || '(,=:[!&|?{};+-*%<>~^'.includes(String.fromCharCode(previous)) || REGEX_AFTER_WORDS.has(lastWord);
      if (regexStart) {
        const end = skipRegex(text, i);
        keep(i, end);
        lastWord = '';
        i = end;
        continue;
      }
    }
    if (isWordChar(code)) {
      let end = i + 1;
      while (end < n && isWordChar(text.charCodeAt(end))) end++;
      lastWord = text.slice(i, Math.min(end, i + 12));
      keep(i, end);
      i = end;
      continue;
    }
    keep(i, i + 1);
    lastWord = '';
    i++;
  }
  return kept;
}

/** Above this many characters a file is counted, not read: the read would cost more than it tells */
export const MAX_MINIFY_CHARS = 8 * 1024 * 1024;

/**
 * Characters minification would remove from a file, or null when the file is
 * too large to read here.
 */
export function minifiableChars(text: string, kind: 'js' | 'css'): number | null {
  if (text.length > MAX_MINIFY_CHARS) return null;
  return Math.max(0, text.length - minifiedLength(text, kind));
}
