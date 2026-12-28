import type { AuditContext } from '../../types.js';

/**
 * Addresses of the Google tag scripts in the rendered page. A site that adds
 * its tag from its own bundle has none in the HTML it serves; the browser's
 * DOM holds the `<script src>` the bundle wrote.
 */
export function renderedGoogleTags(context: AuditContext): string[] {
  const { rendered$ } = context;
  if (!rendered$) return [];
  return rendered$('script[src*="googletagmanager.com/"]')
    .toArray()
    .map((el) => rendered$(el).attr('src') ?? '');
}
