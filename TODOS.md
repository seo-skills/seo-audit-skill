# TODOS

Open work, with the context needed to pick it up. Work that is done is in
[CHANGELOG.md](CHANGELOG.md), not here: the last section says where each
finished group went.

P1 comes before P2, and P2 before P3. "Run" means the problem was reproduced,
"read" that it comes from the source. Items without a mark carry the evidence
in their text.

## Open in 9.0

- **P1: Scoring runs on one core.** Rules run on the main thread, so scoring
  takes about two thirds of a 5,000-page job, whatever the machine. Worker
  threads need the page context to be rebuilt in each worker (a crawled page is
  already parked as gzipped HTML and parsed again to be scored), and a per-run
  request service the workers share.
- **P1: `npm audit` findings with no fix.** They sit in transitive dependencies
  (cheerio's parser chain) and in zod, and npm lists no fixed version. cheerio
  parses pages from the audited site. Check again at each release, and update as
  soon as a fixed version exists.
- **P2: The packaged desktop app is untested on Windows and Linux.**
  `electron-builder.yml` has targets for both; only macOS was run.
- **P2: A site with an expired certificate gets an error, not a score.** The
  audit stops with exit 2 and says so. A report whose first finding is the
  certificate would say more.
- **P3: `NO_PROXY` ranges, and a proxy password in the desktop render.** An entry
  such as `10.0.0.0/8` matches nothing, and the desktop app's browser window has
  no answer for a proxy that asks for a password. `ALL_PROXY` is not read, and
  the certificate is not read through a SOCKS proxy.
- **P3: A damaged `.seomator/settings.json` is ignored without a word**, and the
  next `seomator config <key> <value>` overwrites it (run).
- **P3: Node.js 20 compiles the SQLite module.** `better-sqlite3` has no
  prebuilt binary for it, so an install needs Python and a C++ compiler. Raising
  `engines` to 22 would end that and drop Node.js 20 users.
- **P3: A link that redirects is still asked twice**: once by the status check,
  which follows it inside `fetch` and never sees its `Location`, and once by the
  redirect rules' `firstHop()`. Asking every status check hop by hop would save
  the second request.
- **P3: Uncrawled links grow a crawl's memory and its last phase.** Each takes a
  status check at the end of the run, and all are started at once.

## Crawling and requests

- **P3: Only the start host's robots.txt and sitemap URLs are stored.** A crawl of
  several hosts (`include_subdomains`) reads each host's own, but `audit_site` has
  one row per audit, so `compare` shows robots.txt and sitemap changes of the
  start host only, and the page view of another host says `not-stored`.
- **P3: The registrable domain comes from a short suffix table**
  (`src/crawler/scope.ts`), not the Public Suffix List. A rare suffix is read one
  label too short; naming the hosts in `crawler.hosts` avoids it.
- **P3: The desktop app has no phone layout.** `--phone-layout` works in the CLI,
  the web dashboard and MCP only.
- **P2: The site's own requests after the crawl do not wait a turn.** The status
  checks of internal link targets, and what rules ask the crawled host while
  scoring (first-hop checks, the redirect walk, `.md`, agent-file and
  `.well-known` probes), go out as fast as the site's pool allows
  (`per_host_concurrency`, 2 by default), `Crawl-delay` or not. Under
  `Crawl-delay: 1` a 9-page crawl sent 46 of them in about 0.1 s, while
  `docs/configuration.md` says a crawl waits at least the delay "between
  requests to its host". Spacing the link checks like page requests was
  measured on 27 recorded sites crawled to 10 pages: a wiki with 4,405 link
  targets took 15 minutes instead of 9 s, and a site with a 10 s delay 58
  minutes instead of 203 s. Spacing needs a bound first (a time budget, or a
  cap with the rest not measured), and the crawl's time estimate would have to
  count them. A turn hook on the run's `UrlService` would then cover every such
  request.
- **P2: A crawl checks every internal link of every page.** One 40-page crawl of
  a link-heavy test site sent about 450 extra requests. The external links' cap
  (2,000 within 300 s, most-linked first) is a model.
- **P2: Nothing is printed while the checks run when the report goes to a file.**
  Twenty-five pages of a live site took about seven minutes, nearly all of it in
  link checks and rule requests, with no line on stderr. `-v` prints the phases;
  a progress line per phase without it would do.
- **P2: `--max-duration` bounds page requests, not the run.** A 25-page crawl
  with `--max-duration 3` fetched 12 pages in 3 s, then checked links for about
  205 s. The CLI help says "stop requesting pages"; the run form calls the
  setting "Time limit, seconds". Cap the checks by the same deadline, or name
  the field for what it limits.
- **P2: Three config keys are parsed, validated and not acted on.** Each default
  matches what happens, `seomator config validate` warns when one is changed, and
  `src/config/validator.ts` holds the list.
  - `crawler.breadth_first`: the queue is always breadth-first. Decide the order
    together with `max_prefix_budget`.
  - `crawler.follow_redirects`: redirects are followed by hand so the chain can
    be recorded. Honouring `false` means stopping at the first hop and deciding
    what the `redirect-*` rules report then.
  - `crawler.max_prefix_budget`: no prefix budget exists. It is the guard against
    a crawl spending all its pages inside `/blog/`.
- **P2: Nothing reads a crawl back out of `project.db`.** `db migrate` and
  `db stats` are its only users; `analyze` reads the crawl files under
  `.seomator/crawls/`. Either build a `loadCrawl` on the database, after which
  `--archive` can be the migration's default again, or retire the store:
  `audit --crawl` keeps its pages in `audits.db` now. Users have files in it, so
  it is the maintainer's decision.
- **P2: Resume covers `audit --crawl` only.** `crawl --resume` still warns, and
  runs started from the dashboard, the desktop app or MCP keep no answers to
  resume from.
- **P2: A crawl blocked on part of the site is not capped.** Only the start page
  caps a crawl, so a site whose whole `/blog/` went noindex passes. A cap on the
  share of crawled pages that cannot be indexed needs a threshold that does not
  flag a 10-page crawl's one login page.
- **P2: `analyze` cannot apply the robots.txt cap.** A stored crawl keeps pages,
  not the site's robots.txt, so a replay caps on noindex only. `crawl` also
  stores depth 0 for every page, which is why `analyze` finds the start page by
  crawl order.
- **P2: A link checked from the cache has no final URL.** A target answered from
  the link cache carries a status only, so `links-external-redirect` says "not
  measured" on a second run where the first one warned. The rule is never
  scored, and the behaviour is documented.
- **P2: The crawler fetches the slash-stripped form of a URL** in some cases, and
  URL rules judge the URL that was asked for, not the one served: auditing
  `/en-us/docs/page`, which redirects to `/en-US/Docs/Page`, passes
  `url-uppercase`. Deciding which URL every rule and stored result should name
  comes first.
- **P3: A page known only through a redirect between two pages of the site** is
  still keyed by the URL that was linked in the checks between pages. The start
  page's case is fixed; the general case needs the redirect map in every lookup.
- **P3: Treat a redirect to the same site as part of the entry URL.**
  `example.com` → `www.example.com` or `shop.example.co.uk` → `example.co.uk`
  should count as one site. It needs the public suffix list to tell a registrable
  domain from a shared suffix.
- **P3: `analyze` can grade a synthetic INP**, because a crawl stores INP without
  the flag that says it was simulated (read).
- **P3: Fetch everything first, then score**, so a crash during scoring never
  repeats requests.

## Rules

- **P1: Promote the advisory rules.** New rules are reported and not scored until
  their verdicts have been checked on a corpus of real sites, replayed offline
  (stored HTML, headers, redirect chains, recorded responses and the crawl
  clock). `scripts/verdict-diff.mjs` compares two recordings. Also decide whether
  a past `unavailable_after` on the start page should cap the score like
  noindex.
- **P2: Rules whose data is not collected yet.**
  - `perf-source-maps` reads inline scripts and the document's headers only, so a
    page whose external files reference public maps passes.
  - `cwv-cls` is one unthrottled lab sample. A page with a late font swap read 0
    in four of seven runs and 0.159 to 0.194 in the others. Throttle, or take
    several samples.
  - `security-hsts-directives` (advisory) asks for HSTS preload on a subdomain,
    which cannot be preloaded. `security-csp-xss` ignores host allowlists without
    `'strict-dynamic'`.
  - Declarative shadow DOM: names projected through `<slot>` read as empty in
    `a11y-aria-labels`, `a11y-form-labels` and `a11y-link-text`, and Playwright's
    `page.content()` drops shadow roots, so the rendered DOM does not help.
  - Most schema rules read JSON-LD only, so a microdata or RDFa site is told "No
    X schema found". `schema-breadcrumb` and `schema-present` read all three.
  - The sitemap loader stops at 50,000 URLs. The report says it was cut, but a
    larger sitemap's other URLs are not read.
- **P2: Judgment calls.**
  - `technical-url-structure` fails an uppercase path that `url-uppercase`
    already warns on. Downgrade, or leave uppercase to one rule.
  - `crawl-canonical-form-drift` compares the trailing-slash form across
    unrelated paths. Flag only one path in both forms, or a canonical that
    differs from the form served.
  - `eeat-author-byline` misses a visible "by X contributors",
    `eeat-editorial-policy` misses a "Writing guidelines" link, and
    `eeat-trust-signals` matches `[class*="member"]` inside "remember".
- **P2: The core canonical checks pass with nothing to check.** Some rules pass
  when no canonical is declared, and `images` scores 100 on a page with no
  images. The page-level caps hold the overall score of a blank page down (30,
  from an uncapped 83), so this is about the category scores. Before changing it,
  `calculateOverallScore()` has to skip a category with nothing measured, and
  every place that prints a category score has to show "—".
- **P2: Import Search Console data from a CSV.** Let `audit` and `crawl` read a
  Performance export (pages with clicks and impressions) so findings on pages
  that earn traffic rank first, and an orphan page with impressions reads as more
  urgent than one without. No API access needed.
- **P2: Say in which version a rule's verdict last changed.** A per-rule field
  (`explain`, JSON, the rules doc) would let a reader of a compare tell a verdict
  fix from a change on the site. Decided against for 9.0; the
  [upgrade guide](docs/upgrading-to-9.md) lists the changes instead.
- **P3: Messages and small verdicts, from checks on real pages.** Recheck each
  before fixing; some rules have changed since.
  - `url-stop-words` splits acronyms into letters (`H, T, M, L`).
  - `perf-font-loading` claims `display=swap` from an empty list.
  - `security-password-http` and `security-brand-impersonation` describe elements
    that are absent.
  - The E-E-A-T privacy and terms counts include documentation pages
    (`/Web/Privacy`, `Define_terms_with_HTML`).
  - `a11y-identical-links-purpose` strips punctuation, so `<title>` and "title"
    read as one name.
  - `crawl-sitemap-duplicate-urls` shows the normalized URL, not the one in the
    file.
  - `security-csp` says "configured with 1 directives".
  - `links-localhost` flags development ports on any host.
  - `crawl-blocked-images` reads SEOmator's own robots.txt group, not
    Googlebot's.
- **P3: Root causes of layout shift from a performance trace.** When the rendered
  layout-shift check cannot name the element that moved, read the DevTools
  trace's layout-shift records (sources and their rectangles) instead.
- **P3: Hand-tuned impact values per rule.** `rule.weight × category.weight`
  ranks well enough; bespoke impact is a separate exercise.
- **P3: A page carbon estimate** from transfer sizes.

## Command line and configuration

- **P2: Config surface gaps.**
  - The presets ship `*.pdf` exclude patterns that match nothing, because patterns
    match the whole path.
  - `config <key> <value>` writes the JSON settings file, never `seomator.toml`,
    and does not check the value (run).
  - `project.domains` is read by no command; `config validate` says so.
  - The `ci` preset's `delay_ms = 0` still leaves 200 ms between requests, because
    the gap is the larger of `delay_ms` and `per_host_delay_ms`.
- **P2: Ctrl-C during a browser render exits 130 before the `aborted` error
  document is written.** Playwright's own SIGINT handler wins; SIGTERM works.
- **P2: `seomator db prune --older-than <duration>`**, with `--dry-run` and
  `--keep-latest <n>` per domain. Audits are stored by default and `audits.db`
  has no retention control (page HTML has one: `[storage]`).
  `AuditsDatabase.deleteAudit()` exists, and `ON DELETE CASCADE` covers the child
  tables.
- **P2: Secrets in output.** A report can carry a token or key that appears in a
  page's HTML, a URL or a header. Redact known secret shapes before any format is
  written.
- **P3: Numeric flags accept trailing characters.** `parseIntValue` in
  `src/cli.ts` uses `parseInt`, so `-m 50x` runs as 50 and `-m 1e4` as 1 (run).
  Rejecting them changes every numeric flag at once.
- **P3: `-o /dev/stdout` into a pipe stops after 64 KB with EAGAIN.** Writing to
  stdout without `-o` works.
- **P3: `--max-duration` and `--min-coverage` are accepted on a single-page
  audit**, where they do nothing. A notice would do.
- **P3: `analyze` has no `--min-coverage` and `crawl` no `--ignore-crawl-delay`.**
- **P3: `analyze` says "Crawling and auditing up to N pages..."** while it reads a
  stored crawl (`src/reporters/progress.ts`).
- **P3: `crawl` says "1 page stayed rate-limited after their retries".**
- **P3: `db stats` counts an imported file as still to migrate**, because
  `db migrate` leaves the original in place on purpose, and it counts legacy files
  from the working directory rather than `SEOMATOR_HOME`. `db migrate` exits 0
  when it lists files it could not read.
- **P3: `report --list` keeps ANSI colours when piped with `NO_COLOR=1`.**
- **P3: A fetch-blocked port (such as `:1`) is classified as `unknown`** ("bad
  port").
- **P3: Extraction caps are silent.** Values are cut at 1 KB and 50 per page with
  no note in the output.
- **P3: Deprecated flags name no version in which they go**, and `--save`'s notice
  is suppressed in JSON mode, where the only affected users are.
- **P3: Remove the legacy JSON report store**: `--json-report`, the deprecated
  `--save`, `src/storage/report-store.ts` and `.seomator/reports/`. It was
  announced in 3.4.0, and `seomator db migrate` imports the files. Removing a flag
  belongs in a major version.
- **P3: Commit SHA per audit.** When the CLI runs inside a git repository, record
  the commit and branch on the audit so `compare` can say "between commit A and
  commit B", with a `--commit <sha>` override for CI. Decide first which
  repository counts: the working directory may not be the audited site's.
- **P3: A re-audit of only the pages whose findings were fixed.**
- **P3: `[external_links] broken_statuses`**: let a team count a status as broken.
- **P3: `self doctor` checks the MCP setup.** MCP saves also still use the
  blocking busy retry.
- **P3: Documentation of error codes on one page** (`docs/errors.md`), with the
  wait a rate-limited run suggests in a field of its own.

## Network guard and MCP

- **P1: Browser renders under the network guard.** Every engine request goes
  through `netFetch` and the run's private-address policy, but a browser render
  (Playwright, or the desktop app's window) loads a page's own resources without
  it. Route each render request through the same check, then let MCP render
  without `--allow-private`.
- **P2: A local target's addresses are allowed on any port.** A page on
  `localhost:3000` can make the audit request another local service. Pinning by
  port alone would break the http-to-https redirects pinning exists for, so allow
  the ports the entry redirect chain used.
- **P2: The link cache is read before the network policy is checked.** A strict
  MCP run can learn a private URL's earlier status that way. Check the policy
  first.
- **P2: `--allow-host` cannot express an IPv6 target** (`[::1]:port`): a bracket
  mismatch in the connector.
- **P2: Memory in long-lived processes.** The MCP server keeps every finished
  run's result and session until it exits: keep the summary and the audit id, or
  evict after a while as `AuditSession` does. The per-run URL memo keeps whole
  response bodies for `needBytes: 'all'` requests: keep the parsed result, and
  bound the memo by total size.
- **P3: MCP `crawl-too-slow` rounds both durations to minutes.** With a limit of
  6 s and an estimate of 59 s the message reads "may take up to 1 min, past the 1
  min limit". `projectedS` in the same error is exact.

## Dashboard, desktop app and reports

- **P2: Project settings in the dashboard and the desktop app.** Their runs read
  `[storage]` only: no `[external_links]`, `[rule_options]`, `[[custom.*]]` or
  overrides. Read a project's `seomator.toml` there too (`serve --config`), and
  say on a rerun when the audit used settings the run does not apply.
- **P2: Publish the desktop app.** `npm run electron:dist` builds it from source.
  Missing: an Apple Developer ID and notarization (a universal signed DMG, with
  both render paths tried in a packaged app from a clean account), a Windows
  signing decision, a release workflow, a download section in the README, and
  then an in-app update.
- **P2: Group findings** (`extras.groups`) shown as expandable groups in the rule
  card, and one `details.table` contract drawn the same on every surface.
- **P2: Group not-measured checks by reason in the reports.** The dashboard does;
  the console counts only the render and crawl groups, and HTML and markdown list
  them flat.
- **P2: The dashboard has no "Ignored by config" row or override chip.** Every
  report has the first.
- **P2: Unknown category ids in `POST /api/runs` are dropped silently.**
- **P3: Crawl states in the run view**: a preparation state before a crawl with a
  `Crawl-delay` ("Keep going", "Restart without the delay"), rate-limit copy with
  a countdown and Try again.
- **P3: Site and Custom checks sections**: states for not run, nothing found,
  truncated and unreadable; output caps of 50 rows with a pointer to JSON; stacked
  tables below 640 px; a full Link Score list with a URL filter; sidebar anchors;
  a keyboard-only walkthrough.
- **P3: A one-time "new scoring model" note on the audit page.** The compare page
  and the trend chart mark the change already.
- **P3: The dashboard and the desktop app group history by hostname**, so two
  ports of one host are one site.
- **P3: The first audit of a site.** The audit page offers "Compare with
  previous", which leads to "Nothing to compare yet". That state is drawn with the
  shared error card: `role="alert"` and a paragraph for a title, where a quieter
  role and a heading would read better with a screen reader.
- **P3: Close the fix loop.** Nothing marks a finding handled. A "since last
  audit" strip on the audit page is composition over the score trend and
  `compare`.
- **P3: Page counts per status on a rule's summary.** It carries the worst status
  and a total of affected pages, so a rule that fails one page and warns on 999
  ranks as if all 1,000 failed.
- **P3: Desktop parity check for axe-core.** The desktop app runs axe-core in its
  own window, on another Chromium version. Compare a fixed list of axe ids between
  the two renderers.
- **P3: Record and replay desktop renders.** The desktop app renders in its own
  window rather than through the CLI's browser path, so it needs its own way to
  record them.
- **P3: A self-contained history and comparison page** (`report --history`,
  `compare --format html`) from the stored audits, sharing the HTML report's
  design.
- **P3: Visual regression tests.** The contrast and token tests cover the drift
  that happened so far.
- **P3: Print stylesheet for the HTML report.** There is a small one; consultants
  print these.
- **P3: Fewer output formats.** Six surfaces are the root cause of drift between
  them. Needs usage data nobody has.
- **P4: A run queue**, so a second `POST /api/runs` waits instead of returning
  409. It needs a queue view in the UI.
- **P4: LAN exposure for `serve` (`--host`)**, with a token in an `HttpOnly`
  cookie for the event stream (native `EventSource` cannot send headers), a
  `Host` check relaxed to the bound interface, and TLS or an explicit "plaintext"
  acknowledgement.
- **P4: An `@seomator/dashboard` package** for `dist/web`, if the size of the main
  package becomes a problem.
- **P4: Keyboard shortcuts** (`/` focuses the URL field, `r` runs again) and a
  "View:" link the CLI prints while a dashboard is running.
- **P4: Scheduled audits**, with a schedule stored in `~/.seomator`. Needs a
  daemon or the operating system's scheduler.

## Updates and releases

- **P2: Update status agents can read.** `<update/>` in the `llm` report, an
  `update` key in `--format json`, the status on MCP `audit_url` and
  `audit_status`. From the local cache only, absent in CI and in tests, never
  stored.
- **P2: Update status in the dashboard.** `/api/update-status` (cache only) and a
  quiet line in the header; `serve` refreshes the cache every 24 h.
- **P2: Docs mirror.** `release-assets` uploads rendered `docs/` per release and a
  `docs/latest/` alias, so error hints keep working without the GitHub repository.
- **P3: `release-assets --resign`** for the leaked-key runbook: upload only the
  manifest again with a new key, and purge it.
- **P3: `self update` on a real Windows machine.** Until then Windows prints the
  npm command (`manual-update-required`).
- **P3: One release command** for version, publish, prepare and promote.
- **P3: Per-version adoption**; npm's downloads API covers it for now.
- **P3: Windows code signing**, before any Windows desktop update.

## Repository

- **P2: One copy of the skill.** `SKILL.md` and `references/rules.md` in the root
  are copies of the files in `skill/`. `check:docs` keeps the numbers in step, not
  the text.
- **P2: No CI.** Nothing runs the tests, `check:docs` or a fresh install on other
  systems. A job that installs the package and times the first audit would also
  catch a native module that no longer installs.
- **P3: A `compare` workflow for pull requests** in `docs/ci-gates.md`: a job
  summary with the score change and the regressed rules.
- **P3: `scripts/verdict-diff.mjs`: the "Scores" block still counts the rules the
  diff leaves out by name**, so two playbacks of one rendered recording can show
  "no verdict moved" and a category score that differs.
- **P3: The better-sqlite3 rebuild between Electron and the CLI.**
  `npm run rebuild:electron` and `rebuild:cli` wrap it and re-sign the module. An
  N-API build, or a second `node_modules`, would remove it.

## Finished, and where it is described

| Group | Where |
|---|---|
| Scoring weights of the core rules, exit codes 0/1/2/130 for `analyze` and `compare` | CHANGELOG 5.0.0 |
| `crawler.delay_ms`, `--config`, `[output]`, `[rules] enable`/`disable`, `-o` into a new folder, `http-error`, formats that stream to stdout | CHANGELOG 3.4.0 to 4.1.0 |
| Score caps shown with their reason, one request per URL, private-address policy, link cache with `--refresh`, `--fail-under`, `--staging` in the run form, `[crawler]` settings in `audit`, `rule_options` | CHANGELOG 8.0.0 |
| `self update`, `skill install`, usage errors that exit 2, the database module in `self doctor` | CHANGELOG 8.1.0 |
| Memory of large crawls, `stoppedByMemory`, own pool for link checks, `coverage.offHost`, crawls of several hosts, sitemap-only pages, NDJSON reports, `.jsonl` crawls, passes counted instead of listed, `--resume`, protocol and minification read from the render, the certificate and TLS version, scoring-model marks in `compare` and the trend, rule verdict fixes | CHANGELOG 9.0.0 |
| DESIGN.md, the CI guide ([docs/ci-gates.md](docs/ci-gates.md)), exit code 130 in the README | in the repository |
