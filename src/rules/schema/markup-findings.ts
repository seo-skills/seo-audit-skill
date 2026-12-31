import type { AuditContext, RuleResult } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { itemsIn, typeName, type IssueCode, type SchemaIssue, type SchemaItem } from '../../structured-data/model.js';
import { checkedStructuredData } from '../../structured-data/page-schema.js';
import { notMeasured, pass, warn } from '../define-rule.js';

/** Fields a message names; the details have them all */
const NAMED = 5;
const LISTED = 50;

/** Where the place alone would not say what is wrong */
const ASIDE: Partial<Record<IssueCode, string>> = { 'no-context': ' (no @context)', 'not-supported': ' (not shown by Google for this type)' };

interface MarkupFinding {
  /** `Offer.price`, or the type alone when it is about the item */
  at: string;
  issue: SchemaIssue;
}

/** Where the page's markup is wrong, by type and field: a list of a hundred products with one gap has one */
async function markupFindings(context: AuditContext, wanted: (issue: SchemaIssue, item: SchemaItem) => boolean): Promise<{ found: MarkupFinding[]; items: number }> {
  const entries = await checkedStructuredData(context.$, { url: finalUrlOf(context), baseUrl: baseUrlOf(context) });
  const found = new Map<string, MarkupFinding>();
  let items = 0;
  const add = (at: string, issue: SchemaIssue, item: SchemaItem): void => {
    if (issue.level !== 'note' && !issue.scoredBy && wanted(issue, item)) found.set(`${at}\n${issue.message}`, { at: `${at.slice(0, 80)}${ASIDE[issue.code] ?? ''}`, issue });
  };
  for (const entry of entries) {
    if (entry.kind !== 'item') continue;
    for (const item of itemsIn(entry.item)) {
      if (!item.checked) continue;
      items++;
      const type = typeName(item) || 'an item with no type';
      for (const issue of item.issues) add(type, issue, item);
      for (const field of item.fields) for (const issue of field.issues) add(`${type}.${field.written}`, issue, item);
      for (const { names, issue } of item.missing) add(`${type}.${names.join(' or ')}`, issue, item);
    }
  }
  return { found: [...found.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)), items };
}

interface MarkupRule {
  id: string;
  wanted: (issue: SchemaIssue, item: SchemaItem) => boolean;
  /** `Structured data uses names schema.org does not have` */
  problem: string;
  fine: string;
  recommendation: string;
}

/**
 * The result of a rule that reads the checked tree. Its message names types
 * and fields and never a value, so one mistake of a template is one finding
 * for all the pages that have it.
 */
export async function judgeMarkup(context: AuditContext, { id, wanted, problem, fine, recommendation }: MarkupRule): Promise<RuleResult> {
  const { found, items } = await markupFindings(context, wanted);
  if (items === 0) return notMeasured(id, 'The page has no schema.org markup that can be read', undefined, 'not-applicable');
  if (found.length === 0) return pass(id, fine, { items });
  const places = [...new Set(found.map(({ at }) => at))];
  const more = places.length - NAMED;
  return warn(id, `${problem}: ${places.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`, {
    items,
    problems: found.slice(0, LISTED).map(({ at, issue }) => ({ at, problem: issue.message, ...(issue.feature && { result: issue.feature }), documentation: issue.url })),
    recommendation,
  });
}

