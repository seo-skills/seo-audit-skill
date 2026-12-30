import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { isRunnableType } from '../../pages/script-shell.js';
import { agree, counted } from '../count.js';

const MIN_LENGTH = 1500;
const MIN_ENTROPY = 4.8;
const SINK = /\b(?:eval|Function|atob|unescape|fromCharCode)\s*\(/;
/** How a bundle reaches the global object: `Function("return this")()` runs no text it was handed */
const GLOBAL_OBJECT = /\bFunction\s*\(\s*(["'`])return this;?\1\s*\)/g;
/** Two strings put together: `"aGVs" + "bG8="`, `atob("aGVs") + atob("bG8=")` */
const JOINT = /(["'`])\)?\s*\+\s*(?:[\w.$]+\s*\(\s*)?["'`]/g;

/**
 * What obfuscated code looks like and minified code does not. Entropy cannot
 * tell them apart: most inline scripts of this length are over the limit,
 * readable ones among them.
 */
const SIGNS: ReadonlyArray<[sign: string, looksLike: (code: string) => boolean]> = [
  ['a string of 200 or more base64 or hex characters', (code) => /(["'`])[A-Za-z0-9+/=]{200,}\1/.test(code.replace(JOINT, ''))],
  ['a list of long base64 strings', (code) => /(?:(["'`])[A-Za-z0-9+/=]{40,}\1\s*,\s*){4,}/.test(code)],
  // Letters and digits: `\u003c` keeps HTML out of a string, and `\u0627` is Arabic
  ['letters written as \\x or \\u escapes', (code) => (code.match(/\\(?:x|u00)(?:3\d|[46][1-9a-f]|[57][0-9a])/gi) ?? []).length >= 40],
  ['names like _0x3f2a', (code) => /\b_0x[\da-f]{3,}/i.test(code)],
  ['a packed eval', (code) => /\beval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e/.test(code)],
  ['a list of character codes', (code) => /fromCharCode/.test(code) && /(?:(?:0x[\da-f]{1,2}|\d{1,3})\s*,\s*){40,}/i.test(code)],
];

function entropy(text: string): number {
  const freq = new Map<string, number>();
  for (const char of text) freq.set(char, (freq.get(char) ?? 0) + 1);
  let value = 0;
  for (const count of freq.values()) {
    const p = count / text.length;
    value -= p * Math.log2(p);
  }
  return value;
}

/**
 * Rule: Obfuscated inline script
 *
 * A long inline script with high entropy, an eval-style call and a sign of
 * hidden text or names is rarely something a site ships on purpose. It warns
 * and does not fail the page by itself.
 */
export const obfuscatedScriptRule = defineRule({
  id: 'security-obfuscated-script',
  name: 'Obfuscated Inline Script',
  description: 'Checks for a long, high-entropy inline script that hides its text or names and calls eval, Function, or atob',
  category: 'security',
  weight: 4,
  run: (context: AuditContext) => {
    const hits: Array<{ length: number; entropy: number; signs: string[] }> = [];

    context.$('script:not([src])').each((_, el) => {
      // A data block (JSON) runs nothing, whatever its text looks like
      if (!isRunnableType(el.attribs['type'])) return;
      const code = context.$(el).html() || '';
      if (code.length < MIN_LENGTH || !SINK.test(code.replace(GLOBAL_OBJECT, ''))) return;
      const score = entropy(code);
      if (score < MIN_ENTROPY) return;
      const signs = SIGNS.filter(([, looksLike]) => looksLike(code)).map(([sign]) => sign);
      if (signs.length === 0) return;
      if (hits.length < 3) hits.push({ length: code.length, entropy: Number(score.toFixed(2)), signs });
    });

    if (hits.length === 0) {
      return pass('security-obfuscated-script', 'No obfuscated inline script found', { hits: [] });
    }

    return warn(
      'security-obfuscated-script',
      `${counted(hits.length, 'inline script')} ${agree(hits.length, 'is', 'are')} long and high-entropy, ${agree(hits.length, 'calls', 'call')} an eval-style function and ${agree(hits.length, 'holds', 'hold')} ${[...new Set(hits.flatMap((hit) => hit.signs))].join(', ')}`,
      {
        hits,
        recommendation:
          'Remove the inline script if it is not yours. A legitimate decoder should live in a reviewed file, not an opaque block in the page.',
      }
    );
  },
});
