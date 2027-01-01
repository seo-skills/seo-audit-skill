# Error codes

> **Type:** Reference

Every failure SEOmator reports has a `code`: a fixed word a script or an agent can
test, beside a message for people. This page lists all of them, by where you meet
them. The words of a message can change; a code does not.

## Where the code is

| Surface | Shape |
|---|---|
| `--format json` or `--json` | `{ "error": true, "code": "dns", "message": "...", "hint": "...", "timestamp": "..." }` on stdout; commands other than `audit` add `exitCode` |
| `--format llm` | `<seo-audit ok="false"><error code="dns">` with `<message>` and `<hint>` |
| Any other format | The message and hint on stderr, without the code |
| `seomator serve`, the HTTP API | `{ "error": { "code": "...", "message": "..." } }` with an HTTP status |
| `seomator mcp` | The failed tool call's text, or `error` of a run that failed |

`hint` says what to do and is left out when there is nothing to say. `details` holds
what a program would otherwise read from the message, on the codes that say so
below.

A command exits `2` with any code on this page, but for `aborted` (`130`). Exit `1`
means a gate failed or a comparison found what it was asked to, and is not an error:
see [Exit codes](./ci-gates.md). A command line that does not parse (an unknown flag,
a value out of range) also exits `2`, with `error:` on stderr and no code.

## A run that failed

From `audit` and `analyze` (`crawl` prints the same messages, without a code), a run in the dashboard or the desktop app, and
`audit_url` over MCP. Only `timeout`, `unreachable`, `dns`, `rate-limited` (after a
wait) and an `http-error` with a 5xx status are worth trying again unchanged.

| Code | What happened | What to do |
|---|---|---|
| `dns` | The hostname has no address | Check it for typos, and that you are online |
| `unreachable` | Nothing answered: refused, reset or no route. Also a port Node refuses to request, such as 6000, and a proxy that does not answer, which the message then names | Check the URL and port, and that the site is running |
| `tls` | The certificate was rejected. `details.certificate` has `host`, `problem`, `validFrom`, `expires` and `issuer` for one that expired or is not valid yet | Fix the certificate, or audit the `http://` URL |
| `timeout` | No response within `--timeout`, or no connection within 10 s. The page request was sent twice; a local or intranet URL, and a crawl over MCP, also got one request before it that reads where the URL redirects | Try again, or raise `--timeout`; it does not move the limit of a connection, so check the network and firewall for that |
| `http-error` | The start page answered 4xx or 5xx | Audit a URL that returns 200 |
| `non-html` | The start page is a file, an API or a feed | Audit an HTML page |
| `rate-limited` | The start page kept answering 429 or 503 after its retries. `details` has `status`, and `retryAfterS` when the site named a wait | Wait, set `--concurrency 1`, or set `crawler.per_host_delay_ms` |
| `redirect-loop` | The start URL redirects in a loop, which the message names | Fix the redirect, or audit the page it should lead to |
| `too-many-redirects` | The start URL redirected more than 20 times | The same |
| `credentials-in-url` | The URL has `user:password@` in it. Nothing was requested | Remove it |
| `private-address` | A request led to a loopback, private or link-local address and was refused | Audit the local site by its own URL. Over MCP, a person starts the server with `--allow-private` or `--allow-host` |
| `no-pages` | The crawl found nothing to audit | Check robots.txt, the include and exclude patterns, and the start page's links |
| `config` | A config file is missing, or has an unknown key or a bad value | `seomator config validate` |
| `config-syntax` | `seomator.toml` or a settings file cannot be parsed. `details` has `file`, `line` and `column` for `seomator.toml` | Correct that line |
| `write-failed` | The report could not be written to `--output` | Choose a path that can be written |
| `playwright-missing` | The browser could not start | `npx playwright install chromium`, or leave out `--cwv` |
| `storage` | The databases in `$SEOMATOR_HOME` could not be opened or read | `seomator self doctor` |
| `database-module` | The SQLite module is missing, or was built for another version of Node. From any command that reads what is stored | Run the command it prints |
| `aborted` | The run was cancelled | Nothing |
| `unknown` | Anything else. Over MCP the hint has an id to find in `$SEOMATOR_HOME/mcp.log` | Read the message |

## Reading what is stored

From `compare`, `report`, `pages`, `links`, `folders`, `duplicates`, `diff`,
`analyze`, `explain`, `config` and `db`, and the MCP tools that read audits.

| Code | What happened | What to do |
|---|---|---|
| `audit-not-found` | No audit has this id | `seomator report --list` |
| `no-audits` | The site has no completed audit | Audit it |
| `no-target` | `compare` was given no site | Name a domain or a URL |
| `nothing-to-compare` | The site has no earlier audit of the same kind: it has one audit, or its others are crawls and this one is of a single page, or the other way round | Run the command in the hint: it names the two audits with `--from` and `--to`. Or audit the site again the way the earlier audit ran. See [Gate on what changed](./ci-gates.md#gate-on-what-changed) |
| `audit-not-complete` | One side of a comparison is running or was interrupted | Compare another, or pass `--allow-partial` |
| `other-site` | The audit named with `--to` is of another site | `seomator report --list` |
| `no-page-html` | The HTML of this page was not stored, so its structured data cannot be read | Audit the site again |
| `page-not-found` | The audit does not have this page | Give the full URL as crawled |
| `no-page-data` | The audit kept no page records; the message says why | Audit the site again |
| `links-not-stored` | The audit kept no links; the message says why | Audit the site again |
| `no-html` | The page's HTML was not stored, or was removed to stay in the size limit | `seomator db html <audit>` lists what is there |
| `no-crawls` | `analyze` found no stored crawl in this directory | `seomator crawl <url>` |
| `crawl-not-found` | No stored crawl has this id | Look in `.seomator/crawls/` |
| `empty-crawl` | The stored crawl has no pages | Crawl again |
| `unknown-rule` | No rule has this id | `seomator explain --list` |
| `unknown-key` | `config` has no such key. Nothing was written | `seomator config` lists them |
| `config-invalid` | `config` refused the value. Nothing was written | The message says what is allowed |
| `invalid-option` | An option has a value that does not exist, or two that do not go together. The dashboard answers `400` with it | The hint lists the values |
| `usage` | The same, from `explain`, `skill` and MCP | The hint says what is valid |
| `confirmation-needed` | `db prune` has no terminal to ask on. Nothing was deleted | Read the list, then pass `--yes` |

## Updates and the agent skill

From `seomator self update` and `seomator skill`. Nothing is half written: a skill
that could not be replaced is still the old one.

| Code | What happened | What to do |
|---|---|---|
| `update-check-failed` | The latest version could not be learned | Check the connection. `details.lastError.code` is one of the codes below |
| `manual-update-required` | This install is not one `npm install -g` can update, or npm is missing | Run the command in the hint |
| `npm-install-failed` | npm ended with an error; the install may be partial | `seomator --version`, then the command in the hint |
| `skill-not-installed` | `skill update` found no skill | `seomator skill install` |
| `skill-exists-elsewhere` | A skill is already installed in another folder | Update that one |
| `skill-modified` | The installed skill has local edits | The command it names replaces it, with a backup |
| `skill-migration-required` | Another tool installed the skill | The same |
| `skill-not-published` | This version has no published skill yet | Wait, or update SEOmator |
| `skill-verify-failed` | The downloaded files did not match their signature or hash | Try later; report it when it lasts |
| `skill-swap-failed` | The skill folder could not be written | Check its permissions |
| `skill-update-failed` | Any other failure to read, download or replace the skill | Read the message |

Why `downloads.seomator.com` could not be used, in `details.lastError.code`:

| Code | What happened |
|---|---|
| `offline`, `timeout` | It could not be reached, or did not answer in time |
| `http`, `not-found`, `too-large` | It answered with an error, with 404, or with more than expected |
| `signature`, `integrity` | The signature, or a file's hash, is wrong |
| `manifest`, `channel`, `expired`, `stale` | The release list cannot be read, is of another channel, is past its date, or is older than one already seen |
| `base` | `SEOMATOR_UPDATE_BASE` is not a usable address |
| `unexpected` | Anything else |

## The MCP server

Beside the codes above. [What each means for an agent](./ai-agent-integration.md)
is in the agent guide.

| Code | What happened | What to do |
|---|---|---|
| `busy` | Another run is in progress; `runId` names it | Poll it, or `cancel_run` |
| `run-not-found` | The server does not know this run; a restart forgets them | `list_audits` |
| `crawl-too-slow` | The site's `Crawl-delay` makes the crawl longer than `maxDurationS`; `projectedS` has the time it needs | Fewer pages, more time, or `respectCrawlDelay: false` |

## The dashboard's HTTP API

| Code | Status | What happened |
|---|---|---|
| `unauthorized` | 401 | The token is missing or wrong |
| `bad-origin` | 403 | A [request check](./WEB-DASHBOARD.md#request-checks) failed |
| `unknown-route` | 404 | No route has this path; `400` when the URL cannot be parsed |
| `method-not-allowed` | 405 | The path exists, the method does not |
| `invalid-id` | 400 | Not an audit id |
| `not-found` | 404 | The audit, the run or its result does not exist |
| `not-resumable` | 409 | The audit has no interrupted crawl to continue |
| `run-in-progress` | 409 | An audit is already running |
| `unsupported-media-type` | 415 | The body is not `application/json` |
| `unsupported-option` | 400 | Reserved: no route answers with it today |
| `payload-too-large` | 413 | The body is over 65536 bytes |
| `too-many-streams` | 429 | Eight event streams are already open |
| `internal` | 500 | An unexpected error, or a save that failed twice |
