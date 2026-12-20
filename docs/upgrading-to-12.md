# Upgrading to 12.0

12.0 reads what a render downloaded. With `--render`, the browser now reports
each request's transfer size, decoded size and protocol, and the stylesheets
and scripts are judged from their own text while the page is in memory.
`perf-http2`, the minify rules, `perf-asset-compression` and
`perf-asset-cache-policy` read those facts instead of guessing from headers
and file names. A run without a render is scored exactly as in 11.0.
This page says which gates can change, why render-run scores move, and how
to move a pipeline across without a false alarm.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@12.0.0`
   (or `"@seomator/seo-audit": "12.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline if you gate on render runs.** Run the audit you gate
   on once with 12.0 and store it (the default; `--no-save` skips it), and
   compare later runs against that audit, not against one from 11.x. A
   pipeline that never passes `--render` can keep its 11.x baseline: its
   verdicts do not change.
3. **Expect one quiet comparison.** Scores from 12.0 use scoring model 9.
   `compare` reads an 11.x audit (model 8) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 12.0 against
   12.0, gates normally.

## What can change a CI gate

`fail_ci` trips only on a `fail`, or on a gated rule that could not take a
reading. Only render runs can change, and the rules below warn at most, so a
`fail_ci` gate on one of them does not trip on its verdict:

| Rule | 11.x, with `--render` | 12.0, with `--render` | Gate effect |
|---|---|---|---|
| `perf-http2` | Warned when the page had no `alt-svc` header | Warns only when one origin serves 6 or more of the site's own static files over HTTP/1.1 | Most render runs pass it where they used to warn. Without a render it is still not measured and listed in `gate.skipped` |
| `perf-minify-css`, `perf-minify-js` | Flagged external files over 2 KB without `.min.` in the URL | Judge external files from their own text: removable comments and whitespace over 10% (scripts) or 5% (stylesheets) of the file, and over 2 KiB of the bytes it took to download | The warning moves to the files that are really unminified |
| `perf-asset-compression` | Not measured for files sent without `content-length` (most files over HTTP/2) | Sizes files by what the browser decoded | Files that were left unjudged are judged |
| `perf-asset-cache-policy` | Read `max-age` only, also beside `no-cache` or `no-store` | Also reads `Expires` (minus `Date`) when there is no `max-age`; `no-cache` or `no-store` count as no lifetime even beside a `max-age`, and an `Expires` that is not an HTTP-date as already expired | A file with a far-future `Expires` passes; a file sent `no-cache, max-age=86400` now warns |

`js-failed-requests` and the three `redirect-resource-*` rules keep their
verdicts. Their details now give the render's full count of failed
requests, and a pass says when resources past the 500-row cap were not
inspected.

## Why scores move

Only render runs move. The rules above judged a header or a file name
before; they now judge what the browser received. A site whose files were
minified, compressed or served over HTTP/2 but did not say so in the way the
old checks looked for can gain a few points with no change to the site, and
a site whose large file names looked minified but were not can lose a few.

## Behaviour that changed without breaking anything

- **New advisory rules from what a render downloaded:**
  `perf-download-weight` warns when a page downloads over 4,000 KiB, or when
  the page, a script or a stylesheet is over 2 MB decoded (Googlebot reads
  the first 2 MB of a file); `perf-private-static-cache` warns on the site's own
  static files sent with `Cache-Control: private`, which shared caches may
  not keep; `perf-preconnect-unused` warns on a preconnect hint to an origin the
  page never requests. They warn at most and never move the score. Without
  a render they are not measured, reason `needs-render`. The rule count is
  three higher.
- **`extras.resources`** in the JSON and the stored audit: what render runs
  downloaded, by resource type and by page, with the files a resource rule
  would report, kept under 900 KB. When it would be larger, it keeps the
  totals and says how many rows it left out.
- **The JSON schema version is 8.** New: `transferBytes`, `decodedBytes` and
  `protocol` on each asset row, and `extras.resources`.
- **Bodies are not kept.** Sizes are counted as the bytes stream in, and
  minification is judged from each file's text while the page is in memory;
  only the result is kept.
- **The desktop app** does not report these network facts yet. Its
  `perf-http2` keeps reading the `alt-svc` header, its minify rules judge
  inline code only, as before (it has never reported the files a page
  loaded), and the three new rules show as not measured, reason
  `unsupported`.

## Rolling back

Pin `@seomator/seo-audit@11.0.0` again and compare against the 11.x baseline
you kept. Audits stored by 12.0 stay in the database; 11.0 reads them without
`extras.resources` and the new asset fields.
