import type { RuleResult } from '../types.js';
import { originalImage } from '../crawler/image-proxy.js';

/** Where the image rules list the images of a finding; each uses one of them */
const FIELDS = ['images', 'missingAltImages', 'issues', 'legacyImages', 'brokenImages', 'examples', 'largeSvgs', 'oversized', 'sample'] as const;
const LONGEST = 100;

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
      const { src, url, snippet, alt, sizeKB, status, count, loadedFor } = entry as Record<string, unknown>;
      const address = src ?? url;
      const name = typeof address === 'string' ? shortened(originalImage(address)) : typeof snippet === 'string' ? snippet.replace(/\s+/g, ' ') : null;
      if (!name) return [];
      const read = [
        typeof alt === 'string' ? `alt="${alt}"` : '',
        sizeKB !== undefined ? `${sizeKB} KB` : '',
        typeof status === 'number' && status > 0 ? `HTTP ${status}` : '',
        typeof loadedFor === 'string' ? `loaded for ${shortened(originalImage(loadedFor))}` : '',
        typeof count === 'number' ? `${count} times` : '',
      ].filter(Boolean);
      return [read.length > 0 ? `${name} (${read.join(', ')})` : name];
    });
  }
  return [];
}
