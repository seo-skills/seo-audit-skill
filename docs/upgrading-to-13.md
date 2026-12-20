# Upgrading to 13.0

13.0 checks thresholds and severities against public sources: Google Search
Central, web.dev, Chrome's and Lighthouse's documentation, MDN, WHATWG HTML,
WCAG and The Open Graph protocol. The rules listed below lost the numbers no
public source supports, or became advisory; others still use such numbers,
among them `perf-css-file-size`'s stylesheet count (more than 3 warns, more
than 6 fails). Findings several rules charged are charged by fewer of them,
and the meta refresh severities were turned the right way round. Unlike 11.0
and 12.0, most of these changes apply to every run, with or without a render.
This page says which gates can change, why scores move, and how to move a
pipeline across without a false alarm.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@13.0.0`
   (or `"@seomator/seo-audit": "13.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline.** Run the audit you gate on once with 13.0 and store
   it (the default; `--no-save` skips it), and compare later runs against that
   audit, not against one from 12.x. Scores move with or without `--render`.
3. **Expect one quiet comparison.** Scores from 13.0 use scoring model 10.
   `compare` reads a 12.x audit (model 9) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 13.0 against
   13.0, gates normally.

## What can change a CI gate

`fail_ci` trips only on a `fail`, or on a gated rule that could not take a
reading. An advisory rule still trips a `fail_ci` gate when it fails, though
it moves no score. A rule that is not measured because there is nothing to
judge (`not-applicable`) satisfies the gate.

| Rule | 12.x | 13.0 | Gate effect |
|---|---|---|---|
| `core-title-length` | Failed a missing or empty title; warned outside 30-60 characters | Advisory. Warns on a title of two words or fewer; not measured when the title is missing | A gate no longer trips on a missing title: gate `core-title-present`, which fails it |
| `core-description-length` | Warned outside 120-160 characters and on a missing description | Advisory. Warns over 160 characters, or under a `min_length` you set; not measured when missing | None: it warns at most |
| `content-duplicate-description` | With `--crawl`, also warned on a unique description under 50 characters | Judges uniqueness only; a missing description still fails | None: it no longer warns on a short unique description |
| `perf-response-time` | Warned over 500 ms, failed over 1000 ms | Warns over 800 ms, fails over 1800 ms (web.dev). Not measured on a render run that measured TTFB | Trips only past 1800 ms. On render runs it passes; gate `cwv-ttfb` there |
| `cwv-ttfb` | Warned at exactly 800 ms; weight 15 | 800 ms passes; weight 7 | None at the gate; render-run scores move |
| `perf-css-file-size` | Failed on more than 6 stylesheets or over 100 KB of inline CSS | Counts external stylesheets only; named "External Stylesheet Count" | Inline CSS no longer trips it. The new advisory `perf-inline-css-size` fails over 100 KB, and a gate on it trips there |
| `perf-js-file-size` | Scored; failed over 150 KB of inline JavaScript | Advisory, same bands | A gate still trips over 150 KB |
| `security-hsts` | Warned on a page served over HTTP | Not measured there (`not-applicable`); HTTPS pages as before | None |
| `security-x-content-type-options` | Scored; failed without `nosniff` | Advisory, same verdict | None: a gate still trips without `nosniff` |
| `security-x-frame-options` | Scored; passed any CSP that mentioned `frame-ancestors` | Advisory; `frame-ancestors *`, a wildcard host such as `https://*`, or a bare scheme fails, even next to `X-Frame-Options`; a restrictive `frame-ancestors` passes whatever `X-Frame-Options` says | A gate can newly trip on a page that allows any site to frame it |
| `links-onclick` | Failed an `<a>` whose onclick navigates, whatever its href | An `<a>` with an href a crawler can follow passes | Trips on fewer pages |
| `security-external-links` | Scored warning | Advisory warning | None |
| `redirect-meta-refresh` | Failed an instant redirect (delay 0); warned on a delayed one | Warns on an instant redirect; fails a delayed redirect or a reload, up to 20 hours (72,000 s); matches `http-equiv` in any case | Stops tripping on instant redirects; newly trips on delayed redirects, reloading refreshes, and `Refresh` written with a capital |
| `redirect-http-refresh` | Failed every `Refresh` header | Judged as `redirect-meta-refresh` is: warns on an instant redirect; fails a delayed redirect or a reload, up to 20 hours | Stops tripping on instant redirects and on refreshes due after more than 20 hours |
| `social-og-title` | Failed when `og:title` was missing | Same; on a page with no Open Graph tags it says so | None |
| `social-og-description` | Failed when missing | Warns when missing on a page with Open Graph tags; not measured on a page without | Stops tripping on a missing description |
| `social-og-image`, `social-og-url` | Failed when missing | Not measured on a page with no Open Graph tags; fail as before on a page with some | Stop tripping on pages with no Open Graph tags |
| `social-og-url-canonical` | Failed a canonical with no `og:url`; warned on `og:url` alone or neither | Not measured unless both are present; a mismatch fails | Stops tripping on a page without `og:url` |

**Render runs** (`--render`) change in two more places:

| Rule | 12.x, with `--render` | 13.0, with `--render` | Gate effect |
|---|---|---|---|
| `perf-asset-cache-policy` | Passed files cacheable for an hour; flagged `no-cache` and `no-store` files | Asks for 30 days; files sent with `no-cache`, `no-store`, `must-revalidate` or `private` are not judged; audio and video files are | None: it warns at most |
| 16 accessibility rules (`a11y-heading-order`, `a11y-iframe-title`, `a11y-aria-valid` and others; see [the rules page](./SEO-AUDIT-RULES.md#accessibility-rules-that-take-axes-verdict)) | Judged the HTML source | Score axe-core's verdict when it ran in the render: a serious or critical violation fails, any other warns | A gate can trip where axe found a serious problem the HTML check missed, and stop where only the HTML check flagged one |

A known exception set on a group for one of these axe rules, such as
`[rule_options."a11y-axe-other"] disable_axe_rules = ["heading-order"]`, no
longer applies: the group no longer shows that axe rule. Set it on the rule
that now scores it, `[rule_options."a11y-heading-order"] disable_axe_rules =
["heading-order"]`. With every axe rule it owns left out, the rule answers
from its HTML check, as in 12.x.

## Why scores move

- **Up, on most sites.** Seven rules no longer move the score (title and
  description length, inline JavaScript and CSS size, `X-Content-Type-Options`,
  `X-Frame-Options`, `target="_blank"` links), and four findings are charged
  by fewer rules (up to about one point): an HTTP page without HSTS and a
  page without Open Graph tags once, and a missing title or description no
  longer by its length rule, though its `-present` rule and its uniqueness
  rule (`core-title-unique`, `content-duplicate-description`) still fail it.
  Servers between 500 and 800 ms stop warning on time to first byte.
- **Down, on some pages.** A delayed meta refresh now fails a weight-15 rule,
  `frame-ancestors *` fails, and with a render static files cached for under
  30 days warn and axe-core's serious findings fail rules that passed the
  HTML check.
- **Render runs** also stop counting a slow server twice: `perf-response-time`
  leaves it to `cwv-ttfb`, whose weight is now 7.

## Behaviour that changed without breaking anything

- **A new advisory rule, `perf-inline-css-size`.** The inline half of
  `perf-css-file-size`, counted in bytes rather than characters. It warns over
  50 KB and fails over 100 KB, and moves no score. The rule count is 414.
- **`seomator init --preset blog`** no longer writes `min_length = 120` and
  `max_length = 160` for `core-description-length`. A `seomator.toml` that
  sets them keeps them, and they still decide the rule's verdict.
- **New detail fields:** `details.staticCheck` and `details.staticAgrees` on
  the accessibility rules that took axe-core's verdict, and
  `details.optedOutCount` on `perf-asset-cache-policy`.
- **The JSON schema version stays 8.** No field was added or changed; the new
  results use the existing `advisory` flag and the `not-applicable` reason.
- **The desktop app** runs the same rules. Its renderer reports a shorter
  time to first byte (server time only), which `cwv-ttfb` scores on its runs.

## Rolling back

Pin `@seomator/seo-audit@12.0.0` again and compare against the 12.x baseline
you kept. Audits stored by 13.0 stay in the database and open in 12.0; their
scores used model 10, so `compare` reads them against a 12.x audit as
measured differently.
