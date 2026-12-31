# Quickstart: your first SEO audit

> **Type:** Tutorial

In this tutorial you install SEOmator, audit one web page, read the report, and
then compare two audits of the same site. SEOmator checks a page against
**425 rules** across **20 categories** and gives it a score out of 100.

You will audit https://example.com, a public page reserved for documentation
examples. When you are done, swap in the URL of your own site.

It takes about five minutes.

## What you'll need

- Node.js 20.18.1 or later. Check with `node --version`. On Node.js 20 npm
  compiles the SQLite module, which needs Python and a C++ compiler; from
  Node.js 22 it downloads a ready-made build. Without the module audits run and
  print their report, and are not stored.
- npm, which comes with Node.js.
- An internet connection.
- Google Chrome, Chromium or Microsoft Edge, if you want Core Web Vitals
  (`--cwv`). SEOmator uses the browser to load the page the way a visitor
  would. Without one, the audit still runs and reports Core Web Vitals and the
  other checks that need a browser as "not measured".

## 1. Install SEOmator

Install the package globally. It adds the `seomator` command:

```bash
npm install -g @seomator/seo-audit
```

On npm 11 you may see an `install-scripts` warning about `better-sqlite3`. The
install still completes.

Check the version:

```bash
seomator --version
```

```
9.1.0
```

Then check your setup:

```bash
seomator self doctor
```

```
SEOmator Doctor
Checking system setup...

  ✓ Node.js: Node.js v24.21.0 installed
  ✓ npm: npm v11.19.0 installed
  ✓ Chrome/Chromium: Browser found (Google Chrome 158.0.8127.36)
  ...

All 10 checks passed. Ready to audit!
```

Your versions will differ. If the `Chrome/Chromium` line is a warning, carry
on: only the browser checks are affected.

## 2. Audit a page

Run an audit of example.com:

```bash
seomator audit https://example.com --cwv
```

`--cwv` (the same flag as `--render`) also loads the page in a browser. The
render measures Core Web Vitals and runs the other checks that need the
rendered page, such as accessibility with axe-core. Leave it out for a faster
audit: those checks are then reported as not measured, and the report says
how many of them a render would add.

SEOmator prints a banner, then one line per category as each finishes. The
audit takes about five to ten seconds. You will see output like this (trimmed):

```
 ███████╗███████╗ ██████╗ ███╗   ███╗ █████╗ ████████╗ ██████╗ ██████╗
 ██╔════╝██╔════╝██╔═══██╗████╗ ████║██╔══██╗╚══██╔══╝██╔═══██╗██╔══██╗
 ███████╗█████╗  ██║   ██║██╔████╔██║███████║   ██║   ██║   ██║██████╔╝
 ╚════██║██╔══╝  ██║   ██║██║╚██╔╝██║██╔══██║   ██║   ██║   ██║██╔══██╗
 ███████║███████╗╚██████╔╝██║ ╚═╝ ██║██║  ██║   ██║   ╚██████╔╝██║  ██║
 ╚══════╝╚══════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝  ╚═╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝

  v9.1.0  •  https://seomator.com
──────────────────────────────────────────────────
Config: (none, using defaults)
Auditing: example.com


  ✗ Core                  74 13 passed, 3 failed, 9 not measured
  ✗ Technical SEO         94 12 passed, 1 warnings, 4 failed, 2 not measured
  ⚠ Performance           99 24 passed, 1 warnings, 3 not measured
  ⚠ Links                 98 17 passed, 2 warnings, 11 not measured
  ...
  ✗ AI/GEO Readiness      45 4 passed, 4 warnings, 2 failed, 2 not measured

✓ Audited 1 page in 3.9s
  Saved as 2026-12-25-05a700 — compare with: seomator compare --from 2026-12-24-91c3e2 --to 2026-12-25-05a700

──────────────────────────────────────────────────
SEOMATOR REPORT
example.com • 1 page • 88/100 (B)
──────────────────────────────────────────────────

Health Score: 88/100 (B)
```

That is your first result: example.com scores 88 out of 100, a B. Your numbers
may differ, because some checks time the page on every run and the page itself
can change.

The `Saved as` line tells you the audit was stored on your machine. You will use
that in step 4.

## 3. Read the report

The report continues below the score. Read it from the top.

**The score and grade.** The grade comes from the score: A is 90 or more, B is
80 or more, C is 70 or more, D is 50 or more, and F is below 50. A score of 70
or more also passes in scripts. Check the exit status of the audit you just ran:

```bash
echo $?
```

```
0
```

An audit that scores below 70 exits with `1`, and one that could not run at all
exits with `2`.

**The category breakdown.** Each category gets its own score, worst first
(trimmed):

```
Category Breakdown:
--------------------------------------------------
Social               ██░░░░░░░░ 17%
  Passed: 0 | Warnings: 1 | Failed: 2 | Not measured: 11
AI/GEO Readiness     █████░░░░░ 45%
  Passed: 4 | Warnings: 4 | Failed: 2 | Not measured: 2
Core                 ███████░░░ 74%
  Passed: 13 | Failed: 3 | Not measured: 9
...
HTML Validation      ██████████ 100%
  Passed: 11

Total: 249 passed, 20 warnings, 19 errors, 92 not measured
```

Social scores lowest because example.com has no Open Graph or Twitter Card
tags.

**The issues.** Below the breakdown, every check that did not pass is listed,
grouped by category. The categories with the most failures come first
(trimmed):

```
ISSUES

Core (3 errors, 1 advisory, 9 not measured)
  core-description-present Meta Description Present (error)
    ✗ core-description-present: No <meta name="description"> tag found in the document
      → /
...
  core-title-length Title Tag Length (warning) [advisory: not scored]
    ⚠ core-title-length: Title has 2 words ("Example Domain"): a one- or two-word title rarely says what this page is about
      → /
...
  core-title-unique Title Uniqueness (not measured)
    – core-title-unique: Title uniqueness needs other pages to compare against - run with --crawl
      → /
...
Security (2 errors, 4 warnings, 2 advisory, 3 not measured)
  security-https-redirect HTTP to HTTPS Redirect (error)
    ✗ security-https-redirect: HTTP version is accessible without redirecting to HTTPS
      → /
...
```

Each issue shows the rule ID (`security-https-redirect`), the rule name, and
its result: `error` for a failed check, `warning` for one that needs attention,
or `not measured`. The next line says what was found, and the `→` line names
the page.

Some issues come from advisory rules, marked `[advisory: not scored]`: new
checks that are reported but not counted in the score yet, and a few notes that
are never counted.
`seomator explain <rule-id>` says whether a rule is one, and which kind.

**Checks marked "not measured".** Lines that start with `–` are checks that
took no reading on this run. They do not count toward the score. The message
says why: either the check needs more than this run collected, or the page had
nothing for it to check. `core-title-unique` compares titles across pages, so
it needs a multi-page audit (`--crawl`).

## 4. Audit again and compare

Every audit is stored unless you pass `--no-save`, so SEOmator can tell you what
changed between two runs. Run the same audit again, with the same flags, then
compare:

```bash
seomator audit https://example.com --cwv
seomator compare example.com
```

`compare` matches the newest audit of example.com against the one of the same kind before it,
a crawl against a crawl and one page against one page:

```
Comparing example.com
  previous  2026-12-25-05a700  2026-12-25 10:26  score 88
  current   2026-12-25-5fd169  2026-12-25 10:28  score 88

  Overall  88 → 88  = 0

  No category scores changed.

  No rules changed status.
```

Nothing changed between these two runs. Yours may show a small change even
though the page is the same, because some checks time the page on every run.
`cwv-ttfb` times the server's first response: if it was 800 ms or less on the
first run and between 800 and 1800 ms on the second, the rule is listed under
`Regressed` as `pass → warn`.

If `compare` says there is only one stored audit, run the audit command again.
Audits are stored by default, so no extra flag is needed.

On your own site, fix one issue from step 3, audit again, and compare. The rule
you fixed appears under `Improved`.

## What you built

You installed SEOmator, audited a page, read its score, categories and issues,
and compared two stored audits. From here:

- Learn why the score works the way it does, including caps and "not measured"
  checks: [Introduction](./introduction.md).
- Audit a whole site instead of one page with `--crawl`. Run
  `seomator audit --help` for every option.
- Add `--render` (the same as `--cwv`) when you want Core Web Vitals and the
  other checks that need a browser. Without it the report says how many checks
  a render would add.
- Ask what any rule checks and how to fix it with `seomator explain <rule-id>`,
  for example `seomator explain security-https-redirect`.
- Give the report to an AI assistant with `--format llm`:
  [AI Agent Integration](./ai-agent-integration.md).
- Keep project settings in a `seomator.toml` file:
  [Configuration](./configuration.md).
- Browse your stored audits in a browser with `seomator serve`:
  [Web dashboard](./WEB-DASHBOARD.md).
- Look up any rule ID from the report: [SEO Audit Rules](./SEO-AUDIT-RULES.md).

## Related

- [Introduction](./introduction.md)
- [Configuration](./configuration.md)
- [SEO Audit Rules](./SEO-AUDIT-RULES.md)
- [AI Agent Integration](./ai-agent-integration.md)
- [Web dashboard](./WEB-DASHBOARD.md)
- [Documentation index](./README.md)
