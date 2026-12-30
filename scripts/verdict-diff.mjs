#!/usr/bin/env node
/**
 * Which rule verdicts moved between two builds of SEOmator.
 *
 * Reads the JSON of `seomator audit --format json` runs, one or two from a
 * base build and one or two from a head build, all of the same site with the
 * same config, and prints what changed. It makes no network request and
 * imports nothing from `src/` or `dist/`, so the base and head builds can be
 * any two versions.
 *
 * Usage:
 *   node scripts/verdict-diff.mjs --base a1.json [--base a2.json] --head b1.json [--head b2.json]
 *   node scripts/verdict-diff.mjs --help
 *
 * Two runs per side separate a change from noise: a rule whose result differs
 * between the two runs of one side is counted as unstable, never as moved.
 *
 * Page key. Results are matched on `details.pageUrl`, the URL the run
 * requested, reduced to a key so the same page matches whichever form each
 * build requested:
 *   - scheme and host lower case, default port and userinfo dropped
 *   - the fragment dropped
 *   - a trailing slash dropped (`/a/` and `/a` match; the root stays `/`)
 *   - query parameters sorted by name, then value
 *   - tracking parameters removed: `utm_*`, `mc_*`, `gclid`, `fbclid`, `_ga`
 * Every row still prints the exact URL each side requested, without userinfo.
 *
 * Refusals (exit 1, reason on stderr):
 *   - an error envelope (`"error": true`): the run exited 2 and has no results
 *   - an audit that is not per page (`coverage.detail` other than `per-page`),
 *     such as a saved report, whose rows are aggregated across pages
 *   - two different URLs of one audit that map to one key (both are named)
 *   - the two runs of one side whose replay manifests list different page or
 *     check misses (see below)
 *   - a run made under replay next to one made live, on one side or across
 *     the two: a live run reads the site as it is now, a replayed one the
 *     recordings, so a moved verdict could come from either
 *
 * Replay manifests. A run made under the replay layer (`SEOMATOR_REPLAY`)
 * with `-o <name>.json` leaves `<name>.replay-manifest.json` beside it: every
 * request the recordings had no answer for, and what it was for. Page fetches
 * and checks make the same requests on every run of a build, so two runs of
 * one side must miss exactly the same ones, since equal counts can hide
 * different missing URLs. A render's misses are different: the page's own
 * scripts build beacon URLs from clocks and random ids, and which requests
 * they make at all depends on timing, so no recording answers them twice and
 * they differ between any two runs. They never cause a refusal. They are
 * compared by method, origin and path (query dropped), counted per run and
 * listed by side; their effect on a rule shows as that rule being unstable.
 * Misses that only one side has are listed apart.
 *
 * Rules left out. A run whose manifest says it rendered pages (`render`) has
 * no real timing, so the timing rules are left out: `cwv-*`,
 * `perf-response-time`, and `perf-lcp-subparts` and `perf-cls-unsized-image`,
 * which read the same LCP and layout-shift entries. When the render was played
 * back (`mode` "playback"), the browser's answers came from the recorded HAR,
 * and these are left out too:
 *   - `perf-http2`: the browser reports every played-back response as
 *     HTTP/1.1;
 *   - `perf-download-weight`: playback serves the recorded body already
 *     decoded, so a transfer size is the decoded size plus headers;
 *   - `perf-asset-compression`, `perf-minify-css`, `perf-minify-js`,
 *     `perf-image-encoding`, `images-oversized-delivery`: they read a file's
 *     `content-length`, and playback adds one, the decoded size, to every file
 *     recorded without it;
 *   - `redirect-resource-chain`, `redirect-resource-broken`,
 *     `redirect-resource-loop`: playback follows a file's recorded redirect
 *     itself and answers with the final response, so the render sees no hop;
 *   - `js-failed-requests`, when any run has render misses: playback aborts a
 *     request it has no answer for, and that counts as a failed request.
 * Compare these on live runs. The output names each group left out and why,
 * and marks their entries in the gate.
 *
 * Output, in order: the per-rule summary (pages that moved worse, better,
 * changed without a direction, unstable, and present on one side only), the
 * change in each side's CI gate, the page x rule rows (status, score, weight
 * and advisory on both sides, with both messages), pages on one side only,
 * the overall and per-category scores, then the replay misses.
 *
 * Exit codes: 0 diff printed (also when nothing moved), 1 refused,
 * 2 usage error, 3 unexpected failure (stack on stderr).
 *
 * The whole flow, base build against this checkout's build, on one recorded
 * site (record it once with SEOMATOR_REPLAY=record and the same command):
 *
 *   BASE=$(mktemp -d)/base && git worktree add --detach "$BASE" main
 *   (cd "$BASE" && npm ci && npm run build) && npm run build
 *   REC=/path/to/recordings/example.com     # never inside this repo
 *   URL=https://example.com/
 *   OUT=$(mktemp -d)
 *   for side in base head; do
 *     if [ "$side" = base ]; then CLI="$BASE/dist/cli.js"; else CLI="$PWD/dist/cli.js"; fi
 *     for run in 1 2; do
 *       (cd "$(mktemp -d)" && SEOMATOR_HOME="$(mktemp -d)" SEOMATOR_REPLAY=playback SEOMATOR_REPLAY_DIR="$REC" \
 *         node "$CLI" audit "$URL" --crawl --format json -o "$OUT/$side$run.json")
 *     done
 *   done
 *   node scripts/verdict-diff.mjs --base "$OUT/base1.json" --base "$OUT/base2.json" \
 *     --head "$OUT/head1.json" --head "$OUT/head2.json"
 *   git worktree remove "$BASE"
 *
 * Each run starts in an empty directory with its own SEOMATOR_HOME, so no
 * seomator.toml, link cache or history from another run is read. Both builds
 * need the replay layer (`src/net/replay.ts`); one without it ignores
 * SEOMATOR_REPLAY and runs live, leaves no manifest, and the diff is refused
 * as a replayed side against a live one. To gate, add `--config gate.toml`
 * with `fail_ci` only on rule ids both builds know; gate new rule ids in a
 * separate head-only run.
 */

import { existsSync, readFileSync } from 'node:fs';

const USAGE = `Usage: node scripts/verdict-diff.mjs --base a1.json [--base a2.json] --head b1.json [--head b2.json]

Compares the JSON of seomator audit runs from a base build and a head build
and prints which rule verdicts moved. Pass one or two runs per side; with two,
a result that differs between the runs of one side is counted as unstable.

Exit codes: 0 diff printed, 1 refused, 2 usage error, 3 unexpected failure.
The script header documents the page key and the full base-vs-head flow.`;

class UsageError extends Error {}
class Refusal extends Error {}

const TRACKING_EXACT = new Set(['gclid', 'fbclid', '_ga']);
const TRACKING_PREFIXES = ['utm_', 'mc_'];
/**
 * Rules a replayed render cannot judge; see "Rules left out" in the header.
 * `when` is what the runs' manifests must show: a render under replay, a
 * render played back, or a played-back render with render misses.
 */
const LEFT_OUT = [
  {
    when: 'render',
    test: (ruleId) => /^cwv-/.test(ruleId) || ['perf-response-time', 'perf-lcp-subparts', 'perf-cls-unsized-image'].includes(ruleId),
    label: 'timing rules (cwv-*, perf-response-time, perf-lcp-subparts, perf-cls-unsized-image)',
    reason: 'a replayed render has no real timing',
  },
  {
    when: 'playback',
    ids: ['perf-http2'],
    reason: 'the browser reports every played-back response as HTTP/1.1',
  },
  {
    when: 'playback',
    ids: ['perf-download-weight'],
    reason: 'playback serves recorded bodies already decoded, so transfer sizes are decoded sizes plus headers',
  },
  {
    when: 'playback',
    ids: ['perf-asset-compression', 'perf-minify-css', 'perf-minify-js', 'perf-image-encoding', 'images-oversized-delivery'],
    reason: 'they read content-length, and playback adds one (the decoded size) to every file recorded without it',
  },
  {
    when: 'playback',
    ids: ['redirect-resource-chain', 'redirect-resource-broken', 'redirect-resource-loop'],
    reason: "playback follows a file's recorded redirect itself and answers with the final response, so the render sees no hop",
  },
  {
    when: 'render-miss',
    ids: ['js-failed-requests'],
    reason: 'playback aborts each request its recording lacks, and those count as failed requests',
  },
].map((group) => ({ test: (ruleId) => group.ids.includes(ruleId), label: group.ids?.join(', '), ...group }));

/** The groups of `LEFT_OUT` that apply to these runs */
function leftOutGroups(runs) {
  const manifests = runs.map((run) => run.manifest).filter(Boolean);
  const rendered = manifests.filter((manifest) => manifest.render);
  const played = rendered.filter((manifest) => manifest.mode === 'playback');
  const applies = {
    render: rendered.length > 0,
    playback: played.length > 0,
    'render-miss': played.some((manifest) => manifest.renderMisses.length > 0),
  };
  return LEFT_OUT.filter((group) => applies[group.when]);
}

function isTracking(name) {
  const lower = name.toLowerCase();
  return TRACKING_EXACT.has(lower) || TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/** The matching key of a requested URL; see the header */
function pageKey(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return String(raw);
  }
  let path = url.pathname;
  if (path.length > 1) path = path.replace(/\/+$/, '') || '/';
  const params = [...url.searchParams]
    .filter(([name]) => !isTracking(name))
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const query = new URLSearchParams(params).toString();
  return `${url.protocol}//${url.host}${path}${query ? `?${query}` : ''}`;
}

/** A URL as printed: exactly as requested, minus any userinfo */
function display(raw) {
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return String(raw);
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return String(raw);
  }
}

function parseArgs(argv) {
  const base = [];
  const head = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    const match = /^--(base|head)(?:=(.*))?$/.exec(arg);
    if (!match) throw new UsageError(`unknown argument: ${arg}`);
    const value = match[2] ?? argv[++i];
    if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError(`--${match[1]} needs a file`);
    (match[1] === 'base' ? base : head).push(value);
  }
  for (const [name, files] of [['base', base], ['head', head]]) {
    if (files.length < 1 || files.length > 2) throw new UsageError(`pass one or two --${name} files (got ${files.length})`);
  }
  return { base, head };
}

function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ERR_STRING_TOO_LONG') {
      throw new UsageError(`${file} is longer than one string can be (512 MB): write it with --json-compact, or compare fewer pages (-m) or categories (-c)`);
    }
    throw new UsageError(`cannot read ${file}: ${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal(`${file} is not JSON`);
  }
}

function manifestPathOf(file) {
  return /\.json$/i.test(file) ? file.replace(/\.json$/i, '.replay-manifest.json') : `${file}.replay-manifest.json`;
}

function readManifest(file) {
  const path = manifestPathOf(file);
  if (!existsSync(path)) return null;
  const manifest = readJson(path);
  if (!manifest || !Array.isArray(manifest.misses)) throw new Refusal(`${path} is not a replay manifest (no "misses" list)`);
  // A miss only a render made; one a page fetch or a check also made is compared exactly
  const renderOnly = (miss) => Array.isArray(miss.purposes) && miss.purposes.length > 0 && miss.purposes.every((purpose) => purpose === 'render');
  const listed = (misses, form) => [...new Set(misses.map((miss) => `${miss.method ?? 'GET'} ${form(miss.url)}`))].sort();
  return {
    path,
    recordings: manifest.recordings ?? null,
    mode: manifest.mode ?? null,
    render: manifest.render === true,
    misses: listed(manifest.misses.filter((miss) => !renderOnly(miss)), display),
    renderMisses: listed(manifest.misses.filter(renderOnly), originAndPath),
  };
}

/** A render miss as compared: origin and path, without query or fragment */
function originAndPath(raw) {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return String(raw);
  }
}

/** Pages every rule but the crawl's own ran on: those with results from more than one rule */
function scoredPages(audit) {
  const rulesOn = new Map();
  for (const category of audit.categoryResults) {
    for (const result of category.results) {
      const url = typeof result.details?.pageUrl === 'string' ? result.details.pageUrl : audit.url;
      rulesOn.set(url, (rulesOn.get(url) ?? 0) + 1);
    }
  }
  return (audit.coverage?.pages ?? [...rulesOn.keys()]).filter((url) => (rulesOn.get(url) ?? 0) > 1);
}

/**
 * The passing results of a category, one row a page. From schema 10 on, a
 * report counts passes per rule and lists the rest, so a scored page with no
 * row for a rule passed it. A count that does not add up is refused: the
 * comparison would invent or lose rows.
 */
function passesOf(category, audit) {
  if (!category.rules) return [];
  const scored = scoredPages(audit);
  const rows = [];
  for (const rule of category.rules) {
    if (rule.passed === 0) continue;
    const listed = new Set(
      category.results
        .filter((result) => result.ruleId === rule.ruleId)
        .map((result) => (typeof result.details?.pageUrl === 'string' ? result.details.pageUrl : audit.url))
    );
    const pages = scored.filter((url) => !listed.has(url));
    if (pages.length !== rule.passed) {
      throw new Refusal(`Rule ${rule.ruleId} passed on ${rule.passed} pages, but ${pages.length} scored pages have no result for it`);
    }
    for (const pageUrl of pages) {
      rows.push({ ruleId: rule.ruleId, status: 'pass', score: 100, weight: rule.weight, advisory: rule.advisory, details: { pageUrl } });
    }
  }
  return rows;
}

/** One audit JSON, checked and indexed by page key */
function loadRun(file) {
  const audit = readJson(file);
  if (!audit || typeof audit !== 'object' || Array.isArray(audit)) throw new Refusal(`${file} is not an audit`);
  if (audit.error === true) {
    throw new Refusal(
      `${file} is an error envelope (code ${audit.code ?? 'unknown'}: ${audit.message ?? 'no message'}). The run exited 2 and has no results to compare.`
    );
  }
  if (audit.coverage?.detail !== 'per-page') {
    throw new Refusal(
      `${file} is not a per-page audit (coverage.detail is ${JSON.stringify(audit.coverage?.detail ?? null)}). Use the JSON a live \`seomator audit --format json\` run writes; a saved report holds one aggregated row per rule.`
    );
  }
  if (!Array.isArray(audit.categoryResults)) throw new Refusal(`${file} has no categoryResults`);

  const pages = new Map();
  const urlOfKey = new Map();
  for (const category of audit.categoryResults) {
    for (const result of [...category.results, ...passesOf(category, audit)]) {
      const url = typeof result.details?.pageUrl === 'string' ? result.details.pageUrl : audit.url;
      const key = pageKey(url);
      const seen = urlOfKey.get(key);
      if (seen === undefined) urlOfKey.set(key, url);
      else if (seen !== url) {
        throw new Refusal(`${file}: two pages map to one key (${key}): ${display(seen)} and ${display(url)}. Their rows cannot be told apart.`);
      }
      let page = pages.get(key);
      if (!page) {
        page = { url, rules: new Map() };
        pages.set(key, page);
      }
      if (page.rules.has(result.ruleId)) throw new Refusal(`${file}: rule ${result.ruleId} appears twice for ${display(url)}`);
      page.rules.set(result.ruleId, {
        category: category.categoryId,
        status: result.status,
        score: result.score,
        weight: result.weight,
        advisory: result.advisory === true,
        message: result.message ?? '',
      });
    }
  }
  const categories = new Map(audit.categoryResults.map((category) => [category.categoryId, category.score]));
  return { file, audit, pages, categories, manifest: readManifest(file) };
}

const fingerprint = (r) => (r ? `${r.status}|${r.score}|${r.weight}|${r.advisory ? 'advisory' : ''}` : 'absent');

/** Refuse a side whose runs did not see the same recordings; render misses are not compared */
function checkManifests(side, runs) {
  if (runs.length < 2) return;
  const [a, b] = runs;
  if (!a.manifest !== !b.manifest) {
    const replayed = a.manifest ? a : b;
    const live = a.manifest ? b : a;
    throw new Refusal(`${side}: ${replayed.file} ran under replay and ${live.file} did not (no ${manifestPathOf(live.file)}). Compare runs made the same way.`);
  }
  if (!a.manifest) return;
  const onlyA = a.manifest.misses.filter((miss) => !b.manifest.misses.includes(miss));
  const onlyB = b.manifest.misses.filter((miss) => !a.manifest.misses.includes(miss));
  if (onlyA.length === 0 && onlyB.length === 0) return;
  const sample = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? `, and ${list.length - 5} more` : '');
  throw new Refusal(
    `${side}: the replay manifests of ${a.file} and ${b.file} list different page and check misses (${a.manifest.misses.length} and ${b.manifest.misses.length}).` +
      (onlyA.length ? ` Only ${a.file}: ${sample(onlyA)}.` : '') +
      (onlyB.length ? ` Only ${b.file}: ${sample(onlyB)}.` : '')
  );
}

/** Refuse a base and a head made differently: one under replay, the other live */
function checkSides(baseRuns, headRuns) {
  const [base, head] = [baseRuns[0], headRuns[0]];
  if (!base.manifest === !head.manifest) return;
  const [replayed, live] = base.manifest ? ['base', 'head'] : ['head', 'base'];
  const liveRun = base.manifest ? head : base;
  throw new Refusal(
    `${replayed} ran under replay and ${live} ran live (no ${manifestPathOf(liveRun.file)}). ` +
      'A live run reads the site as it is now and a replayed one reads the recordings, so a moved verdict could be either. Compare runs made the same way.'
  );
}

function sideState(runs, key) {
  const perRun = runs.map((run) => run.pages.get(key));
  const present = perRun.filter(Boolean).length;
  return { perRun, present, all: present === runs.length, none: present === 0 };
}

function ruleValues(state, ruleId) {
  return state.perRun.map((page) => page?.rules.get(ruleId));
}

function stable(values) {
  return values.every((value) => value !== undefined) && new Set(values.map(fingerprint)).size === 1;
}

function direction(base, head) {
  if (base.status !== 'not-measured' && head.status !== 'not-measured' && base.score !== head.score) {
    return head.score < base.score ? 'worse' : 'better';
  }
  return 'other';
}

function urlsOf(state) {
  const urls = [...new Set(state.perRun.filter(Boolean).map((page) => display(page.url)))];
  return urls.join(' | ');
}

function changedFields(base, head) {
  const fields = ['status', 'score', 'weight'].filter((field) => base[field] !== head[field]);
  if (base.advisory !== head.advisory) fields.push(head.advisory ? 'now advisory' : 'now scored');
  return fields.join(', ');
}

function describe(result) {
  if (!result) return 'absent';
  return `${result.status} ${result.score} w${result.weight}${result.advisory ? ' advisory' : ''}`;
}

function quote(message) {
  const text = String(message).replace(/\s+/g, ' ').trim();
  return `"${text.length > 160 ? `${text.slice(0, 157)}...` : text}"`;
}

function pad(rows) {
  const widths = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, String(cell).length)));
  return rows.map((row) =>
    row
      .map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i]) : String(cell).padStart(widths[i])))
      .join('  ')
      .trimEnd()
  );
}

function gateOf(audit) {
  const gate = audit.gate;
  if (!gate) return null;
  const ids = (list) => (Array.isArray(list) ? list.map((entry) => (typeof entry === 'string' ? entry : entry.ruleId)).sort() : []);
  return {
    exitCode: gate.exitCode,
    score: gate.score,
    failUnder: gate.failUnder,
    failed: (gate.failedCiRules ?? [])
      .map((entry) => `${entry.ruleId} (${[...new Set((entry.pages ?? []).map(pageKey))].length} pages)`)
      .sort(),
    unevaluated: ids(gate.unevaluated),
    skipped: ids(gate.skipped),
  };
}

function sideGate(runs) {
  const gates = runs.map((run) => gateOf(run.audit));
  const keys = gates.map((gate) => JSON.stringify(gate && { ...gate, score: undefined }));
  return { gate: gates[0], unstable: new Set(keys).size > 1 };
}

function listChange(label, base, head) {
  const added = head.filter((item) => !base.includes(item));
  const removed = base.filter((item) => !head.includes(item));
  const lines = [];
  for (const item of removed) lines.push(`  ${label}: - ${item} (base only)`);
  for (const item of added) lines.push(`  ${label}: + ${item} (head only)`);
  return lines;
}

function scoreText(values) {
  const distinct = [...new Set(values.map((value) => (value === undefined ? '-' : String(value))))];
  return distinct.join('|');
}

function diff(baseRuns, headRuns) {
  const out = [];
  const print = (line = '') => out.push(line);
  const leftOut = leftOutGroups([...baseRuns, ...headRuns]);
  const ruleIncluded = (ruleId) => !leftOut.some((group) => group.test(ruleId));
  // A gate entry starts with its rule id
  const markLeftOut = (items) => items.map((item) => (ruleIncluded(item.split(' ')[0]) ? item : `${item} [left out above]`));

  print(`Verdict diff: base ${baseRuns.map((run) => run.file).join(', ')}; head ${headRuns.map((run) => run.file).join(', ')}`);
  for (const group of leftOut) print(`Left out: ${group.label}, since ${group.reason}`);

  const keys = [...new Set([...baseRuns, ...headRuns].flatMap((run) => [...run.pages.keys()]))].sort();
  const summary = new Map();
  const bump = (ruleId, column) => {
    const row = summary.get(ruleId) ?? { worse: 0, better: 0, other: 0, unstable: 0, baseOnly: 0, headOnly: 0 };
    row[column]++;
    summary.set(ruleId, row);
  };
  const moved = [];
  const unstableRows = [];
  const oneSide = [];
  const pagesOneSide = [];
  let matched = 0;

  for (const key of keys) {
    const base = sideState(baseRuns, key);
    const head = sideState(headRuns, key);
    if (base.none || head.none) {
      pagesOneSide.push({ key, side: base.none ? 'head' : 'base', urls: urlsOf(base.none ? head : base) });
      continue;
    }
    matched++;
    const ruleIds = new Set();
    for (const page of [...base.perRun, ...head.perRun]) for (const ruleId of page?.rules.keys() ?? []) ruleIds.add(ruleId);
    for (const ruleId of [...ruleIds].sort()) {
      if (!ruleIncluded(ruleId)) continue;
      const baseValues = ruleValues(base, ruleId);
      const headValues = ruleValues(head, ruleId);
      const inBase = baseValues.some(Boolean);
      const inHead = headValues.some(Boolean);
      const baseStable = !inBase || stable(baseValues);
      const headStable = !inHead || stable(headValues);
      if (!baseStable || !headStable || !base.all || !head.all) {
        bump(ruleId, 'unstable');
        unstableRows.push({ ruleId, key, base, head, baseValues, headValues });
        continue;
      }
      if (!inBase || !inHead) {
        bump(ruleId, inBase ? 'baseOnly' : 'headOnly');
        oneSide.push({ ruleId, key, side: inBase ? 'base' : 'head', state: inBase ? base : head, result: (inBase ? baseValues : headValues)[0] });
        continue;
      }
      if (fingerprint(baseValues[0]) === fingerprint(headValues[0])) continue;
      const way = direction(baseValues[0], headValues[0]);
      bump(ruleId, way);
      moved.push({ ruleId, key, way, base, head, b: baseValues[0], h: headValues[0] });
    }
  }

  print(`Pages: ${matched} on both sides, ${pagesOneSide.filter((p) => p.side === 'base').length} base only, ${pagesOneSide.filter((p) => p.side === 'head').length} head only`);
  print();
  print('Per-rule summary (pages)');
  if (summary.size === 0) print('  no verdict moved');
  else {
    const rows = [['  rule', 'worse', 'better', 'other', 'unstable', 'base only', 'head only']];
    for (const [ruleId, row] of [...summary].sort(([a], [b]) => a.localeCompare(b))) {
      rows.push([`  ${ruleId}`, row.worse, row.better, row.other, row.unstable, row.baseOnly, row.headOnly]);
    }
    for (const line of pad(rows)) print(line);
  }

  print();
  print('Gate');
  const baseGate = sideGate(baseRuns);
  const headGate = sideGate(headRuns);
  if (!baseGate.gate || !headGate.gate) print('  no gate on one side (not an `audit` command run)');
  else {
    const lines = [];
    if (baseGate.unstable) lines.push('  base: the gate differs between its runs');
    if (headGate.unstable) lines.push('  head: the gate differs between its runs');
    if (baseGate.gate.exitCode !== headGate.gate.exitCode) lines.push(`  exit code: base ${baseGate.gate.exitCode}, head ${headGate.gate.exitCode}`);
    lines.push(...listChange('fail_ci failed', markLeftOut(baseGate.gate.failed), markLeftOut(headGate.gate.failed)));
    lines.push(...listChange('not evaluated', markLeftOut(baseGate.gate.unevaluated), markLeftOut(headGate.gate.unevaluated)));
    lines.push(...listChange('skipped', markLeftOut(baseGate.gate.skipped), markLeftOut(headGate.gate.skipped)));
    if (lines.length === 0) print(`  unchanged (exit ${baseGate.gate.exitCode}, fail under ${baseGate.gate.failUnder})`);
    for (const line of lines) print(line);
  }

  print();
  print('Page x rule changes');
  if (moved.length === 0 && oneSide.length === 0 && unstableRows.length === 0) print('  none');
  for (const row of moved) {
    print(`  ${row.ruleId}  ${row.way} (${changedFields(row.b, row.h)})`);
    print(`    base  ${describe(row.b)}  ${urlsOf(row.base)}  ${quote(row.b.message)}`);
    print(`    head  ${describe(row.h)}  ${urlsOf(row.head)}  ${quote(row.h.message)}`);
  }
  for (const row of oneSide) {
    print(`  ${row.ruleId}  ${row.side} only`);
    print(`    ${row.side}  ${describe(row.result)}  ${urlsOf(row.state)}  ${quote(row.result.message)}`);
  }
  for (const row of unstableRows) {
    print(`  ${row.ruleId}  unstable`);
    row.baseValues.forEach((value, i) => print(`    base run ${i + 1}  ${describe(value)}  ${row.base.perRun[i] ? display(row.base.perRun[i].url) : '(page not crawled)'}${value ? `  ${quote(value.message)}` : ''}`));
    row.headValues.forEach((value, i) => print(`    head run ${i + 1}  ${describe(value)}  ${row.head.perRun[i] ? display(row.head.perRun[i].url) : '(page not crawled)'}${value ? `  ${quote(value.message)}` : ''}`));
  }

  if (pagesOneSide.length > 0) {
    print();
    print('Pages on one side only');
    for (const page of pagesOneSide) print(`  ${page.side} only  ${page.urls}`);
  }

  print();
  print('Scores (base -> head)');
  const rows = [['  overall', scoreText(baseRuns.map((run) => run.audit.overallScore)), '->', scoreText(headRuns.map((run) => run.audit.overallScore)), delta(baseRuns[0].audit.overallScore, headRuns[0].audit.overallScore)]];
  const categoryIds = [...new Set([...baseRuns, ...headRuns].flatMap((run) => [...run.categories.keys()]))];
  for (const id of categoryIds) {
    const b = baseRuns.map((run) => run.categories.get(id));
    const h = headRuns.map((run) => run.categories.get(id));
    rows.push([`  ${id}`, scoreText(b), '->', scoreText(h), delta(b[0], h[0])]);
  }
  for (const line of pad(rows)) print(line);

  print();
  print('Replay');
  const baseManifest = baseRuns[0].manifest;
  const headManifest = headRuns[0].manifest;
  // checkSides() refused a replayed side against a live one
  if (!baseManifest && !headManifest) print('  live runs on both sides (no replay manifest)');
  else {
    if (baseManifest.recordings !== headManifest.recordings) print(`  recordings differ: base ${baseManifest.recordings}, head ${headManifest.recordings}`);
    const baseOnly = baseManifest.misses.filter((miss) => !headManifest.misses.includes(miss));
    const headOnly = headManifest.misses.filter((miss) => !baseManifest.misses.includes(miss));
    const shared = baseManifest.misses.length - baseOnly.length;
    print(`  page and check misses: ${shared} misses on both sides, ${baseOnly.length} base only, ${headOnly.length} head only (recordings: ${headManifest.recordings})`);
    for (const miss of baseOnly) print(`  base only  ${miss}`);
    for (const miss of headOnly) print(`  head only  ${miss}`);
    // Render misses vary run to run (see the header): each side's runs together
    const renderOf = (runs) => [...new Set(runs.flatMap((run) => run.manifest.renderMisses))];
    const perRun = (runs) => runs.map((run) => run.manifest.renderMisses.length).join('|');
    const baseRender = renderOf(baseRuns);
    const headRender = renderOf(headRuns);
    if (baseRender.length > 0 || headRender.length > 0) {
      const renderBaseOnly = baseRender.filter((miss) => !headRender.includes(miss)).sort();
      const renderHeadOnly = headRender.filter((miss) => !baseRender.includes(miss)).sort();
      print(
        `  render misses, by origin and path: base ${perRun(baseRuns)} and head ${perRun(headRuns)} per run; ` +
          `${baseRender.length - renderBaseOnly.length} on both sides, ${renderBaseOnly.length} base only, ${renderHeadOnly.length} head only`
      );
      for (const miss of renderBaseOnly) print(`  render, base only  ${miss}`);
      for (const miss of renderHeadOnly) print(`  render, head only  ${miss}`);
    }
  }
  return out.join('\n');
}

function delta(base, head) {
  if (typeof base !== 'number' || typeof head !== 'number') return '';
  const change = head - base;
  return change === 0 ? '' : `(${change > 0 ? '+' : ''}${Math.round(change * 10) / 10})`;
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const baseRuns = args.base.map(loadRun);
  const headRuns = args.head.map(loadRun);
  checkManifests('base', baseRuns);
  checkManifests('head', headRuns);
  checkSides(baseRuns, headRuns);
  process.stdout.write(`${diff(baseRuns, headRuns)}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    process.stderr.write(`verdict-diff: ${error.message}\n\n${USAGE}\n`);
    process.exitCode = 2;
  } else if (error instanceof Refusal) {
    process.stderr.write(`verdict-diff: refused: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`verdict-diff: unexpected failure\n${error?.stack ?? error}\n`);
    process.exitCode = 3;
  }
}
