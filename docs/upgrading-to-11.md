# Upgrading to 11.0

11.0 changes what a render measures. With `--render`, the browser now says
which element was the largest contentful paint, how long each part of it
took, and what the largest layout shift moved; with `--render --mobile` on a
single page, the phone checks measure the page as a phone shows it. A run
without a render is scored exactly as in 10.0.
This page says which gates can change, why render-run scores move, and how
to move a pipeline across without a false alarm.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@11.0.0`
   (or `"@seomator/seo-audit": "11.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline if you gate on render runs.** Run the audit you gate
   on once with 11.0 and store it (the default; `--no-save` skips it), and
   compare later runs against that audit, not against one from 10.x. A
   pipeline that never passes `--render` can keep its 10.x baseline: its
   verdicts do not change.
3. **Expect one quiet comparison.** Scores from 11.0 use scoring model 8.
   `compare` reads a 10.x audit (model 7) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 11.0 against
   11.0, gates normally.

## What can change a CI gate

`fail_ci` trips only on a `fail`, or on a gated rule that could not take a
reading. Only render runs can change, and only these rules:

| Rule or case | 10.x | 11.0 | Gate effect |
|---|---|---|---|
| `perf-lcp-hints`, with `--render` | Guessed the LCP image from hero markup or the first image | Judges the LCP element the browser reported; the HTML only answers whether its resource is in the markup or preloaded | **Can start failing** on a lazy LCP image a script inserted or the guess missed; stops failing where the guessed image was not the LCP |
| `perf-lazy-above-fold`, with `--render` | Failed a lazy first image | Fails a lazy LCP element wherever it sits; a lazy first image that is not the LCP warns | Either way |
| `mobile-font-size`, `mobile-horizontal-scroll`, `a11y-touch-targets`, with `--render --mobile` on one page | Read the source (touch targets: axe's `target-size`) | Measure the page as a phone displays it | Either way; a page the phone shows zoomed out **can start failing** font size and touch targets: one without a device-width viewport, or one whose content is wider than the screen and whose viewport has no `initial-scale=1`, which the phone shrinks to fit |

A crawl renders each page once, at the desktop width, so the three phone
checks keep reading the source in a crawl.

## Why scores move

Only render runs move. When the browser reports the LCP element, the two LCP
rules judge that element instead of a guess, so a site whose guessed hero
image was not its LCP can gain or lose a few points with no change to the
site. A single-page `--render --mobile` run measures font size, page width
and tap targets at a phone's width, which is the reading these rules were
always meant to take.

`cwv-lcp` and `cwv-cls` keep their verdicts. Their messages now name the
element, and their details carry the LCP sub-parts and the largest shift.

## Behaviour that changed without breaking anything

- **New advisory rules for render runs:** `perf-lcp-subparts` names the
  slowest of LCP's four sub-parts when LCP is 2.5 s or more and one part is
  over 500 ms, and `perf-cls-unsized-image` says when an image without
  dimensions caused the largest layout shift. Both warn at most and never
  move the score. Without a render they are not measured, reason `needs-render`. The
  rule count is two higher.
- **The grouped axe rules** (`a11y-axe-*`, advisory) also show rendered
  violations of axe rules an HTML check covers, with the elements and the
  HTML check's id, as a warning at most. No group fails where it did not
  before, and the HTML checks keep their own verdicts.
- **The JSON schema version is 7.** The JSON has no new top-level field:
  what a render measured inside the page reaches it through rule details,
  present only after a render. `cwv-lcp` details carry `element`,
  `resourceUrl` and `parts` (time to first byte, load delay, load time and
  render delay); `cwv-cls` details carry `largestShift` (the element, the
  shift's score and time, and what it moved); `perf-lcp-hints` and
  `perf-lazy-above-fold` details carry the measured LCP element with
  `measured: true`; the three phone checks carry their readings with
  `measured: "phone-width render"`; the `a11y-axe-*` groups carry
  `staticRuleViolations`; and the two new rules carry theirs. Code
  that reads the audit context gets the same readings on `context.cwv`: the
  exported `CoreWebVitals` type adds `lcpParts`, `lcpResourceUrl`, `lcpNode`
  and `clsShift`.
- **The desktop app** installs the same in-page collector (see
  [How to run and package the desktop app](./ELECTRON-APP.md)). The desktop
  app has no phone render, so its phone checks keep reading the source.

## Rolling back

Pin `@seomator/seo-audit@10.0.0` again and compare against the 10.x baseline
you kept. Audits stored by 11.0 stay in the database, and 10.0 reads them;
the new readings are rule details, kept as stored.
