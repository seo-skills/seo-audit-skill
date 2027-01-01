#!/usr/bin/env node
/**
 * Sync the rule/category counts and version strings in the docs with the live
 * registry.
 *
 * The CLI derives everything it prints — `getVersion()` for the version,
 * `getRuleCount()` for the count — so the code cannot drift. The prose could,
 * and did: at the time this was written the same repository claimed 251 rules
 * (published dist), 261 (README section heading), 287 (skill clone), and 316
 * (every other doc), while the registry held 320.
 *
 * Usage:
 *   node scripts/sync-docs.mjs            rewrite the docs in place
 *   node scripts/sync-docs.mjs --check    report drift, exit 1, change nothing
 *
 * Requires `npm run build` first, since the counts are read from `dist/`.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

const distEntry = join(root, 'dist', 'index.js');
if (!existsSync(distEntry)) {
  console.error('sync-docs: dist/index.js is missing. Run `npm run build` first.');
  process.exit(1);
}

const { getRuleCount, getRulesByCategory, categories } = await import(distEntry);
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const ruleCount = getRuleCount();
const categoryCount = categories.length;

if (!Number.isInteger(ruleCount) || ruleCount === 0) {
  console.error('sync-docs: the registry reported no rules. Refusing to write 0 into the docs.');
  process.exit(1);
}

/**
 * Rewrites keyed to the phrases that carry a *total*, never a bare number.
 *
 * The docs also list a per-category count on every category line ("Core SEO
 * (19 rules)"). A blanket `\d+ rules` replacement would flatten all of those to
 * the total, so every pattern here is anchored on surrounding words that only
 * ever appear next to a total.
 */
const anyTotal = [/(?<![\w/.-])\d{3}(?= (?:SEO )?(?:audit )?rules\b)/gi, String(ruleCount)];

const rewrites = [
  // "across 316 rules and 20 categories", "against 316 rules across 20 categories"
  [/\b(across|against|with) \d+ rules (and|across) \d+ categories/g,
    `$1 ${ruleCount} rules $2 ${categoryCount} categories`],
  // "**316 rules** across **20 categories**", "**316 rules** in **20 categories**"
  [/\*\*\d+ rules\*\* (across|in) \*\*\d+ categories\*\*/g,
    `**${ruleCount} rules** $1 **${categoryCount} categories**`],
  // "**398 rules across 20 weighted categories**" in references/rules.md
  [/\*\*\d+ rules across \d+ weighted categories\*\*/g,
    `**${ruleCount} rules across ${categoryCount} weighted categories**`],
  // "for all 316 rules", and "All 148 rules" at the start of a cell or
  // sentence — the case-sensitive version of this pattern walked straight past
  // three docs that capitalise it.
  [/\ball (\d+) rules\b/gi, (whole) => whole.replace(/\d+/, String(ruleCount))],
  // "## Categories & Rules (261 total)"
  [/\(\d+ total\)/g, `(${ruleCount} total)`],
  // ...and the contents link to that heading, whose anchor carries the count:
  // it stayed at 373 when the heading moved on, so the link went nowhere
  [/#categories--rules-\d+-total\b/g, `#categories--rules-${ruleCount}-total`],
  // "Runs 261 audit rules against each page" — the phrasing that drifted to 261
  // while every other total tracked, because no pattern here matched it.
  [/\bRuns \d+ audit rules\b/g, `Runs ${ruleCount} audit rules`],
  // Any other total: "- `src/rules/` - 414 audit rules in 20 category
  // subdirectories" and "(398 rules," both went stale beside the patterns
  // above. No category comes near 100 rules, so three digits are a total.
  anyTotal,
  // "Current version: **3.5.0**." in CLAUDE.md. Hand-corrected on 2026-09-04
  // and stale again the same day, because the version rewrite only ever
  // reached the skill frontmatter.
  [/(Current version: \*\*)\d+\.\d+\.\d+(\*\*)/g, `$1${version}$2`],
  // The CLI banner as pasted in the quickstart: "v6.0.0  •  https://seomator.com".
  // The doc now shows the banner the CLI really prints, which carries no totals.
  [/\bv\d+\.\d+\.\d+(\s*•\s*https:\/\/seomator\.com)/g, `v${version}$1`],
  // The version the guides show and require: `seomator --version` output in the
  // quickstart and the agent guide, the configuration how-to's prerequisite, and
  // the dashboard guide's prerequisite and sample row. All four stayed at 6.0.0
  // while 7.0.0 was being cut and check:docs reported them in sync.
  [/(seomator --version\n```\n\n```\n)\d+\.\d+\.\d+(\n```)/g, `$1${version}$2`],
  [/(`seomator --version` prints `)\d+\.\d+\.\d+(`)/g, `$1${version}$2`],
  [/\b(SEOmator )\d+\.\d+\.\d+( on Node\.js)/g, `$1${version}$2`],
  [/("engineVersion":")\d+\.\d+\.\d+(")/g, `$1${version}$2`],
  // The update check's request header, quoted in the README's privacy note.
  [/\b(seomator-cli\/)\d+\.\d+\.\d+\b/g, `$1${version}`],
  // The quickstart's ASCII banner: "v2.2.0  •  148 rules  •  16 categories".
  [/v\d+\.\d+\.\d+(\s*•\s*)\d+ rules(\s*•\s*)\d+ categories/g,
    `v${version}$1${ruleCount} rules$2${categoryCount} categories`],
  // skill/README.md: "**55 SEO Rules** across 9 categories".
  // README features: "**332 SEO Audit Rules** across 20 categories".
  [/\*\*\d+ SEO( Audit)? Rules\*\* across \d+ categories/g,
    (whole) => `**${ruleCount} SEO${whole.includes('Audit') ? ' Audit' : ''} Rules** across ${categoryCount} categories`],
];

/** The skill manifest tracks the package it wraps. */
const frontmatterVersion = [/^(\s*version:\s*)"[^"]*"/m, `$1"${version}"`];

const targets = [
  // The released skill. The copies at the root are written from it, below.
  { file: 'skill/SKILL.md', rules: [...rewrites, frontmatterVersion] },
  { file: 'README.md', rules: rewrites },
  { file: 'CLAUDE.md', rules: rewrites },
  // Said 414 while the registry held 416: the agents' guide was never a target
  { file: 'AGENTS.md', rules: rewrites },
  { file: 'docs/SEO-AUDIT-RULES.md', rules: rewrites },
  // Three files that drifted to 148 rules / 16 categories / v2.2.0 while
  // `check:docs` reported green, because none of them was ever a target. A
  // drift guard that covers four of seven public docs is worse than none: it
  // makes the other three look checked.
  { file: 'docs/README.md', rules: rewrites },
  { file: 'docs/quickstart.md', rules: rewrites },
  { file: 'skill/README.md', rules: rewrites },
  { file: 'docs/technical-architecture.md', rules: rewrites },
  { file: 'docs/configuration.md', rules: rewrites },
  // Rewritten to the Diataxis structure on 2026-10-15. Totals in any page a
  // reader treats as current belong under the guard, not just the five above.
  { file: 'docs/introduction.md', rules: rewrites },
  { file: 'docs/ai-agent-integration.md', rules: rewrites },
  { file: 'docs/WEB-DASHBOARD.md', rules: rewrites },
  { file: 'docs/ELECTRON-APP.md', rules: rewrites },
  { file: 'docs/STORAGE-ARCHITECTURE.md', rules: rewrites },
  // Shipped with the skill, and it said 398 while the registry held 415
  { file: 'skill/references/rules.md', rules: rewrites },
  // The one-line description npm shows
  { file: 'package.json', rules: rewrites },
  { file: 'DESIGN.md', rules: [anyTotal] },
  // These name the oldest version they hold for, which is not the current one
  { file: 'docs/custom-checks.md', rules: [anyTotal] },
  { file: 'docs/ci-gates.md', rules: [anyTotal] },
];

const changed = [];
for (const { file, rules } of targets) {
  const path = join(root, file);
  if (!existsSync(path)) continue;

  const before = readFileSync(path, 'utf8');
  const after = rules.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), before);

  if (after !== before) {
    changed.push(file);
    if (!checkOnly) writeFileSync(path, after, 'utf8');
  }
}

/**
 * Per-category counts appear as "Core SEO (19 rules)" beside a label that is
 * usually the category name. Where a doc uses a different label, it is aliased
 * here rather than guessed, and any label that resolves to no category is
 * reported instead of being quietly skipped — a renamed category should surface
 * as a failure, not rot silently.
 */
const LABEL_ALIASES = { 'Core SEO': 'core', Core: 'core' };

const categoryByLabel = new Map(categories.map((c) => [c.name, c.id]));
for (const [label, id] of Object.entries(LABEL_ALIASES)) categoryByLabel.set(label, id);

const liveByCategoryId = new Map(categories.map((c) => [c.id, getRulesByCategory(c.id).length]));

const unresolvedLabels = [];
const seenCategoryIds = new Set();

// "**Label** (N rules)" in SKILL.md, "### Label (N rules)" in README.md.
const CATEGORY_LINE = /(\*\*|### )([A-Za-z0-9/ -]+?)(\*\*)? \((\d+) rules?\)/g;

// docs/SEO-AUDIT-RULES.md heads each category "### <Category> (N rules)"; it
// was only ever checked for totals, so a per-category count there could drift.
for (const file of ['skill/SKILL.md', 'README.md', 'docs/SEO-AUDIT-RULES.md']) {
  const path = join(root, file);
  if (!existsSync(path)) continue;

  const before = readFileSync(path, 'utf8');
  const after = before.replace(CATEGORY_LINE, (whole, open, label, close, says) => {
    const id = categoryByLabel.get(label.trim());
    if (!id) {
      unresolvedLabels.push({ file, label: label.trim() });
      return whole;
    }
    seenCategoryIds.add(id);
    const live = liveByCategoryId.get(id);
    if (Number(says) === live) return whole;
    // Legal Compliance holds a single rule and reads "(1 rule)".
    const noun = live === 1 ? 'rule' : 'rules';
    return `${open}${label}${close ?? ''} (${live} ${noun})`;
  });

  if (after !== before) {
    if (!changed.includes(file)) changed.push(file);
    if (!checkOnly) writeFileSync(path, after, 'utf8');
  }
}

/** "| `core` | Core | 11% | 28 | …" in the skill's rules reference */
const CATEGORY_ROW = /^\| `([a-z0-9]+)` \| [^|]+ \| \d+% \| \d+ \|/gm;

for (const file of ['skill/references/rules.md']) {
  const path = join(root, file);
  if (!existsSync(path)) continue;

  const before = readFileSync(path, 'utf8');
  const after = before.replace(CATEGORY_ROW, (whole, id) => {
    const category = categories.find((c) => c.id === id);
    if (!category) {
      unresolvedLabels.push({ file, label: id });
      return whole;
    }
    return `| \`${id}\` | ${category.name} | ${category.weight}% | ${liveByCategoryId.get(id)} |`;
  });

  if (after !== before) {
    if (!changed.includes(file)) changed.push(file);
    if (!checkOnly) writeFileSync(path, after, 'utf8');
  }
}

/**
 * "| `core-title-length` | Title should be ... (advisory) |": a rule's row says
 * that the rule moves no score, where that is so. Six rules were advisory
 * and their rows did not say it.
 */
const RULE_ROW = /^\| `([a-z0-9-]+)` \| (.+?) \|$/gm;
const SAYS_ADVISORY = /\((?:[^()]*, )?advisory(?:, [^()]*)?\)|\bAdvisory$/;
/** "Share Buttons | 1 | warn | ...": where the weight has a column, the mark stands beside it */
const WEIGHT_COLUMN = /^(\| `[^`]+` \| [^|]+ \| \d+)(?= \|)/;
const advisoryById = new Map(categories.flatMap((c) => getRulesByCategory(c.id)).map((rule) => [rule.id, rule.advisory === true]));
const notAdvisory = [];

for (const file of ['README.md', 'docs/SEO-AUDIT-RULES.md']) {
  const path = join(root, file);
  if (!existsSync(path)) continue;

  const before = readFileSync(path, 'utf8');
  const after = before.replace(RULE_ROW, (whole, id, says) => {
    const advisory = advisoryById.get(id);
    if (advisory === undefined || advisory === SAYS_ADVISORY.test(says)) return whole;
    if (advisory) return WEIGHT_COLUMN.test(whole) ? whole.replace(WEIGHT_COLUMN, '$1 (advisory)') : `${whole.slice(0, -2)} (advisory) |`;
    notAdvisory.push(`${file}: ${id}`);
    return whole;
  });

  if (after !== before) {
    if (!changed.includes(file)) changed.push(file);
    if (!checkOnly) writeFileSync(path, after, 'utf8');
  }
}

/**
 * The "fix in this order" list carries a weight per category, and the list is
 * ordered by that weight. Both drifted: it claimed Core 12 / Performance 12 /
 * Accessibility 4 while the registry said 11 / 10 / 7, and with Accessibility
 * at 7 the list was no longer in the order it promises — it had Accessibility
 * eleventh, below three 5% categories.
 *
 * Values are rewritten and the lines re-sorted by live weight. The sort is
 * stable, so categories that share a weight keep the hand-chosen order they
 * already had, and the prose after each dash is carried across untouched.
 */
const WEIGHT_LINE = /^(\d+)\. \*\*([A-Za-z0-9/ -]+?)\*\* \((\d+)%\)( - .*)$/;
const weightByCategoryId = new Map(categories.map((c) => [c.id, c.weight]));

for (const file of ['skill/SKILL.md']) {
  const path = join(root, file);
  if (!existsSync(path)) continue;

  const before = readFileSync(path, 'utf8');
  const lines = before.split('\n');

  // The block is the one run of consecutive numbered weight lines.
  let start = -1;
  let end = -1;
  for (let i = 0; i < lines.length; i++) {
    if (WEIGHT_LINE.test(lines[i])) {
      if (start === -1) start = i;
      end = i;
    } else if (start !== -1 && i > end + 1) {
      break;
    }
  }
  if (start === -1) continue;

  const parsed = [];
  let unresolved = false;
  for (let i = start; i <= end; i++) {
    const m = lines[i].match(WEIGHT_LINE);
    if (!m) continue;
    const label = m[2].trim();
    const id = categoryByLabel.get(label);
    if (!id) {
      unresolvedLabels.push({ file, label });
      unresolved = true;
      continue;
    }
    parsed.push({ label, prose: m[4], weight: weightByCategoryId.get(id) });
  }
  // A label the registry does not know means the block cannot be rebuilt
  // safely; it is already reported, so leave the file alone.
  if (unresolved || parsed.length === 0) continue;

  parsed.sort((a, b) => b.weight - a.weight);
  const rebuilt = parsed.map((c, i) => `${i + 1}. **${c.label}** (${c.weight}%)${c.prose}`);
  const after = [...lines.slice(0, start), ...rebuilt, ...lines.slice(end + 1)].join('\n');

  if (after !== before) {
    if (!changed.includes(file)) changed.push(file);
    if (!checkOnly) writeFileSync(path, after, 'utf8');
  }
}

/**
 * `skill/` is the skill: releases read it. The root holds a copy, where
 * `npx skills add` and people browsing the repo look first. Numbers were kept
 * equal in both and the text was not, so each copy ended up with a sentence
 * the other lacked. Now the copy is written, never edited.
 */
const COPIES = [
  ['skill/SKILL.md', 'SKILL.md'],
  ['skill/references/rules.md', 'references/rules.md'],
  ['skill/references/commands.md', 'references/commands.md'],
];
for (const [source, copy] of COPIES) {
  const text = readFileSync(join(root, source), 'utf8');
  const path = join(root, copy);
  if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
  changed.push(`${copy} (a copy of ${source}: edit that one)`);
  if (!checkOnly) writeFileSync(path, text, 'utf8');
}

const missingFromDocs = categories.filter((c) => !seenCategoryIds.has(c.id));

console.log(`sync-docs: registry has ${ruleCount} rules across ${categoryCount} categories, package is v${version}`);

if (changed.length === 0) {
  console.log('sync-docs: totals and version already in sync.');
} else if (checkOnly) {
  console.error(`sync-docs: out of sync: ${changed.join(', ')}`);
} else {
  console.log(`sync-docs: updated ${changed.join(', ')}`);
}

// Not auto-fixable: a label the registry does not know, or a category the docs
// never mention. Both need a human, so both are reported loudly.
if (unresolvedLabels.length > 0) {
  console.warn('\nsync-docs: doc labels that match no category (rename, or add an alias):');
  for (const u of unresolvedLabels) console.warn(`  ${u.file}: "${u.label}"`);
}

if (notAdvisory.length > 0) {
  console.warn('\nsync-docs: rules the docs call advisory that move the score:');
  for (const row of notAdvisory) console.warn(`  ${row}`);
}

if (missingFromDocs.length > 0) {
  console.warn('\nsync-docs: categories the docs never list:');
  for (const c of missingFromDocs) {
    console.warn(`  ${c.name} (${c.id}) — ${liveByCategoryId.get(c.id)} rules`);
  }
}

if (checkOnly && (changed.length > 0 || unresolvedLabels.length > 0 || notAdvisory.length > 0 || missingFromDocs.length > 0)) {
  process.exit(1);
}
