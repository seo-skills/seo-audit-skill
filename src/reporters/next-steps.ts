/**
 * What a reader of a report can run to see the rest of its audit. A report is
 * a summary; without these, the only way on was to know the audit's id and the
 * commands by heart, or to audit the site again.
 */
import { PAGE_PLACEHOLDER, RULE_PLACEHOLDER, type AuditOrigin } from '../types.js';

export interface NextStep {
  what: string;
  command: string;
}

/** Said with the commands: a report travels, the database does not */
export const WHERE_COMMANDS_WORK = 'They read the stored audit, so they work on the computer that ran it.';

export function nextSteps(origin: AuditOrigin | undefined): NextStep[] {
  const { commands } = origin ?? {};
  if (!commands) return [];
  const { page, pages, links, findings, compare } = commands;
  return [
    ...(page ? [{ what: `Everything found on one page; put its address, in quotes, for ${PAGE_PLACEHOLDER}`, command: page }] : []),
    ...(pages ? [{ what: `Every page with an issue of one check; put its id for ${RULE_PLACEHOLDER}`, command: pages }] : []),
    ...(links ? [{ what: 'Every broken link, with the pages that carry it', command: links }] : []),
    { what: 'Every finding on every page, written to a file', command: findings },
    ...(compare ? [{ what: 'What changed since the audit before', command: compare }] : []),
  ];
}

/** `Saved as <id>`, and the first thing to run with it */
export function savedLine({ auditId, commands }: AuditOrigin): string {
  if (commands?.compare) return `Saved as ${auditId} — compare with: ${commands.compare}`;
  return `Saved as ${auditId} — list its pages: seomator pages ${auditId}`;
}

/** Every broken link of one kind, with all the pages that carry it; undefined when no list of them is stored */
export function brokenLinksCommand(origin: AuditOrigin | undefined, scope: 'internal' | 'external'): string | undefined {
  return origin?.commands?.links && `seomator links ${origin.auditId} --broken --scope ${scope} --format json`;
}

/** Every external link whose check said neither that it works nor that it is gone: the JSON report keeps the first 500 */
export function unverifiedLinksCommand(origin: AuditOrigin | undefined): string | undefined {
  return origin?.commands?.links && `seomator links ${origin.auditId} --all --list targets --check unverified --scope external --format json`;
}
