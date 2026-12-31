/**
 * An audit's issues by folder: hosts, then the segments of the path.
 *
 * A segment is a folder when the crawl has a URL below it. So `/pricing` with
 * nothing under it is a page of the folder it lies in, and `/blog` next to
 * `/blog/first-post` is the folder's own page, with or without a slash at the
 * end. Every page counts in exactly one folder of a level, and in every
 * folder above it.
 */
import type Database from 'better-sqlite3';
import { PageQueryError } from './page-explorer-model.js';
import { affectedPages, chosenRules, count } from './affected.js';
import { FOLDER_SORTS, parseFolder, placeOf, type FolderQuery, type FolderRow, type FolderRule, type FolderSort } from './site-views-model.js';

interface Node {
  host: string;
  segment: string;
  parent: Node | null;
  level: number;
  below: Map<string, Node>;
  /** Pages at this very address */
  own: number[];
  pages: number;
  checked: number;
  failPages: number;
  warnPages: number;
  affected: number;
  fails: number;
  warnings: number;
  advisoryFails: number;
  advisoryWarnings: number;
  row: FolderRow | null;
  shown: Array<{ index: number; fail: number; warn: number }>;
  /** Of the check being counted */
  fail: number;
  warn: number;
}

export interface FolderAnswer {
  /** The folder asked for; null when that is the whole audit */
  parent: FolderRow | null;
  /** Folders in the outermost list, on every slice */
  total: number;
  /** Hosts, or the folders directly below `parent` */
  folders: FolderRow[];
  /** Checks that were asked for and took no reading anywhere: no page of theirs is known to be clean */
  unmeasured: string[];
}

const isFolder = (node: Node) => node.below.size > 0;

function readable(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function sortOf(text: string): { by: FolderSort; descending: boolean } {
  const by = text.replace(/^-/, '');
  if (!Object.hasOwn(FOLDER_SORTS, by)) throw new PageQueryError(`Folders cannot be sorted by "${by}".`, `One of: ${Object.keys(FOLDER_SORTS).join(', ')}`);
  return { by: by as FolderSort, descending: text.startsWith('-') };
}

const VALUE: Record<Exclude<FolderSort, 'name'>, (node: Node) => number> = {
  affected: (node) => node.affected,
  share: (node) => (node.checked === 0 ? -1 : node.affected / node.checked),
  pages: (node) => node.pages,
  fails: (node) => node.fails,
  warnings: (node) => node.warnings,
  scored_fails: (node) => node.fails - node.advisoryFails,
  scored_warnings: (node) => node.warnings - node.advisoryWarnings,
};

/** @throws {PageQueryError} */
export function folderTree(db: Database.Database, auditId: number, query: FolderQuery = {}): FolderAnswer {
  const filtered = (query.ruleIds?.length ?? 0) + (query.categories?.length ?? 0) > 0;
  const { by, descending } = sortOf(query.sort || (filtered ? '-affected' : '-pages'));
  const audit = affectedPages(db, auditId);
  const rules = chosenRules(audit.rules, query);

  const newNode = (host: string, segment: string, parent: Node | null): Node => ({
    host, segment, parent, level: parent ? parent.level + 1 : 0, below: new Map(), own: [],
    pages: 0, checked: 0, failPages: 0, warnPages: 0, affected: 0, fails: 0, warnings: 0, advisoryFails: 0, advisoryWarnings: 0, row: null, shown: [], fail: 0, warn: 0,
  });
  const hosts = new Map<string, Node>();
  const at: Array<Node | null> = audit.pages.map(({ url }, index) => {
    const place = placeOf(url);
    if (!place) return null;
    let node = hosts.get(place.host);
    if (!node) hosts.set(place.host, (node = newNode(place.host, '', null)));
    for (const segment of place.segments) {
      let next = node.below.get(segment);
      if (!next) node.below.set(segment, (next = newNode(place.host, segment, node)));
      node = next;
    }
    node.own.push(index);
    return node;
  });

  // With a filter, a page's fails are those of the chosen checks
  let { pages } = audit;
  if (filtered) {
    pages = pages.map((page) => ({ ...page, fails: 0, warnings: 0, advisoryFails: 0, advisoryWarnings: 0 }));
    for (const rule of rules) audit.on(rule, (page, status) => count(pages[page]!, status, rule.advisory));
  }
  pages.forEach((page, index) => {
    for (let node = at[index] ?? null; node; node = node.parent) {
      node.pages++;
      if (page.checked) node.checked++;
      node.fails += page.fails;
      node.warnings += page.warnings;
      node.advisoryFails += page.advisoryFails;
      node.advisoryWarnings += page.advisoryWarnings;
      if (page.fails > 0) node.failPages++;
      if (page.warnings > 0) node.warnPages++;
      if (page.fails + page.warnings > 0) node.affected++;
    }
  });

  const { limit = 50, offset = 0 } = query;
  const inOrder = (nodes: Iterable<Node>): Node[] => {
    const kept = [...nodes].filter((node) => !query.affected || node.affected > 0);
    const byName = (a: Node, b: Node) => (a.segment || a.host).localeCompare(b.segment || b.host);
    return kept.sort((a, b) => {
      if (by === 'name') return descending ? byName(b, a) : byName(a, b);
      return (descending ? VALUE[by](b) - VALUE[by](a) : VALUE[by](a) - VALUE[by](b)) || byName(a, b);
    });
  };
  const slice = (nodes: Node[], from: number) => nodes.slice(from, limit < 0 ? undefined : from + limit);
  const below = (node: Node) => [...node.below.values()].filter(isFolder);
  const show = (node: Node, levels: number): FolderRow => {
    const folders = below(node);
    const path: string[] = [];
    for (let up: Node = node; up.parent; up = up.parent) path.unshift(up.segment);
    return (node.row = {
      host: node.host,
      path: `/${path.join('/')}`,
      name: node.parent ? readable(node.segment) : node.host,
      level: node.level,
      pages: node.pages,
      checkedPages: node.checked,
      directPages: node.pages - folders.reduce((sum, folder) => sum + folder.pages, 0),
      folders: folders.length,
      affectedPages: node.affected,
      failPages: node.failPages,
      warnPages: node.warnPages,
      fails: node.fails,
      warnings: node.warnings,
      scoredFails: node.fails - node.advisoryFails,
      scoredWarnings: node.warnings - node.advisoryWarnings,
      advisoryFails: node.advisoryFails,
      advisoryWarnings: node.advisoryWarnings,
      topRules: [],
      children: levels > 0 ? slice(inOrder(folders), 0).map((folder) => show(folder, levels - 1)) : null,
    });
  };

  let parent: Node | null = null;
  if (query.folder) {
    const asked = parseFolder(query.folder);
    const host = asked.host ?? (hosts.size === 1 ? [...hosts.keys()][0]! : null);
    if (host === null) throw new PageQueryError(`"${query.folder}" needs its host: this audit covers ${hosts.size}.`, `Such as ${[...hosts.keys()][0]}${query.folder}`);
    parent = hosts.get(host) ?? null;
    for (const segment of asked.segments) parent = parent?.below.get(segment) ?? null;
    if (!parent) throw new PageQueryError(`The audit has no URL under "${query.folder}".`, `Its hosts: ${[...hosts.keys()].slice(0, 10).join(', ')}`);
  }
  const levels = Math.max(1, query.depth ?? (parent ? 1 : 2));
  const list = inOrder(parent ? below(parent) : hosts.values());
  const answer: FolderAnswer = {
    parent: parent && show(parent, 0),
    total: list.length,
    folders: slice(list, offset).map((node) => show(node, levels - 1)),
    unmeasured: filtered ? rules.filter((rule) => rule.measured === 0).map((rule) => rule.ruleId) : [],
  };

  const wanted = query.rules ?? 5;
  if (wanted > 0) nameTopRules(audit.pages.length, at, rules.length, (index, visit) => audit.on(rules[index]!, visit), wanted, (index, fail, warn): FolderRule => {
    const { ruleId, ruleName, categoryId, advisory } = rules[index]!;
    return { ruleId, ruleName, categoryId, advisory, failPages: fail, warnPages: warn };
  });
  return answer;
}

/** Give every folder that is shown the checks on most of its pages, one check at a time */
function nameTopRules(
  pages: number,
  at: ReadonlyArray<Node | null>,
  rules: number,
  on: (rule: number, visit: (page: number, status: 'fail' | 'warn') => void) => void,
  wanted: number,
  describe: (rule: number, fail: number, warn: number) => FolderRule
): void {
  // The shown folders each page is in: worked out once, and shared by the pages of an address
  const none: Node[] = [];
  const shownAt = new Map<Node, Node[]>();
  const within: Node[][] = [];
  for (let page = 0; page < pages; page++) {
    const own = at[page];
    if (!own) {
      within.push(none);
      continue;
    }
    let shown = shownAt.get(own);
    if (!shown) {
      shown = [];
      for (let node: Node | null = own; node; node = node.parent) if (node.row) shown.push(node);
      shownAt.set(own, shown);
    }
    within.push(shown);
  }
  const touched = new Set<Node>();
  const counted = new Set<Node>();
  for (let rule = 0; rule < rules; rule++) {
    on(rule, (page, status) => {
      for (const node of within[page]!) {
        if (node.fail + node.warn === 0) touched.add(node);
        node[status]++;
      }
    });
    for (const node of touched) {
      node.shown.push({ index: rule, fail: node.fail, warn: node.warn });
      node.fail = node.warn = 0;
      counted.add(node);
    }
    touched.clear();
  }
  for (const node of counted) {
    node.shown.sort((a, b) => b.fail + b.warn - (a.fail + a.warn) || b.fail - a.fail || a.index - b.index);
    node.row!.topRules = node.shown.slice(0, wanted).map(({ index, fail, warn }) => describe(index, fail, warn));
  }
}
