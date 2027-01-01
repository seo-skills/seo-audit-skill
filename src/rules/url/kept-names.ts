/**
 * The parts of an address that nobody can write another way: the name a user
 * picked for an account, and an identifier a system made. `/lamp-fan` is not
 * the page of `lamp_fan`, and `m` and `M` in `QrT4W8kBY6ZL` may be two things.
 * The advice to use hyphens or small letters is for words; these are none.
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { isHreflangCode } from '../i18n/language-tag.js';
import { extractJsonLdScripts } from '../schema/utils.js';

/** A folder of accounts: what stands in it is the name of one. An author's page is no such proof, for an editor can name it */
const ACCOUNTS = /^(?:users?|u|uye|kullanici|benutzer|utilisateur|usuario)$/i;

/** Words and short forms run together around one number, with a capital where a word starts: `Lamp60D`, `Best10Lamps`, `eLamp12Pro`. Or a single word, `Lamp19update` */
const WRITTEN_WORDS = /^(?:(?:[ei](?=\p{Lu}))?(?:\p{Lu}?\p{Ll}{2,}|\p{Lu}+(?!\p{Ll}))+\d+(?=\p{Lu})(?:\p{Lu}?\p{Ll}{2,}|\p{Lu}+(?!\p{Ll}))+\d*|\p{Lu}[\p{Ll}\d]+)$/u;

/** A part that mixes capitals, small letters and digits inside it and is no words, `QrT4W8kBY6ZL`: an identifier, in which `m` and `M` may be two things */
const isIdentifier = (part: string): boolean =>
  !part.includes('%') && /\p{Lu}/u.test(part) && /\p{Ll}/u.test(part) && /\p{L}\d+\p{L}/u.test(part) && !WRITTEN_WORDS.test(part);

/** A signed token (JWT): three parts in base64url, of which the first is JSON and so starts with `eyJ`. Its `-`, `_` and `.` separate no words */
const SIGNED_TOKEN = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/;

/** A file of a document: `/user/first_steps.html` is a page for users */
const DOCUMENT_FILE = /\.(?:html?|php|aspx?|jsp)$/i;

/** What a visitor does with an account, which stands where its name would: `/users/sign_in` */
const ACCOUNT_ACTION = /^(?:sign|log)_(?:in|up|out|on)$|password/i;

/** The folder of accounts stands first in an address, or after that of a language. Deeper down it is a part of a manual: `/docs/user/first_steps` */
function isInAccounts(segments: readonly string[], index: number): boolean {
  const before = segments.slice(0, index).filter((segment) => segment !== '');
  return ACCOUNTS.test(before.at(-1) ?? '') && (before.length === 1 || (before.length === 2 && isHreflangCode(before[0]!.replace(/_/g, '-')))) && !ACCOUNT_ACTION.test(segments[index]!);
}

/** A name in one piece that is no written name of a person or a word: `lamp_fan`, `LampFan` */
const isHandle = (name: string): boolean => /^[\p{L}\p{N}_.-]+$/u.test(name) && (/_/.test(name) || /\p{Ll}\p{Lu}/u.test(name));

const PERSON = /^(?:Person|ProfilePage)$/;

/** The handles of the people a page's JSON-LD names, in any of the fields a profile keeps one in */
const peopleNamed = oncePerDocument(($: CheerioAPI): ReadonlySet<string> => {
  const handles = new Set<string>();
  const read = (value: unknown, depth: number): void => {
    if (depth > 12 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach((one) => read(one, depth + 1));
    const item = value as Record<string, unknown>;
    if ([item['@type']].flat().some((type) => typeof type === 'string' && PERSON.test(type))) {
      for (const field of [item['name'], item['alternateName'], item['identifier']].flat()) if (typeof field === 'string' && isHandle(field.trim())) handles.add(field.trim());
    }
    for (const inside of Object.values(item)) read(inside, depth + 1);
  };
  for (const script of extractJsonLdScripts($)) read(script, 0);
  return handles;
});

/** Whether the page's own title calls somebody by this name: "@lamp_fan's page" */
function isAddressed({ $ }: AuditContext, name: string): boolean {
  const titles = [$('title').first().text(), $('meta[property="og:title" i]').first().attr('content') ?? ''];
  return titles.some((title) => title.split(/[^\p{L}\p{N}_.@-]+/u).some((word) => word.replace(/[.-]+$/, '') === `@${name}`));
}

/** The user name a segment of the address is, or undefined */
function userNameIn(context: AuditContext, segments: readonly string[], index: number): string | undefined {
  const segment = segments[index]!;
  if (/^@./.test(segment)) return segment;
  if (!isHandle(segment) || DOCUMENT_FILE.test(segment)) return undefined;
  const isNamed = isInAccounts(segments, index) || peopleNamed(context.$).has(segment) || isAddressed(context, segment);
  return isNamed ? segment : undefined;
}

export interface KeptNames {
  /** The address in words, with a space in place of each part that stays as it is */
  words: string;
  /** Those parts */
  kept: string[];
  /** Change the words of the address and leave those parts */
  rewrite(change: (words: string) => string): string;
}

/** Tell the words of a decoded path from the names in it that are no words */
export function keptNames(context: AuditContext, path: string): KeptNames {
  const segments = path.split('/');
  const kept: string[] = [];
  /** By segment, its pieces: a word or a separator, and a name that stays */
  const read = segments.map((segment, index) => {
    const userName = userNameIn(context, segments, index);
    const isWhole = userName !== undefined || SIGNED_TOKEN.test(segment);
    const pieces = isWhole ? [segment] : segment.split(/(?<=[-_.])|(?=[-_.])/u);
    return pieces.map((text) => {
      const stays = isWhole || isIdentifier(text);
      if (stays) kept.push(text);
      return { text, stays };
    });
  });
  const join = (change: (words: string) => string, name: (text: string) => string): string =>
    read
      .map((pieces) => {
        // Words beside each other are one text, so that a change sees what stands on both sides of a separator
        const runs: Array<{ text: string; stays: boolean }> = [];
        for (const piece of pieces) {
          const last = runs.at(-1);
          if (last && last.stays === piece.stays) last.text += piece.text;
          else runs.push({ ...piece });
        }
        return runs.map(({ text, stays }) => (stays ? name(text) : change(text))).join('');
      })
      .join('/');
  return { words: join((text) => text, () => ' '), kept, rewrite: (change) => join(change, (text) => text) };
}
