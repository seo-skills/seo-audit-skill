import type { RuleResult } from '../types.js';
import { originalImage } from '../crawler/image-proxy.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { getFixSuggestion } from './fix-suggestions.js';

/** Where the image rules list the images of a finding; each uses one of them */
const FIELDS = ['images', 'missingAltImages', 'issues', 'legacyImages', 'brokenImages', 'examples', 'largeSvgs', 'oversized', 'sample'] as const;
const LONGEST = 100;
/** Images a report prints under one finding; the JSON lists more */
export const NAMED_IMAGES = 5;

const shortened = (text: string): string => (text.length > LONGEST ? `${text.slice(0, 40)}…${text.slice(-(LONGEST - 41))}` : text);

/**
 * The images a finding of an `images-*` rule is about, each as one line:
 * its address (the file itself, where an image service serves it) and what
 * the rule read. Empty for every other rule.
 */
export function imageNames({ ruleId, details }: Pick<RuleResult, 'ruleId' | 'details'>): string[] {
  if (!ruleId.startsWith('images-') || !details) return [];
  for (const field of FIELDS) {
    const entries = details[field];
    if (!Array.isArray(entries) || entries.length === 0) continue;
    return entries.flatMap((entry: unknown) => {
      if (typeof entry === 'string') return [shortened(entry)];
      if (entry === null || typeof entry !== 'object') return [];
      const { src, url, snippet, alt, sizeKB, status, count, loadedFor, missing, drawn, length } = entry as Record<string, unknown>;
      const address = src ?? url;
      const name = typeof address === 'string' ? shortened(originalImage(address)) : typeof snippet === 'string' ? snippet.replace(/\s+/g, ' ') : null;
      if (!name) return [];
      const read = [
        typeof alt === 'string' ? `alt="${alt}"` : '',
        typeof length === 'number' ? `${length} characters` : '',
        sizeKB !== undefined ? `${sizeKB} KB` : '',
        typeof status === 'number' && status > 0 ? `HTTP ${status}` : '',
        typeof loadedFor === 'string' ? `loaded for ${shortened(originalImage(loadedFor))}` : '',
        typeof missing === 'string' ? `no ${missing}` : '',
        typeof drawn === 'string' ? `${drawn} px in the markup` : '',
        typeof count === 'number' ? `${count} times` : '',
      ].filter(Boolean);
      return [read.length > 0 ? `${name} (${read.join(', ')})` : name];
    });
  }
  return [];
}

/**
 * How to fix a finding of an `images-*` rule: what the rule says of this page,
 * else the rule's general advice. Null for every other rule, and for a check
 * that took no reading and says nothing itself.
 */
export function imageAdvice(result: Pick<RuleResult, 'ruleId' | 'details' | 'status' | 'reason' | 'weight'>): string | null {
  if (!result.ruleId.startsWith('images-')) return null;
  const own = result.details?.['suggestion'] ?? result.details?.['recommendation'];
  if (typeof own === 'string' && own) return own;
  return isNotMeasured(result) ? null : getFixSuggestion(result.ruleId);
}
