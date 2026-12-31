/**
 * Where a report comes from, so that whoever reads it can ask for more: the
 * stored audit, the version that made it, and the commands that read the rest.
 */

/** Commands that read more of one stored audit, ready to run on the computer that holds it */
export interface OriginCommands {
  /** Every finding on every page, as a JSON file: a crawl's can be tens of megabytes */
  findings: string;
  /** Everything found on one page, as JSON: put its address, in quotes, where it says `PAGE_URL` */
  page?: string;
  /**
   * Every page with an issue of one check, as CSV: put the check's id where it
   * says `RULE_ID`. Absent when the audit kept no list of pages.
   */
  pages?: string;
  /** Every broken link with all the pages that carry it, as JSON. Absent when the audit kept no list of links. */
  links?: string;
  /** What changed since the audit before. Absent on a site's first audit, and on one that did not finish. */
  compare?: string;
}

export interface AuditOrigin {
  /** The SEOmator version that ran the audit; null for an audit stored without it */
  engineVersion: string | null;
  /** Absent when the audit is not stored (`--no-save`, or it could not be written) */
  auditId?: string;
  /** A crawl of a site, or an audit of the one page named: a crawl can have read one page too */
  crawl?: boolean;
  /** The completed audit of the same site before this one */
  previousAuditId?: string;
  /** Present with `auditId` alone: there is nothing to run for an audit that is not stored */
  commands?: OriginCommands;
}

/** Where a command names the check to ask for */
export const RULE_PLACEHOLDER = 'RULE_ID';
/** Where a command names the page to ask for */
export const PAGE_PLACEHOLDER = 'PAGE_URL';
