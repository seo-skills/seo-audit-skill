# SEOmator Commands Reference

What `SKILL.md` leaves out: every `audit` flag, how to narrow the reads of a
stored audit, CI, and the MCP tools. `seomator <command> --help` has the rest.

## `audit` flags

| Flag | Short | What it does | Default |
|--------|-------|-------------|---------|
| `--format <fmt>` | `-f` | Output format: console, json, html, markdown, llm, ndjson | console |
| `--max-pages <n>` | `-m` | Maximum pages to crawl | 10 |
| `--crawl` | | Enable multi-page crawl | false |
| `--categories <list>` | `-c` | Comma-separated categories to audit | All |
| `--render` | | Render in a browser: Core Web Vitals, JS rendering, axe-core accessibility, unused JS/CSS and image sizing. `--cwv` is another name for it | false |
| `--mobile` | | Render mobile viewport + mobile-first parity (single-page); implies `--render` | false |
| `--verbose` | `-v` | Show progress | false |
| `--output <path>` | `-o` | Output file path | |
| `--config <path>` | | Config file path | |
| `--no-save` | | Do not store this audit in ~/.seomator | |
| `--staging` | | Audit a staging site: waive the noindex and robots.txt caps and crawl past robots.txt; the waived caps are listed | false |
| `--fail-under <n>` | | Exit 1 when the score is below n (overrides `[ci] fail_under`) | 70 |
| `--min-coverage <pct>` | | With `--crawl`: exit 1 when fewer than pct% of the attempted pages were measured | 0 |
| `--max-duration <s>` | | With `--crawl`: stop requesting pages after s seconds and score what was fetched. Link checks and scoring come after it and are not limited, except that checks of a site that spaces its requests (Crawl-delay, HTTP 429) get at most as long again | no limit |
| `--resume` | | With `--crawl`: continue the last interrupted crawl of this URL, with its settings and without fetching its pages again | off |
| `--include-passed` | | List every passing check page by page in the JSON report (about 170 KB a page) | off |
| `--json-compact` | | With `--format json`: no indentation, about a third smaller | off |
| `--compact` | | With `--format llm`: the whole report on one line | off |
| `--no-save-html` | | Store the audit without its pages' HTML, which `diff` and `db html` read | off |
| `--ignore-crawl-delay` | | With `--crawl`: do not honour the site's robots.txt `Crawl-delay` | false |
| `--no-check-sitemap-urls` | | With `--crawl`: do not check the status of sitemap URLs the crawl did not reach (up to 500 or `--max-pages`). Also leaves them out of the audit | checks on |
| `--no-crawl-sitemap-urls` | | With `--crawl`: only check the status of sitemap URLs no link led to, instead of auditing them with the page slots left over | audited |
| `--include-subdomains` | | With `--crawl`: crawl every host under the URL's domain, each with its own robots.txt and pace | start host only |
| `--hosts <list>` | | With `--crawl`: also crawl these hosts, comma-separated (`*.example.com` is every host under it) | - |
| `--exclude-hosts <list>` | | Leave these hosts out of a crawl of several | - |
| `--max-pages-per-host <n>` | | Most pages one host may take of `--max-pages` in a crawl of several | no limit |
| `--phone-layout` | | With `--crawl --render`: also lay each page out at a phone's width, for font size, horizontal scroll and tap targets | off |
| `--refresh` | `-r` | Check every external link again instead of using the link cache | false |

Formats: `llm` for an agent, `json` for a program, `ndjson` for the JSON of a very
large crawl, `html` and `markdown` for people. `-o` names the file:

```bash
seomator audit https://example.com --crawl -m 20 --format html -o seo-report.html
seomator report example.com --format html -o seo-report.html
```

The second makes the same report from the stored audit, without a new one.

## Reading a stored audit

Each command takes an audit id, or a site for its latest finished audit, and has
`--format json` and `-o <path>`. All but `report` also have `--format csv`.

| Command | Narrow it with |
|---|---|
| `report` | `--url <page>`; `--format table`, `json`, `llm`, `markdown`, `html`; `--all-findings` with JSON for every finding on every page (large: use `-o`) |
| `pages` | `--filter "word_count<300"`, `--filter issue=<rule-id>`, `--filter status=4xx,5xx` (repeat it: all must match); `--view thin`; `--search`; `--columns`; `--sort=-response_ms`; `--limit` |
| `links` | `--broken` for the site; a page with `--in` or `--out`; `--all` with `--list targets` or `anchors`, `--scope external`, `--rel nofollow`, `--check redirect`, `--without-anchor` |
| `files` | `--kind image`, `script` or `style`; `--check broken`; `--bytes 102400-`; `--scope other`; `--file <url>` for every page that uses one |
| `folders` | `--folder /blog`; `--rule <ids>`; `--category <ids>`; `--affected`; `--depth <n>` |
| `duplicates` | `--kind title`, `description`, `h1`, `content` or `near`; `--state open`; `--page <url>`; `--group <id>` |
| `schema` | takes a page; `--issues`; `--source google`; `--audit <id>`; `--rendered` after an audit with `--render` |
| `reports` | `--section` with `pages`, `indexability`, `links`, `redirects`, `content`, `duplicates`, `social`, `languages`, `speed`, `files`, `ai`; `--against none` |
| `diff` | takes a page and, if you like, two audit ids; `--html`; `--rendered` |

A table shows the first rows (50 pages, links or files, 20 folders or groups) and
says how many there are. JSON and CSV have all.

One rule of the LLM report in full, without reading all of it:

```bash
seomator report example.com --format llm | sed -n '/^<issue .*rule="core-title-present"/,/^<\/issue>/p'
```

`seomator db html <auditId> <url>` prints a page's HTML as it was audited.
`seomator db prune --older-than 90d --dry-run` lists the audits a clean-up would
delete; without `--dry-run` it deletes them for good, so ask the user first.

`seomator serve` opens the dashboard over the same audits. `GET /api` on it lists the
routes; the token for `X-SEOmator-Token` is in `~/.seomator/serve.json`.

## `compare` options

| Option | What it does |
|---|---|
| `--from <auditId>` / `--to <auditId>` | Name the earlier and the later audit; with both, no site is needed. `--against` is `--from` |
| `--page <url>` | Everything that changed on one page |
| `--changed <kinds>` / `--rule <ids>` / `--limit <n>` | Narrow the list of changed pages: `--changed title,status`, `issues-appeared`, `issues-resolved` |
| `--trend` | The score of every audit; with `--rule <id>` or `--issues`, on how many pages each check had an issue |
| `--allow-partial` | Compare an interrupted audit; without it the command refuses with exit 2 |
| `--fail-on-regression` | Exit 1 when the score dropped or a rule got worse. Never on audits measured differently |
| `--fail-on-new-issues` | Exit 1 when a page has an issue it did not have, or a new broken link, image or fragment beside an old one |

When every earlier crawl read less than half as many pages, the last one is used and the
two gates read only the pages in both. With no page in both, they exit 2.

A page of the JSON has `kinds`, `facts` (values before and after) and `issues`; `changes`
counts each rule over all pages. `resolved` counts the pages where the check passes now;
`onGonePages`, `onErrorPages`, `onUnseenPages` and `notMeasuredNow` are not fixes at all.
A page that did not change can be `resolved` too, when the check itself was measured
differently: read the notices, and compare the page with `seomator diff`.

## CI

A runner starts with no history. Audit both versions in one job, with the same flags:

```bash
export SEOMATOR_HOME="$RUNNER_TEMP/seomator"
seomator audit "$BASE_URL" --crawl -m 50 --fail-under 0
seomator audit "$HEAD_URL" --crawl -m 50 --fail-under 0
seomator compare "$SITE_HOST" --fail-on-regression
```

`SITE_HOST` is the site as its URL has it, with its port: both URLs must share it.
`--fail-under 0` keeps the default gate of 70 from failing the job. Per-rule gates and a
GitHub Actions job:
[ci-gates.md](https://github.com/seo-skills/seo-audit-skill/blob/main/docs/ci-gates.md).

## Errors

With `--format json`, exit 2 prints `{ "error": true, "code", "message", "hint" }` on
stdout; with `--format llm`, `<seo-audit ok="false">` with the same. A rejected command
line prints only `error:` on stderr. Worth a second try as it is: `timeout`,
`unreachable`, `dns`, and `rate-limited` after a wait. All codes:
[errors.md](https://github.com/seo-skills/seo-audit-skill/blob/main/docs/errors.md).

## MCP tools

`seomator mcp` serves the same engine over stdio:

```bash
claude mcp add seomator-audit -- npx -y @seomator/seo-audit mcp
```

Add `--allow-private` at the end for local and intranet sites.

| Tool | Use it for |
|---|---|
| `list_audits {domain?}` | Finding the audit id |
| `get_findings {id, url}` | Everything on one page, with `fix` and `details` |
| `get_findings {id, ruleId, pageLimit, pageOffset}` | Every page of a rule, in `rulePages`: 200 at a time, `nextPageOffset` has the next |
| `get_findings {id, sort: "points"}` | What to fix first: most score points first. `crawlBlockers`, when there are any, is what stands in the way of crawling or indexing |
| `get_findings {id, status?, cursor?}` | The ranked list, each with its `points`. `pages` in it is a sample when `pagesTruncated` |
| `get_audit {id, maxFindings?}` | The LLM report, and which audit it is |
| `get_links {id, url?, direction?, list?}` | Broken links of the site; with `url`, the links to or on a page |
| `compare_audits {a, b?, url?, ruleId?, issue?}` | What changed, `a` the newer. Without `b` it picks the baseline as `compare` does. `ruleId` with `issue: "resolved"` or `"appeared"` lists those pages; `betterPair` names two audits that compare better; `changes.addressesUnknown` is not "the same" |
| `get_site_reports {id, sections}` | The numbers; name one or two sections, all of them are very long |
| `get_issues_by_folder`, `get_duplicate_groups`, `get_audit_files`, `get_structured_data`, `get_issue_history` | As `folders`, `duplicates`, `files`, `schema` and `compare --trend --rule` |
| `audit_url {url, crawl?, maxPages?, render?, waitS?}`, `audit_status {runId}`, `cancel_run {runId}` | A new audit: it returns a `runId`; poll until `completed` |
| `list_rules`, `explain_rule {ruleId}` | Rule ids; what one checks and its fix |

A failure is `isError` with `{ code, message, hint }`: `page-not-found` means nothing is
known about the page, `usage` a wrong parameter or cursor. A `notice` or `auditStatus`
in an answer says that the audit is not complete. Every parameter:
[ai-agent-integration.md](https://github.com/seo-skills/seo-audit-skill/blob/main/docs/ai-agent-integration.md#tools).
