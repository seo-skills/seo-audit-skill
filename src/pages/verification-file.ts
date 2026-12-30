import type { AuditContext } from '../types.js';

/** All that Google's ownership file holds: its own name after a label */
const GOOGLE_FILE = /^\s*google-site-verification:\s*google[\w-]+\.html\s*$/i;

/**
 * A file that proves to Google who owns the site, sent as HTML. Nobody reads it,
 * and a title or an icon written into it could end the proof, so what only a
 * page for people needs is not asked of it.
 */
export const isVerificationFile = (context: Pick<AuditContext, 'html'>): boolean =>
  context.html.length < 300 && GOOGLE_FILE.test(context.html);
