/**
 * The addresses a finding's details list, whole. A report prints the first of
 * a long list; an address cut in its middle leads nowhere, and a count of what
 * is left out has to be of all there are, not of what the audit kept.
 */
import type { AuditOrigin } from '../types.js';
import { brokenLinksCommand } from './next-steps.js';

/** Entries of a list a report prints under one finding */
export const LISTED_ENTRIES = 5;
/** Longest address printed; past it there is a page's data in the address */
const LONGEST_ADDRESS = 1000;
/** Longest other text of an entry */
const LONGEST_TEXT = 50;

const ADDRESS = /^https?:\/\/\S+$/i;
const ADDRESS_IN_TEXT = /https?:\/\/[^\s"'<>]+/gi;

export const isAddress = (value: unknown): value is string => typeof value === 'string' && ADDRESS.test(value.trim());

/** An address as it is, or, for one no reader can use, how long it was */
export const wholeAddress = (url: string): string => (url.length > LONGEST_ADDRESS ? `(an address of ${url.length} characters)` : url.trim());

/** `text` cut to `longest`, before an address that would not fit and not inside it */
export function cutText(text: string, longest: number): string {
  if (text.length <= longest) return text;
  let end = longest - 3;
  for (const { 0: address, index } of text.matchAll(ADDRESS_IN_TEXT)) if (index < end && index + address.length > end) end = index;
  return `${text.slice(0, end)}...`;
}

/** Whether a list is one of addresses, or of things with an address */
export function listsAddresses(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  return value.some((entry) => isAddress(entry) || (entry !== null && typeof entry === 'object' && !Array.isArray(entry) && Object.values(entry).some((part) => isAddress(part) || (Array.isArray(part) && part.some(isAddress)))));
}

function partText(part: unknown): string {
  if (isAddress(part)) return wholeAddress(part);
  if (Array.isArray(part) && part.some(isAddress)) {
    const more = part.length - LISTED_ENTRIES;
    return `[${part.slice(0, LISTED_ENTRIES).map(partText).join(' ')}${more > 0 ? ` +${more} more` : ''}]`;
  }
  return cutText(typeof part === 'object' ? JSON.stringify(part) : String(part), LONGEST_TEXT);
}

/** One entry of such a list: the address alone, or each of its fields */
export function addressEntry(entry: unknown): string {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return partText(entry);
  return Object.entries(entry)
    .filter(([, part]) => part !== null && part !== undefined && part !== '')
    .map(([name, part]) => `${name}=${partText(part)}`)
    .join(', ');
}

/** Rules keep the first entries of a long list, and how many there were under another name */
const COUNTED_AS: Record<string, string> = {
  brokenLinks: 'brokenCount',
  brokenImages: 'brokenCount',
  uncheckedLinks: 'uncheckedCount',
  refusedLinks: 'refusedCount',
  loopingLinks: 'loopCount',
  couldNotVerify: 'couldNotVerifyCount',
  notCheckedLinks: 'notChecked',
  duplicateUrls: 'duplicateCount',
};

/** How many entries there were, when the rule said; never fewer than are recorded */
export function countOfList(details: Record<string, unknown>, field: string, recorded: number): number {
  const said = details[COUNTED_AS[field] ?? ''];
  return typeof said === 'number' ? Math.max(said, recorded) : recorded;
}

const LINK_RULES: Record<string, 'internal' | 'external'> = { 'links-broken-internal': 'internal', 'links-external-valid': 'external' };

/** The command that prints a list of a finding in full, or as much of it as the audit kept; undefined for an audit that is not stored */
export function commandForList(origin: AuditOrigin | undefined, ruleId: string, field: string): { command: string; complete: boolean } | undefined {
  const scope = field === 'brokenLinks' ? LINK_RULES[ruleId] : undefined;
  const links = scope && brokenLinksCommand(origin, scope);
  if (links) return { command: links, complete: true };
  const command = origin?.commands?.findings;
  return command === undefined ? undefined : { command, complete: false };
}
