import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { srcsetUrls } from '../../crawler/image-source.js';
import { counted } from '../count.js';

type MixedContentType = 'script' | 'stylesheet' | 'image' | 'iframe' | 'audio' | 'video' | 'object' | 'embed' | 'font';

interface MixedContentItem {
  /** Resource type */
  type: MixedContentType;
  /** HTTP URL */
  url: string;
  /** Blocked by browsers although others of its type are upgraded: an image from a srcset */
  blocked?: true;
}

// Active mixed content types that browsers block
const ACTIVE_TYPES: MixedContentType[] = ['script', 'stylesheet', 'iframe', 'object', 'embed', 'font'];

/** The elements that load something, and the attribute with its address */
const SUBRESOURCES: ReadonlyArray<[selector: string, attribute: string, type: MixedContentType]> = [
  ['script[src]', 'src', 'script'],
  ['link[rel="stylesheet"][href]', 'href', 'stylesheet'],
  ['img[src]', 'src', 'image'],
  ['iframe[src]', 'src', 'iframe'],
  ['audio[src], audio source[src]', 'src', 'audio'],
  ['video[src], video source[src]', 'src', 'video'],
  ['object[data]', 'data', 'object'],
  ['embed[src]', 'src', 'embed'],
];

/** What the CSS of a `<style>` loads: stylesheets it imports, fonts, and images */
function cssAddresses(css: string): Array<{ type: MixedContentType; url: string }> {
  const found: Array<{ type: MixedContentType; url: string }> = [];
  const addressesIn = (text: string): string[] => [...text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))\s*\)/gi)].map((match) => match[1] ?? match[2] ?? match[3]);
  const rest = css
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    // `@namespace svg url(http://www.w3.org/2000/svg)` names a language and loads nothing
    .replace(/@namespace\b[^;]*;/gi, ' ')
    .replace(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s"');]+))[^;]*(?:;|$)/gi, (_, double, single, bare) => {
      found.push({ type: 'stylesheet', url: double ?? single ?? bare });
      return ' ';
    })
    .replace(/@font-face\s*\{[^}]*\}/gi, (face) => {
      for (const url of addressesIn(face)) found.push({ type: 'font', url });
      return ' ';
    });
  for (const url of addressesIn(rest)) found.push({ type: 'image', url });
  return found;
}

/** Whether an enforced policy, in the header or a meta tag, turns http:// requests into https:// ones. A Report-Only one does not */
function upgradesRequests({ headers, $ }: AuditContext): boolean {
  const metas = $('meta[http-equiv="content-security-policy" i]').toArray().map((el) => $(el).attr('content') ?? '');
  return [headers['content-security-policy'] ?? '', ...metas].some((policy) =>
    policy.split(/[;,]/).some((directive) => directive.trim().toLowerCase() === 'upgrade-insecure-requests')
  );
}

/**
 * Rule: Mixed Content
 *
 * Detects HTTP resources loaded on HTTPS pages.
 * Active mixed content (scripts, styles) is blocked by browsers.
 * Passive mixed content (images) may show warnings.
 */
export const mixedContentRule = defineRule({
  id: 'security-mixed-content',
  name: 'Mixed Content',
  description: 'Flags http:// subresources loaded by an HTTPS page',
  category: 'security',
  weight: 8,
  run: (context: AuditContext) => {
    const { $ } = context;
    // Mixed content is judged on the protocol the page was served over
    const url = finalUrlOf(context);

    // Only relevant for HTTPS pages
    if (!url.startsWith('https://')) {
      return pass('security-mixed-content', 'Page is not HTTPS, mixed content check not applicable', {
        isHttps: false,
      });
    }

    const mixedContent: MixedContentItem[] = [];
    const isHttp = (address: string): boolean => /^\s*http:\/\//i.test(address);

    // One selector at a time, in the order the types are listed. A scheme may be
    // written in capitals
    for (const [selector, attribute, type] of SUBRESOURCES) {
      $(selector).each((_, el) => {
        const address = $(el).attr(attribute);
        if (address && isHttp(address)) mixedContent.push({ type, url: address.trim() });
      });
    }

    // A browser upgrades the image in `src` to https, and blocks one chosen from
    // a srcset or a <picture> (MDN, "Mixed content")
    $('img[srcset], picture > source[srcset]').each((_, el) => {
      for (const address of new Set(srcsetUrls($(el).attr('srcset')))) {
        if (isHttp(address)) mixedContent.push({ type: 'image', url: address, blocked: true });
      }
    });

    $('style').each((_, el) => {
      for (const { type, url: address } of cssAddresses($(el).text())) {
        if (isHttp(address)) mixedContent.push({ type, url: address });
      }
    });

    if (mixedContent.length === 0) {
      return pass('security-mixed-content', 'No mixed content detected', { isHttps: true });
    }

    // Asked for in an enforced policy, the browser requests all of these over https
    if (upgradesRequests(context)) {
      return pass(
        'security-mixed-content',
        `The Content-Security-Policy has the browser load ${mixedContent.length === 1 ? 'the 1 HTTP resource' : `all ${mixedContent.length} HTTP resources`} of this page over HTTPS (upgrade-insecure-requests)`,
        { isHttps: true, upgradedByPolicy: true, mixedContent: mixedContent.slice(0, 20), totalMixed: mixedContent.length }
      );
    }

    // Check if any active mixed content exists
    const hasActiveMixed = mixedContent.some(item => item.blocked || ACTIVE_TYPES.includes(item.type));

    // Group by type for summary
    const byType = mixedContent.reduce((acc, item) => {
      acc[item.type] = (acc[item.type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const message = `Found ${counted(mixedContent.length, 'HTTP resource')} on HTTPS page`;
    const details = {
      mixedContent: mixedContent.slice(0, 20),
      totalMixed: mixedContent.length,
      byType,
      hasActiveMixed,
    };

    // Active mixed content is a security failure
    return hasActiveMixed
      ? fail('security-mixed-content', message, details)
      : warn('security-mixed-content', message, details);
  },
});
