/**
 * Where "show HTML diff" goes on the view of one page.
 *
 * SLOT: SEOmator does not store a page's HTML yet, so this draws nothing. When
 * it does, draw the button and the diff here; nothing else on the page has to
 * change. `pageId` and `previousPageId` are `audit_pages.id` in each audit,
 * null when that audit has no stored row for the page.
 */
export interface HtmlDiffSlotProps {
  url: string;
  auditId: string;
  previousAuditId: string;
  pageId: number | null;
  previousPageId: number | null;
}

export function HtmlDiffSlot(_props: HtmlDiffSlotProps) {
  return null;
}
