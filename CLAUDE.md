# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SEOmator is a comprehensive SEO audit tool (`@seomator/seo-audit`) with 425 rules across 20 categories. It ships as both a **CLI tool** (published to npm) and an **Electron desktop app** (local only). It fetches web pages, parses HTML with Cheerio, optionally measures Core Web Vitals via Playwright, and scores pages against SEO best practices.

## Critical Rules (read before making changes)

### package.json Dual-Purpose Constraints

The `package.json` serves **both** the npm CLI package and the Electron desktop app. These fields have strict requirements:

| Field | Value | Why |
|-------|-------|-----|
| `main` | `./dist-electron/main/index.js` | **Electron reads this** to find the main process entry. DO NOT change to `./dist/cli.js` or Electron will execute Commander CLI instead of launching the app window. |
| `exports` | `./dist/index.js` | **npm/Node.js consumers use this** for programmatic imports (`import { Auditor } from '@seomator/seo-audit'`). Takes priority over `main` in modern Node.js. |
| `bin` | `./dist/cli.js` | **npm CLI users use this** (`seomator` command). |
| `files` | `["dist"]` | **Only `dist/` ships to npm.** This is the firewall — `electron/`, `dist-electron/`, `scripts/` never reach npm users. |

**If you change `main` to anything other than the Electron entry, `npm run electron:dev` will break** — Electron will print Commander help text and exit instead of opening the app window.

### Dependency Split: CLI vs Electron

- **`dependencies`**: Only CLI packages (cheerio, commander, playwright, etc.). These are what npm users install.
- **`optionalDependencies`**: `better-sqlite3` alone. Where it cannot be compiled, the install still succeeds and audits run without being stored, so only `src/storage/open-database.ts` may load it, and never with a static `import`.
- **`devDependencies`**: Electron-only packages (react, react-dom, react-router-dom, zustand, electron, electron-vite, tailwindcss, etc.).
- **Never move react/zustand/electron packages into `dependencies`** — npm users would download ~15MB of unused Electron UI code.

### npm Publishing Checklist

1. Verify `dependencies` contains only CLI packages (no react, zustand, electron)
2. Verify `files: ["dist"]` — only CLI build ships
3. `npm run build` → cleans `dist/`, builds the CLI and library with tsup, then the dashboard bundle (`web:build`)
4. `npm pack --dry-run` → confirm only `dist/` files + README + package.json
5. `npm publish --access public`
6. The `prepublishOnly` script auto-runs `npm run build` before publish
7. `npm run release:assets -- prepare`, then `-- promote <version>`: publishes the
   skill, source archive and signed `latest.json` to downloads.seomator.com. Skip it
   and `seomator skill install` reports `skill-not-published` for the new version.
   Setup, rollback and the leaked-key runbook: `docs/RELEASING.md`

Published as `@seomator/seo-audit` on npm. Current version: **9.1.0**.

### Version Numbers

**After 9.0.0, stay on 9.x**: new features and rules go out as 9.1.0, 9.2.0, and
fixes as 9.1.1. Never raise the major version on your own, even for a change that
looks breaking: keep the old behaviour working or ask first. 10.0.0 needs the
maintainers' explicit decision. The same rule for a release: `docs/RELEASING.md`.

### better-sqlite3 Native Module ABI

`better-sqlite3` is a C++ addon compiled against a specific Node.js ABI. Electron and CLI/Node.js use different ABIs:

```bash
npm run rebuild:electron   # Before running Electron
npm run rebuild:cli        # Before running CLI tests
```

**You must recompile when switching between Electron and CLI.** Failure produces
a cryptic `NODE_MODULE_VERSION mismatch` error.

**Use the npm scripts, not `electron-rebuild` directly.** On Apple Silicon the
artifact `electron-rebuild` restores carries a signature the kernel refuses at
load, even though `codesign -v` calls it "valid on disk". The Electron main
process then dies inside `dlopen` before drawing a window:

```
Exception:   EXC_BAD_ACCESS, SIGKILL (Code Signature Invalid)
Termination: CODESIGNING, code 2, "Invalid Page"
```

There is no stdout, no stack trace and no window — the only evidence is a crash
report in `~/Library/Logs/DiagnosticReports/Electron-*.ips`. `npm run
electron:dev` simply appears to do nothing. This cost four sessions of the
desktop app being written off as untestable.

Both scripts run `scripts/resign-native.mjs`, which re-signs the module ad-hoc
(`codesign --force --sign -`). Re-signing a good binary is harmless, and the
script is a no-op off macOS.

### Zero Modifications to `src/`

The Electron app is **purely additive** — all Electron code lives in `electron/`. The `src/` directory is shared by both CLI and Electron through direct imports (via the `@core` alias in electron-vite config). Never put Electron-specific code in `src/`.

## Build & Development Commands

### CLI

```bash
npm run build          # clean dist/, tsup (src/cli.ts and src/index.ts), then web:build into dist/web
npm run dev            # tsup in watch mode (CLI and library only, not the dashboard)
npm run test:run       # Run all tests once (vitest)
npm test               # Run tests in watch mode
```

Run locally after building:
```bash
./dist/cli.js audit https://example.com --no-cwv
```

Run a single test file:
```bash
npx vitest run src/rules/core/core.test.ts
```

### Electron Desktop App

```bash
npm run rebuild:electron   # Required before first run, and after any rebuild:cli
npm run electron:dev   # Dev mode with Vite HMR + Electron hot reload
npm run electron:build # Production build (main + preload + renderer)
npm run electron:pack  # Build + package into distributable
```

### Local Web Dashboard (`seomator serve`)

```bash
npm run web:build      # Build the browser bundle into dist/web
npm run web:dev        # API (node --watch) + Vite dev server, concurrently
./dist/cli.js serve    # Serve stored audits on 127.0.0.1:7360
```

The dashboard and the Electron app render **the same React code** from `ui/`.
The only difference is the transport behind `getAPI()`: Electron supplies the
IPC bridge, the browser gets an HTTP adapter. A change in `ui/` affects both —
build and check both before assuming a UI fix is done.

`serve` mints a per-launch token, sets it as an `HttpOnly` cookie on every
document response, and writes it to `$SEOMATOR_HOME/serve.json` (0600) for
scripted access as `X-SEOmator-Token`. Restarting the server invalidates any
open tab's cookie: the UI detects the 401 and asks for a reload, because
retrying the same fetch can never pick up a new cookie.

### Lint, types and the pre-push hook

```bash
npm run lint           # Biome, linter only (no formatter); biome.jsonc says why a rule is off
npm run typecheck      # src/, ui/ and electron/, one tsconfig each; unused code is an error
npm run hooks:install  # point git at .githooks/ (npm run build does this in a clone)
```

`.githooks/pre-push` runs lint, typecheck, the whole test suite, `check:docs` and
`check:tokens` before a push, in under two minutes, with a temporary
`SEOMATOR_HOME`. There is no CI: this hook is the gate. A failure names its log
file; `git push --no-verify` goes past it.

### Docs and token drift

```bash
npm run check:docs     # Rule/category totals, version, relative links and CLI flags across the docs
npm run check:tokens   # ui/styles/tokens.css matches src/design/tokens.ts
```

Both run in `prepublishOnly`. `src/design/tokens.ts` is the single source for
every colour; `ui/styles/tokens.css` is generated from it by a Vite plugin at
`buildStart`. Never edit the generated file, and never put a hex literal in
`ui/` — a test rejects both.

## Architecture

### Rule System (the core abstraction)

The entire audit engine is built on a **self-registering rule pattern**:

1. **`defineRule()`** (`src/rules/define-rule.ts`) - Creates and validates an `AuditRule` object with `id`, `name`, `description`, `category`, `weight`, and `run(context)` function.

2. **`registerRule()`** (`src/rules/registry.ts`) - Stores rules in a global `Map<string, AuditRule>`. Throws on duplicate IDs.

3. **Category `index.ts` files** (e.g., `src/rules/core/index.ts`) - Import individual rule files and call `registerRule()` for each. This is the registration point.

4. **`src/rules/loader.ts`** - Static-imports all 20 category `index.ts` files. The act of importing triggers side-effect registration. `loadAllRules()` exists for API compat but rules load at import time.

5. **Result helpers**: `pass(ruleId, message, details?)`, `warn(...)`, `fail(...)` return `RuleResult` with scores 100/50/0 respectively.

### Adding a New Rule

1. Create `src/rules/<category>/<rule-name>.ts` exporting a const created via `defineRule()`
2. Rule ID convention: `<category>-<descriptive-name>` (e.g., `core-canonical-conflicting`)
3. Import and `registerRule()` in `src/rules/<category>/index.ts`
4. The `run` function receives `AuditContext` and returns `RuleResult` (or Promise)

### AuditContext

Defined in `src/types/audit-context.ts`. Every rule receives the same context object containing:
- **Always available**: `url`, `html`, `$` (CheerioAPI), `headers`, `statusCode`, `responseTime`, `cwv`, `links`, `images`, `invalidLinks`, `specialLinks`, `figures`, `inlineSvgs`, `pictureElements`
- **Tier 2 (network-fetched, optional)**: `robotsTxtContent`, `sitemapContent`, `sitemapUrls`, `redirectChain`
- **Tier 4 (Playwright, optional)**: `renderedHtml`, `rendered$` (CheerioAPI of rendered DOM)

### Scoring Model

- **Rule level**: `pass`=100, `warn`=50, `fail`=0 (`src/scoring/scoring.ts`)
- **Category score**: Weighted average of rule scores within the category
- **Overall score**: Weighted average of category scores using category weights
- **Passes are counted, not listed**: `CategoryResult.rules` holds a `RuleTally` per rule (passed, warned, failed, not measured); `CategoryResult.results` holds only what did not pass, unless the run asked for `includePassed`. Read counts with the helpers in `src/scoring/rule-tally.ts`, never by filtering `results` for passes
- **Advisory and not-measured results count for nothing**: a rule defined with `advisory: true` is reported but never moves a score, and neither does a `notMeasured()` result. `countsTowardScore()` in `src/rules/define-rule.ts` is the one test every total uses
- **Category weights must sum to exactly 100** (validated by `validateCategoryWeights()` in `src/categories/index.ts`)

### 20 Categories & Weights

core(11%), perf(10%), links(8%), images(8%), security(8%), a11y(7%), technical(7%), crawl(5%), schema(5%), content(5%), js(5%), social(3%), eeat(3%), url(3%), redirect(3%), mobile(2%), i18n(2%), htmlval(2%), geo(2%), legal(1%)

### Audit Flow

`Auditor` class (`src/audit/auditor.ts`) orchestrates:
1. `loadAllRules()` → triggers static imports
2. `fetchSinglePage()` (`page-render.ts`) → HTTP fetch + Cheerio parse → `AuditContext`
3. (Optional) `renderSinglePage()` (`page-render.ts`) → CWV metrics + rendered DOM
4. `enrichContext()` → fetches robots.txt + sitemap once per audit
5. `askForPage()` (`request-checks.ts`) → external links, images, then scripts and stylesheets (`run-files.ts`), then `RuleRunner.runCategories()` (`rule-runner.ts`) → each category's enabled rules
6. `buildAuditResult()` → weighted scoring

A crawl (`auditWithCrawl()`) scores in two parts. The crawler hands each 2xx
page over as soon as it has it, and `scoreDuringCrawl()` (`page-scorer.ts`) runs
the rules that read that page alone, one page at a time. When the crawl is over
and the site graph is built (`SiteCrawl.run()`, `site-crawl.ts`),
`PageScorer.finish()` runs the rest: the rules in `SITE_RULES`
(`src/audit/site-rules.ts`), and every rule on pages that were not a 2xx. **A new
rule that reads `context.site`, the sitemap or another page belongs in
`SITE_RULES`**; `site-rules.test.ts` fails when one is missing, and at run
time a rule caught reading site data early is run again at the end.

A rule whose answer is about the site and the same on every page (the sitemap,
robots.txt, the certificate) also belongs in `SITE_FINDINGS`
(`src/audit/site-findings.ts`): Compare lists it once and calls no page changed for
it. `site-findings.test.ts` fails when such a rule is not classified.

What belongs to one run (its URL service, page records, image checks, phase
times) is an `AuditRun` (`src/audit/audit-run.ts`), made new for each run. The
getters read the last one, so it must never hold a page's document.

Results are not kept as objects: `ResultLedger` keeps counts per rule and the
rows that did not pass, and an `AuditRecorder` (`src/audit/audit-recorder.ts`) gets
each page as it is scored. `src/storage/audit-writer.ts` is the one that
writes to `audits.db`.

**The numbers a rule measures are kept even when it passes.**
`src/pages/page-metrics.ts` names the fields of a result's `details` that are
measurements; add an entry there for a new rule that measures something.
Names are stored: never rename one. `page-metrics.test.ts` fails when a
field it names is no longer returned.

### Where to Look

| To change | Open |
|---|---|
| What one rule says | `src/rules/<category>/<rule-name>.ts`; its fix text in `src/reporters/fix-suggestions.ts`, and by kind of finding in `fix-kinds.ts`. A `recommendation` in the details goes before both, on every surface (`own-advice.ts`) |
| The order an audit runs in | `src/audit/auditor.ts`; its options in `auditor-options.ts` |
| How one page's rules are run, and which are on | `src/audit/rule-runner.ts`, `rule-selection.ts` |
| What is scored during a crawl and what after it | `src/audit/page-scorer.ts`; the checks asked first in `request-checks.ts`, `run-images.ts` |
| How a crawl reads robots.txt, sitemaps and hosts, and a page's fetch and render | `src/audit/site-crawl.ts`, `page-context.ts`, `page-render.ts` |
| A crawl's coverage and `extras` | `src/audit/crawl-result.ts`, `coverage-counts.ts` |
| How a score, a cap, a grade or a gate is worked out | `src/scoring/`: `scoring.ts`, `score-caps.ts`, `verdict.ts`, `gate.ts` |
| Which pages a crawl visits, and how fast | `src/crawler/crawler.ts` runs it; which page is next in `page-queue.ts`, what a page's links add in `link-discovery.ts`, delays and back-off in `host-pacing.ts`, its limits in `crawl-limits.ts`, robots.txt in `robots.ts` and `crawled-hosts.ts` |
| A shared type | `src/types/`, one file per subject; import it from `src/types.ts` |
| The HTML report | `src/reporters/html-reporter.ts` (the page) and `html-report/` (styles, script, findings, sections) |
| A CLI command or flag | `src/cli.ts` declares it, `src/commands/<command>.ts` runs it |
| What is stored | `src/storage/`; the tables in `docs/STORAGE-ARCHITECTURE.md` |
| What Compare calls a change | `src/storage/audits-db/crawl-diff*.ts` (pages), `src/diff/` (text and HTML) |
| A screen | `ui/pages/<Screen>.tsx`, its parts in `ui/components/` |

Only entry points and shared basics sit directly in `src/`: `cli.ts`, `index.ts`
(the library), `types.ts`, `version.ts`. Put a new file in the folder of its
subject. A test sits beside its file; one that covers a single behaviour is
named after it, `<file>.<behaviour>.test.ts`.

### Key Directories

- `src/audit/` - `Auditor`, which rules wait for the whole crawl, the result ledger and recorder, coverage counts
- `src/scoring/` - Scores, caps, verdicts, gates, and the counts per rule they read
- `src/pages/` - What is known about one page: its document, label, limits, metrics, indexability, error and redirect pages
- `src/shared/` - Small helpers used everywhere: errors, CSV, readable URLs
- `src/testing/` - Test helpers: `test-context.ts` (an `AuditContext` for a rule test), `test-results.ts`, `test-bundle.ts`
- `src/rules/` - 425 audit rules in 20 category subdirectories
- `src/categories/` - Category definitions with weights
- `src/commands/` - CLI command handlers (audit, crawl, init, config, db, etc.)
- `src/crawler/` - HTTP fetcher, queue-based crawler, URL normalization
- `src/reporters/` - Output formatters (console, json, html, markdown, llm)
- `src/types/` - The shared types by subject, exported together by `src/types.ts`
- `src/storage/` - SQLite persistence (project-db, audits-db, link-cache), `html-store.ts` (page HTML in `html.db`), `audit-writer.ts` (stores a crawl while it runs), `run-journal.ts` (the answers `--resume` goes on from). Tables: `docs/STORAGE-ARCHITECTURE.md`
- `src/config/` - TOML config loading, validation, presets
- `src/diff/` - What changed on a page between two audits: text and HTML diff, build noise filtered and counted
- `src/dashboard/` - `seomator serve`: HTTP server, routes, SSE, run session, read queries
- `src/design/` - `tokens.ts`, the single source for every colour on every surface
- `src/mcp/` - `seomator mcp`: the audit engine as MCP tools over stdio
- `src/net/` - `netFetch`, the one way the engine makes a request, and the private-address policy each run carries
- `src/render/` - Probes that run in the rendered page: axe-core, unused JS/CSS coverage, image sizing
- `src/site/` - Whole-crawl analysis: Link Score, near-duplicates, external link checks
- `src/custom/` - `[[custom.search]]` and `[[custom.extract]]` checks from `seomator.toml`
- `ui/` - **Top level, not under `electron/`.** The React app rendered by *both*
  the desktop app and the web dashboard: pages, components, hooks, stores.
  Anything changed here ships to both surfaces.
- `electron/` - Electron desktop app (does NOT modify `src/`)
  - `electron/main/` - Main process: BrowserWindow, IPC handlers, audit/db bridges
  - `electron/preload/` - contextBridge exposing typed `electronAPI`
  - `electron/shared/` - IPC type definitions shared between main and renderer

### Electron Desktop App Architecture

The desktop app wraps the existing audit engine without modifying `src/`:

- **IPC Bridge pattern**: `audit-bridge.ts` wraps `Auditor` callbacks → `webContents.send()` for streaming progress. `db-bridge.ts` wraps `AuditsDatabase` → `ipcMain.handle()` for queries.
- **Preload security**: `contextIsolation: true`, `nodeIntegration: false`. The preload script exposes a typed `ElectronAPI` via `contextBridge.exposeInMainWorld()`.
- **State management**: Zustand store (`audit-store.ts`) with state machine: `idle → running → complete | error`. IPC events drive state transitions.
- **Rule metadata**: The rule registry only exists in the main process. After an audit completes, `audit-bridge.ts` builds a `ruleId → { name, description }` map via `getRuleById()` and sends it alongside the `AuditResult` so the renderer can display rule names and descriptions.
- **Design tokens**: `src/design/tokens.ts` is the single source. `ui/styles/tokens.css` is generated from it at Vite `buildStart` (`scripts/vite-plugin-tokens.mjs`) and must not be edited; the HTML report reads the same module. Light/dark theme support via `[data-theme="dark"]`.
- **Build**: electron-vite handles the triple build (main and preload → ESM, renderer → Vite/React). Config: `electron/electron-vite.config.ts`.
- **Path aliases**: `@core` → `../src` (access CLI engine from Electron main), `@renderer` → `../ui`.
- **CSS**: Tailwind v4 uses `@theme {}` block for custom properties. `@layer base` is critical — unlayered CSS overrides Tailwind v4 utilities.
- **`getAPI()`** returns `null` outside Electron — all renderer hooks must null-guard.

## Testing Conventions

- Test files: `src/rules/<category>/<category>.test.ts`
- Tests create a minimal `AuditContext` using `cheerio.load(html)` for `$`, with stub values for other fields
- Use `null as any` for context fields not relevant to the rule under test
- Import rules directly from their individual files, not via the category index
- Run `npm run rebuild:cli` before running CLI tests if you were previously running Electron

## Tech Stack

### CLI (`src/`)
- **TypeScript** (ES2022 target, ESM modules, bundler resolution)
- **tsup** for building (two ESM entries: `src/cli.ts` with the `#!/usr/bin/env node` banner, and `src/index.ts`, the library, with type declarations)
- **vitest** for testing
- **Cheerio** for HTML parsing
- **Playwright** for CWV measurement and rendered DOM capture
- **better-sqlite3** for storage
- **Commander** for CLI parsing
- **chalk/ora/cli-table3/log-update** for terminal UI

### Desktop App (`electron/`)
- **Electron** + **electron-vite** (triple build: main/preload/renderer)
- **React** with **Tailwind CSS v4** (uses `@theme {}` block for custom properties)
- **Zustand** for state management
- Charts of our own in SVG and CSS (`ui/components/charts/`, imported from its `index.ts`), with no chart library. No ring, pie, gauge or donut: DESIGN.md, Components
- **electron-builder** for packaging

## Design System
Read DESIGN.md before visual or UI work: it defines the fonts, colors, spacing, and
aesthetic direction. Ask the user before departing from it. When reviewing or QA-ing
UI, flag code that doesn't match DESIGN.md. Colour values in code still come only
from `src/design/tokens.ts`; DESIGN.md is the intent that module implements.
