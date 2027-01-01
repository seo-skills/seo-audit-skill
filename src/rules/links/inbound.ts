import type { AuditContext, InboundEdge, SiteContext } from '../../types.js';
import { formsNaming } from '../../site/canonical-forms.js';
import { addressesOf, landingKey, linksInFrom } from '../../site/redirect-aliases.js';

/**
 * The links in of the audited URL, from the site graph: the links on other
 * pages that name this address, each once. A URL that redirects repeats the
 * links of the page it leads to, and those are left out, so this is the list
 * `seomator links` counts and its pages are the page list's `inlinks`. Links
 * to a URL that redirects here are not in it: see `linkingPages`.
 *
 * Shared prelude for the inbound-link-quality rules: returns null when the
 * crawl-time graph (or its per-edge data) is absent, in which case the rule
 * reports notMeasured — a single-page audit cannot answer cross-page
 * questions. An empty array is a real reading ("nothing links here"), left to
 * each rule to interpret.
 *
 * @param context - The audit context
 * @returns The inbound edges for this URL, or null when unmeasurable
 */
export function getInboundEdges(context: AuditContext): InboundEdge[] | null {
  const site = context.site;
  if (!site?.inboundEdgesByUrl) return null;
  const key = site.normalize(context.url);
  const counts = linksInFrom(site, key);
  return (site.inboundEdgesByUrl.get(key) ?? []).filter((edge) => counts(edge.from));
}

/**
 * Standard notMeasured message for rules that need the site-wide link graph.
 */
export const NEEDS_SITE_GRAPH_MESSAGE =
  'Inbound link analysis needs the site-wide link graph - run with --crawl to build it';

/**
 * The pages that link to a page, each with its links to it.
 *
 * A URL that redirects is not a page on either side. A link to it leads to
 * the page, so it counts there. And its record repeats the links of the page
 * it leads to: those are one page's links, read twice, and only one reading
 * is kept. The page's own links to itself are left out.
 */
export function linkingPages(site: SiteContext, url: string): Map<string, InboundEdge[]> {
  const page = landingKey(site, url);
  /** Page → the record its links are taken from → the links */
  const readings = new Map<string, Map<string, InboundEdge[]>>();
  for (const address of addressesOf(site, url)) {
    for (const edge of site.inboundEdgesByUrl?.get(address) ?? []) {
      const from = landingKey(site, edge.from);
      if (from === page) continue;
      let records = readings.get(from);
      if (!records) readings.set(from, (records = new Map()));
      const source = site.normalize(edge.from);
      const edges = records.get(source);
      if (edges) edges.push(edge);
      else records.set(source, [edge]);
    }
  }
  return new Map([...readings].map(([from, records]) => [from, records.get(from) ?? [...records.values()][0]!]));
}

/**
 * The pages that link to another form of a page, one whose canonical names it
 * (`/form?ref=menu` for `/form`): a search engine takes such a link for one to
 * the page. `others` are the different pages that name it as canonical, whose
 * links do not count.
 */
export function linksToForms(site: SiteContext, url: string): { from: Set<string>; others: string[] } {
  const own = landingKey(site, url);
  const { forms, others } = formsNaming(site, own);
  const same = new Set([own, ...forms.map((form) => landingKey(site, form))]);
  const from = new Set<string>();
  for (const address of forms.flatMap((form) => addressesOf(site, form))) {
    for (const linker of site.inboundLinksByUrl.get(address) ?? []) {
      const page = landingKey(site, linker);
      // One form of the page linking to another is the page linking to itself
      if (!same.has(page)) from.add(page);
    }
  }
  return { from, others };
}
