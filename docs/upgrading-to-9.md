# Upgrading to 9.0

9.0 fixes rules that flagged correct pages, stops charging one problem to two
rules, and reads `<head>` the way a browser builds it. Scores move on sites
that did not change, and a few CI gates change their verdict. This page says
which, why, and how to move a pipeline across without a false alarm.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@9.0.0`
   (or `"@seomator/seo-audit": "9.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline.** Run the audit you gate on once with 9.0 and store
   it (the default; `--no-save` skips it). Compare later runs against that
   audit, not against one from 8.x.
3. **Expect one quiet comparison.** Scores from 9.0 use scoring model 6.
   `compare` reads an 8.x audit (model 5) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 9.0 against
   9.0, gates normally.

## What can change a CI gate

`fail_ci` trips only on a `fail`, so a rule that only ever warns cannot change
a gate. These can:

| Rule | 8.x | 9.0 | Gate effect |
|---|---|---|---|
| `redirect-broken` | Failed every 404 or 5xx page, redirected or not | Fails only a chain with at least one redirect that ends in 4xx or 5xx | A gate on it stops failing on error pages reached directly |
| `links-local-file` | Failed any `href` or `src` starting with `/home/` or `/Users/` | Fails `file:` URLs, Windows drive paths and Windows network paths only | Stops failing sites with such routes |
| `links-localhost` | Failed "localhost" or "127.0.0.1" anywhere in a URL | Matches the host and port only | Stops failing on words in a path |
| `a11y-aria-valid` | Failed every `doc-*` and `graphics-*` role | Accepts the DPUB-ARIA and Graphics ARIA roles; `doc-biblioentry` and `doc-endnote` still fail as deprecated | Stops failing publishing markup and SVG icons |
| `crawl-canonical-redirect` | Failed a canonical on a server that refuses HEAD; warned on a page with no canonical | Asks again with GET; a page with no canonical is not measured (not applicable) | Stops failing HEAD-refusing servers |
| `social-og-url-canonical` | Failed a relative canonical; read `og:url` anywhere in the document | Resolves the canonical against the page first; counts `og:url` only where `social-og-url` does | Stops failing relative canonicals. **Can start failing**: an `og:url` written in `<body>` is now missing |
| `core-canonical-conflicting` | Failed a relative HTML canonical against an absolute Link header for the same URL | Resolves both against the page first | Stops failing that pair |
| `core-canonical-outside-head` | Failed a canonical written in `<head>` after an element that closes it | Fails only a canonical written in `<body>`; the other is `htmlval-invalid-head`'s | Stops failing for a head break alone |
| `content-meta-in-body` | Failed tags moved by a head break, a canonical in `<body>`, and `og:*`/`twitter:*` tags in `<body>` | Fails `<meta>`, `<title>` and icon links written in `<body>`, other than share tags | Stops failing for those three; a description or robots meta in `<body>` still fails |
| `social-og-title`, `social-og-description`, `social-og-image`, `social-og-url`, `social-twitter-card` | A tag anywhere in the document counted | Only a tag written in `<head>`, or between `</head>` and `<body>`, counts. One written after something closed the head early still counts, with a note | **Can start failing**: a tag written in `<body>` is now missing |
| `htmlval-invalid-head` | Warned on a short list of body elements | Allows only the eight head elements; fails when a canonical or hreflang tag comes after the break (a robots meta tag there only warns: Google reads robots meta tags in `<body>` too) | **Can start failing** |
| `perf-http2` | Read the `alt-svc` header on every run: passed with it, warned without it | Not measured without `--render`, reason `not-requested`; with `--render` it reads `alt-svc` as before | Still exits 0, and now lists the rule in `gate.skipped` and on stderr: `fail_ci rule perf-http2 not evaluated: this run did not render; add --render`. With `--render`, unchanged. A render that was asked for and failed exits 1 |

Three rows can start failing. The share-tag rules and
`social-og-url-canonical` fail when a tag is written in `<body>`: move it into
`<head>`. `social-tags-in-body` names each one and its line.

`htmlval-invalid-head` fails when something in `<head>` that only belongs in
`<body>` (an `<img>`, an `<iframe>`, a `<div>`, stray text) closes the head
early before a canonical or hreflang tag. Every tag after it is read as body,
by browsers and by search engines. Move it below `</head>`, or move the tags
above it. `htmlval-invalid-head` names the element and its line.

## Why scores move

Most moves are up, because rules stop flagging correct pages:

- **`security-sri`** asks for an integrity hash only on files a public CDN
  serves at an exact version. Tag managers, analytics and other files that
  change by design are no longer flagged.
- **`core-canonical-loop`** is an advisory note, "page is canonicalized to
  another URL", and never moves the score. The id is unchanged, so config
  that names it still applies. Real loops are `crawl-canonical-loop`.
- **`core-nosnippet`** passes `max-snippet:-1`, which means no limit.
- **`links-nofollow-appropriate`** accepts `rel="sponsored"` and
  `rel="ugc"` as well as `nofollow`.
- **`links-anchor-text`** reads an image link's alt text as its text.
- **`a11y-button-name`** names a submit, button or reset input by its
  `value`, and accepts a submit or reset input without one, which the
  browser labels itself.
- **One problem, one score.** A canonical header that disagrees with the
  HTML canonical is scored by `core-canonical-conflicting` only;
  `core-canonical-header` became an advisory note. A page linked from a
  single page is warned by `links-weak-inbound` only, which now counts
  distinct linking pages; `links-orphan-pages` fails at zero and passes at
  one. An `http://` resource on an `https://` page is scored by
  `security-mixed-content`; `redirect-resource` lists it and passes.
- **`perf-http2`** takes no reading without a render, so a static run no
  longer carries its warning. With a render it warns only on an origin
  serving many of the site's files over HTTP/1.1, so most render runs pass
  it where they used to warn on a missing `alt-svc` header.
- **On render runs**, `perf-asset-compression` sizes files by what the
  browser decoded, so files sent without `content-length` are judged instead
  of leaving it not measured, and `perf-asset-cache-policy` accepts a
  far-future `Expires`.

Some move down: share tags written in `<body>` no longer count, and
`htmlval-invalid-head` catches every element that does not belong in the
head, not only a few.

A category score can also fall by a point or two with no verdict getting
worse. A category score is the weighted average of the rules that count in it.
`core-canonical-header` and `core-canonical-loop` passed on most pages and are
now notes, so they leave the `core` average; where the other core rules
average below 100, `core` drops a little. `perf` drops the same way on a run
without `--render`, where `perf-http2` used to pass and is now not measured.
The overall score is not hurt by this on its own: on a test set of 27 sites
it rose by 1 on 5 and stayed the same on 22.

## Behaviour that changed without breaking anything

- **New advisory rule `social-tags-in-body`** names `og:*` and `twitter:*`
  tags written in `<body>`. It is reported and never moves the score.
- **The rule count is one higher.** `seomator explain --list` and every
  report include `social-tags-in-body`.
- **The JSON schema version is 5.** New: `gate.skipped` (always present,
  usually empty) and the not-measured reason `not-requested`. A script that
  lists every reason should treat `not-requested` like `not-applicable`:
  there was nothing to find in this run.
- **MCP `get_findings`** adds `advisory` to every finding, and a `hint` to a
  finding that needs a render, saying how to get one from that server.
- **The minify rules** keep their inline verdict without a render and say in
  `details.externalNotMeasured` that external files were not measured.

## Rolling back

Pin `@seomator/seo-audit@8.1.1` again and compare against the 8.x baseline you
kept. Audits stored by 9.0 stay in the database, and the 8.1.1 CLI reads them.

The audit page in 8.1.1's dashboard (`seomator serve`) and desktop app looks up
each not-measured reason in a fixed list and stops with an error on one it does
not know. A 9.0 audit run without `--render` records `not-requested` for
`perf-http2`, so 8.1.1 cannot open that audit's page. Open those audits with 9.0,
or run the audit again after rolling back. From 9.0 on, the dashboard and
desktop app show a reason they do not know with a generic label, so a later
release's new reason does not stop them.
