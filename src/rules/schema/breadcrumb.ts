import { isHomepageUrl } from '../content/page-kind.js';
import type { AuditContext } from '../../types.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import type { CheerioAPI } from 'cheerio';
import { counted } from '../count.js';
import { findJsonLdItemsByType, hasField, isFilled, resolveNode } from './utils.js';
import { finalUrlOf } from '../../crawler/url-filter.js';

type BreadcrumbSyntax = 'JSON-LD' | 'RDFa' | 'microdata';

interface FoundBreadcrumb {
  syntax: BreadcrumbSyntax;
  /** Number of itemListElement entries */
  itemCount: number;
  /** Why itemListElement cannot be counted, when it cannot */
  problem?: string;
  /** What is wrong with the entries themselves */
  itemProblems?: string[];
}

/**
 * What the entries of a JSON-LD list lack. Google, "Breadcrumb structured data",
 * requires `name`, `item` in all but the last, and `position`, of which "Position 1
 * signifies the beginning of the trail". The entries may stand in any order. One
 * given by an `@id` that this page does not describe is not judged.
 */
function itemProblems($: CheerioAPI, entries: unknown[]): string[] {
  const read = entries.map((entry) => {
    const step = resolveNode($, entry);
    if (!step || onlyPoints(step)) return null;
    const item = resolveNode($, step.item);
    return {
      position: isFilled(step.position) ? Number(step.position) : NaN,
      named: isFilled(step.name) || (item !== null && (isFilled(item.name) || onlyPoints(item))),
      linked: isFilled(step.item),
    };
  });
  const problems: string[] = [];
  const positions = read.map((step) => step?.position ?? NaN);
  const numbered = !positions.some(Number.isNaN);
  const start = Math.min(...positions);
  if (numbered && start !== 1) problems.push(`BreadcrumbList positions start at ${start}, and the first item has to be position 1`);

  const last = numbered ? positions.indexOf(Math.max(...positions)) : read.length - 1;
  const tell = (missing: number[], what: string): void => {
    if (missing.length > 0) problems.push(`BreadcrumbList has ${counted(missing.length, 'item')} without ${what}: ${missing.length === 1 ? 'it is' : 'the first is'} item ${missing[0]! + 1} of ${read.length}`);
  };
  const where = (lacks: (step: NonNullable<(typeof read)[number]>, i: number) => boolean) => read.flatMap((step, i) => (step && lacks(step, i) ? [i] : []));
  tell(where((step) => !step.named), 'a name');
  tell(where((step, i) => !step.linked && i !== last), 'the address of its page ("item", which only the last may leave out)');
  return problems;
}

/** Whether a node is an `@id` and nothing the page says of it */
const onlyPoints = (node: Record<string, unknown>): boolean => typeof node['@id'] === 'string' && Object.keys(node).every((key) => key.startsWith('@'));

/**
 * BreadcrumbLists declared in the markup itself. RDFa and microdata are both
 * valid for breadcrumbs (Google documents all three syntaxes), and
 * developer.mozilla.org uses RDFa.
 */
function markupBreadcrumb(syntax: BreadcrumbSyntax, itemCount: number): FoundBreadcrumb {
  return itemCount === 0
    ? { syntax, itemCount, problem: `BreadcrumbList (${syntax}) missing itemListElement` }
    : { syntax, itemCount };
}

/**
 * How many levels a page lies below the front page of its language: `/tr/plan`
 * is as close to `/tr` as `/plan` is to `/`. The first folder is a language or a
 * country only where the page says it is in it: `/ai/tools` is no page of Anguilla.
 */
function levelsBelowHome($: CheerioAPI, url: URL): number {
  const folders = url.pathname.split('/').filter(Boolean);
  const said = ($('html').attr('lang') ?? '').trim().toLowerCase().split(/[-_]/);
  const front = [2, 1].find((count) => {
    const start = folders.slice(0, count);
    return start.length === count && isHomepageUrl(`${url.origin}/${start.join('/')}`) && start.every((folder) => said.includes(folder.toLowerCase().split(/[-_]/)[0]));
  });
  return folders.length - (front ?? 0);
}

function findMarkupBreadcrumbs($: CheerioAPI): FoundBreadcrumb[] {
  const found: FoundBreadcrumb[] = [];
  $('[typeof~="BreadcrumbList"]').each((_, el) => {
    found.push(markupBreadcrumb('RDFa', $(el).find('[property~="itemListElement"]').length));
  });
  $('[itemscope][itemtype$="/BreadcrumbList"]').each((_, el) => {
    found.push(markupBreadcrumb('microdata', $(el).find('[itemprop~="itemListElement"]').length));
  });
  return found;
}

/**
 * Rule: Validate BreadcrumbList schema structured data
 *
 * Checks for proper implementation of BreadcrumbList schema:
 * - Homepage: breadcrumb not required
 * - Non-homepage: should have BreadcrumbList schema
 * - If present: must have itemListElement with at least 2 items
 * - In JSON-LD: each item named, linked, and counted from position 1
 */
export const structuredDataBreadcrumbRule = defineRule({
  id: 'schema-breadcrumb',
  name: 'Breadcrumb Schema',
  description:
    'Validates BreadcrumbList schema presence on non-homepage pages and checks for proper itemListElement structure',
  category: 'schema',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Check if current URL is homepage: the URL that served the page
    const parsedUrl = new URL(finalUrlOf(context));
    const pathname = parsedUrl.pathname;
    // The front page of a language (/de) has no parent either
    const isHomepage = isHomepageUrl(parsedUrl.href);

    // Find BreadcrumbList schemas, in every syntax a search engine reads
    const breadcrumbs: FoundBreadcrumb[] = [
      ...findJsonLdItemsByType($, 'BreadcrumbList').map((item): FoundBreadcrumb => {
        if (!hasField(item, 'itemListElement')) {
          return { syntax: 'JSON-LD', itemCount: 0, problem: 'BreadcrumbList missing itemListElement' };
        }
        const itemListElement = item.data.itemListElement;
        return Array.isArray(itemListElement)
          ? { syntax: 'JSON-LD', itemCount: itemListElement.length, itemProblems: itemListElement.length < 2 ? [] : itemProblems($, itemListElement) }
          : { syntax: 'JSON-LD', itemCount: 0, problem: 'itemListElement should be an array' };
      }),
      ...findMarkupBreadcrumbs($),
    ];

    // No breadcrumb found
    if (breadcrumbs.length === 0) {
      if (isHomepage) {
        return pass(
          'schema-breadcrumb',
          'Homepage - breadcrumb not required',
          { isHomepage: true, breadcrumbsFound: 0 }
        );
      }

      // A page right under the homepage, or its language's, has one step to show, which the URL gives
      if (levelsBelowHome($, parsedUrl) < 2) {
        return pass('schema-breadcrumb', 'Top-level page - breadcrumb not required', {
          isHomepage: false,
          breadcrumbsFound: 0,
        });
      }

      const hidden = whyNotInSearch(context);
      if (hidden) {
        return notMeasured('schema-breadcrumb', `No BreadcrumbList, and ${hidden}, so no search result could show one`, { isHomepage: false, breadcrumbsFound: 0 }, 'not-applicable');
      }

      return warn(
        'schema-breadcrumb',
        'Non-homepage missing BreadcrumbList schema',
        { isHomepage: false, breadcrumbsFound: 0, pathname }
      );
    }

    const syntax = [...new Set(breadcrumbs.map((breadcrumb) => breadcrumb.syntax))];

    // Validate breadcrumb structure
    const issues: string[] = [];

    for (const breadcrumb of breadcrumbs) {
      if (breadcrumb.problem) {
        issues.push(breadcrumb.problem);
      } else if (breadcrumb.itemCount < 2) {
        issues.push(
          `BreadcrumbList should have at least 2 items, found ${breadcrumb.itemCount}`
        );
      } else {
        issues.push(...(breadcrumb.itemProblems ?? []).filter((problem) => !issues.includes(problem)));
      }
    }

    const hidden = issues.length > 0 ? whyNotInSearch(context) : undefined;
    if (hidden) {
      return notMeasured('schema-breadcrumb', `The BreadcrumbList is not judged: ${hidden}, so no search result could show it`, { isHomepage, breadcrumbsFound: breadcrumbs.length, syntax, issues }, 'not-applicable');
    }

    if (issues.length > 0) {
      return warn(
        'schema-breadcrumb',
        `BreadcrumbList validation issues: ${issues.join('; ')}`,
        {
          breadcrumbsFound: breadcrumbs.length,
          syntax,
          issues,
          isHomepage,
          ...(breadcrumbs.some((breadcrumb) => breadcrumb.itemProblems?.length) && {
            recommendation:
              'In the BreadcrumbList JSON-LD, number the items from 1, and give each a "name" and an "item" with the address of its page. The last item, the page itself, may leave "item" out.',
          }),
        }
      );
    }

    return pass(
      'schema-breadcrumb',
      `Valid BreadcrumbList schema found with proper structure (${syntax.join(', ')})`,
      {
        breadcrumbsFound: breadcrumbs.length,
        syntax,
        isHomepage,
      }
    );
  },
});
