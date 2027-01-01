# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [9.1.0] - 2027-01-01

An audit is easier to read as a whole: an Overview with charts, lists of every
link and every file, and structured data checked field by field. The rules were
run on more than a hundred sites they had not been tuned on, and what turned
out wrong there is corrected.

The scoring model goes from 11 to 12, because the corrected rules move scores,
mostly up. The JSON schema is still 10.

### Highlights

- **Overview**: a crawl in numbers and charts, from status codes to AI search,
  each with the change since the crawl before it and a link to the list it was
  counted from. Also as `seomator reports`.
- **All links**: every link of an audit in one list, by link, by linked URL or
  by link text.
- **All files**: the images, scripts and stylesheets a site uses, with status,
  size and the pages that use them. Also as `seomator files`.
- **Structured data is checked against schema.org** and against the fields
  Google's rich results require, with each issue on its field. Also as
  `seomator schema <url>`.
- **Simpler screens**: a report opens on the score, where the points went and
  what to fix first. Each issue has a screen of its own, and an audit has one
  menu.
- **Compare gives a truer answer.** It holds a crawl against a crawl, finds a
  new broken link on a page that already had one, and says when a page did not
  change but its measurement did.
- **Stored audits answer more questions for agents.** Reports say what to fix
  first and which command reads the rest, `seomator report --url` gives
  everything found on one page, three MCP tools are new, and the agent skill is
  a third of its length.
- **Fewer wrong findings**, in every category. The corrections are listed by
  rule below.
- **7 new rules**, all advisory: 425 in all, none removed.

### Worth knowing before you update

- **`compare` picks its baseline differently.** It takes the last completed
  audit of the same kind: a crawl for a crawl, one page for one page. It passes
  over an earlier crawl that read less than half the pages of the latest one,
  and at least 5 fewer, and names it. An earlier audit you name with `--from`
  or `--against` is compared as before.
- **A CI job that audits one page and compares it with a stored crawl now exits
  2** (`nothing-to-compare`), and so does the reverse. 9.0.0 compared the two.
  Audit the same way in both places, or name the baseline with `--from`. The
  error prints the command with the ids. See [Gate on what
  changed](docs/ci-gates.md#gate-on-what-changed).
- **`compare --fail-on-new-issues` exits 1 for a new broken address** (link,
  image or fragment) on a page that already had one. 9.0.0 passed it.
- **When every earlier crawl read far fewer pages**, `--fail-on-regression` and
  `--fail-on-new-issues` read only the pages in both crawls. They leave out the
  score and the checks that judge a page by the rest of the crawl, such as
  duplicate titles and orphan pages, and the output lists those checks. With no
  page in both, the exit code is 2.
- **Two audits of one page each, of different pages, fail no gate.** `compare`
  says that they are not like-for-like.
- **The issue table of `compare` has other columns**: resolved, appeared, same
  HTML, not measured, new or gone pages, and the totals before and after last.
  Scripts should read `--json`.
- **Make a new baseline for your gates with 9.1.0.** The scoring model changed,
  so `compare` says an audit made with 9.0.0 was measured differently and calls
  nothing on that pair a regression: `--fail-on-regression` and
  `--fail-on-new-issues` exit 0 on it, whatever moved. The next comparison, 9.1
  against 9.1, gates as usual.
- **Rule changes that can lower a score:** `schema-product` warns when variants
  of a product share a `sku` and have no GTIN, ISBN or MPN of their own;
  `schema-breadcrumb`, `schema-article` and `schema-review` check more fields;
  `links-whitespace-href` counts a no-break space in an address;
  `geo-content-structure` no longer takes a layout table for data;
  `links-tel-mailto` reports `mailto://`; `i18n-hreflang-lang-mismatch` checks
  more pages.
- **`eeat-disclaimers` is advisory now.** It is still reported and no longer
  moves a score.
- **A crawl makes more requests.** It asks for each script and stylesheet once,
  and for images named outside an image tag, after the pages are read. All of
  them together get 30 seconds, or half of the time the pages took when that is
  more, and they end with `--max-duration`.
- **`--render` is the main name of the browser render** in messages and help.
  `--cwv` still works.
- **Fails and warnings on screen and in the tables of `pages` and `folders`
  count what the score counts**, with advisory ones beside them
  (`4 +3 advisory`). In CSV files **Fails** and **Warnings** keep their place
  and meaning, and four new columns are at the end: Scored fails, Scored
  warnings, Advisory fails and Advisory warnings.
- **The file list refuses a parameter it does not know**, over HTTP
  (`invalid-option`) and in the MCP tool `get_audit_files`, instead of
  answering with every file. An MCP cursor that cannot be read or is past the
  end is an error too.

### Added

#### Overview, links and files

- **Overview** of a crawl, in the dashboard and the desktop app: pages,
  indexability, links, redirects, content, duplicates, social tags, languages,
  speed, files and AI search. It opens with one row for each section. A section
  opens on at most three charts, and the other rows are closed and give their
  answer in a sentence. Every chart can be shown as a table.
- `seomator reports [target]` gives the same numbers as a table, JSON or CSV.
  Also `GET /api/audits/:id/reports`, `reports.csv` and the MCP tool
  `get_site_reports`. A number the audit did not measure is "not known", not 0.
- It also covers robots directives, redirect types by clicks from the start
  page, hreflang codes, HTML compression, when pages say they were last
  changed, where broken links lead, the hosts of a crawl and the pages by Link
  Score.
- **All links** can be filtered by scope, check result, type, rel, placement
  and status, searched, sorted and saved as CSV.
- `seomator links <audit> --all` lists the links of a whole site.
  `--list targets` and `--list anchors` group them, and `--target`, `--anchor`
  and `--without-anchor` narrow them. Also `GET /api/audits/:id/links/all`,
  `links/all.csv` and the MCP tool `get_links`.
- **All files** and `seomator files [target]` list each file with its status,
  size, redirect, the pages that use it and where they name it, such as
  `srcset`, a video poster or `<noscript>`. Also `GET /api/audits/:id/files`,
  `files.csv` and the MCP tool `get_audit_files`. Audits stored before this say
  that the list was not stored.
- The list says when it is not complete: `coverage.filesNotAsked` counts files
  that were not requested, and `coverage.filesNotListed` those past the 500
  resources a render records. A host that gives no answer to 3 files in a row
  is left alone. One that answers 429 gets a pause and a second chance.

#### Structured data

- The page panel shows a page's structured data as a tree: JSON-LD, microdata
  and RDFa, checked against the schema.org 30.1 vocabulary and the fields
  Google's rich results require. Each issue links to the documentation. The
  tree can be narrowed to items with a problem and copied as JSON.
- `seomator schema <url>` (table, JSON, CSV),
  `GET /api/audits/:id/page/structured-data` and the MCP tool
  `get_structured_data`.
- The page list has a `schema_types` column and filter.

#### Reports and stored audits

- `seomator report <audit|site> --url <page>` prints everything a stored audit
  found on one page: every fail, warning and check that was not measured, with
  how to fix it, the page's status and whether it can be indexed.
- `seomator report` prints a stored audit as Markdown, HTML or the LLM report,
  takes a site's name for its latest finished audit, and writes to a file with
  `-o`.
- The LLM, Markdown and JSON reports list what to fix first: the ten rules
  worth the most score points, with their pages and fix, in the order of the
  dashboard (`fixFirst` in JSON).
- Reports name what stands in the way of crawling or indexing the site,
  whatever its points: a noindex or disallowed start page, a robots.txt that
  answers 5xx or 429, and a sitemap that is missing or cannot be read
  (`crawlBlockers` in JSON). The dashboard shows it above the fixes.
- Reports name their audit, the SEOmator version, how much of the site was read
  and the commands that read the rest (`origin` in JSON). An audit that is not
  stored has the version only.
- The Markdown and LLM reports list the broken internal links of the whole site
  by target, with the pages that link to them.
- `links`, `pages`, `files`, `folders` and `duplicates` say how much of the
  site the audit read when nothing matches (`scope` in JSON).
- `seomator pages` can filter by `protocol`, `media_type`, `canonical_to`,
  `robots`, `hreflang`, `compression`, `modified_on` and `modified_days`, and
  has the view `scored-failing`. `--view redirects` says when links lead to
  more redirecting addresses than the crawl requested (`linkedRedirects` in
  JSON).
- The coverage says how many pages were read as an empty shell that a script
  fills (`coverage.shellPages`), and which sitemaps were left unread at the
  program's own limits (`coverage.sitemapsNotRead`,
  `coverage.sitemapUrlLimit`).
- `seomator serve --audit` accepts `--render`, as `audit` does.

#### Compare

- An issue is no longer called resolved when its address answers 200 and shows no
  page now, such as an error screen. It counts as not measured, with `noPageNow`
  beside it. A score that went up only because pages went away is marked
  `gainNotFixed` and has no colour.
- The category table says "not measured" in words.
- `compare` says "not measured" for a category one of the two audits has no score
  for, instead of a fall to 0. `categoryDeltas` has a new field `measured`.
- `compare` lists the addresses that are broken now and those that no longer
  are, on pages that had broken links, images or fragments before too. In the
  terminal, `--json`, CSV, the dashboard and the desktop app, under the new
  kind `issues-addresses`. An audit now stores every broken image and fragment
  of a page. For an older one that kept only the first few, `compare` says what
  is certain and what is not.
- `compare` says when a page did not change and its measurement did: values and
  issues that differ though the HTML is the same are counted apart (`sameHtml`,
  notice `measurement-changed`).
- `compare --rule` takes several rules, separated by commas, and lists the
  pages of each.
- `compare` warns when one crawl read far fewer pages than the other, and
  prints the command for a pair closer in size when the site has one.

#### Dashboard and desktop app

- An issue's screen: what it is worth, how to fix it, where it is on the site,
  how it went crawl by crawl, and every page with it. For broken links it shows
  where the first link of each page leads, and its text.
- History has a **Change** column, marks audits of one page and can list one
  row per site with its score line.
- New audit lists the last five sites under the form. One click audits a site
  again with the settings of its last run. It opens the form first when that
  run ignored the site's crawl-delay.
- The run screen shows what the pages answered so far and the last three
  problems.
- `GET /api/audits/:id/counts` returns how many pages, links, files, duplicate
  groups and fixes an audit has. API answers have `issueName` beside
  `ruleName`.

#### MCP

- `get_findings` gives every fail and warning its fix, its details and the
  points it is worth. `sort: "points"` lists the largest first, and `ruleId`
  with `pageLimit` and `pageOffset` lists every page of a rule. It says when a
  list is a sample, when a rule did not run or was hidden by the config, and
  when the audit was interrupted.
- `compare_audits` lists every rule whose pages changed, and the changed pages,
  a slice at a time. `url` gives every difference of one page; `ruleId`,
  `ruleIds`, `issue` and `changed` narrow the lists, and `betterPair` names two
  audits that compare better.
- `get_audit` says which audit its report is of, how much of the site was read,
  and which tools read the rest.

#### New rules

All seven are advisory: they are reported and do not change the score.

- `schema-vocabulary-terms`, `schema-vocabulary-values` and
  `schema-vocabulary-usage`: names schema.org does not have, values it cannot
  read, and properties used on the wrong type.
- `schema-google-required`: fields a Google rich result requires, where no
  other rule checks them.
- `i18n-hreflang-x-default-missing`: a site has pages in two or more languages
  and names no `x-default`.
- `redirect-resource-once`: files a page asks for at an address that
  permanently redirects once, with the address to use instead.
- `technical-robots-txt-redirects`: robots.txt redirects in a loop or more than
  five times, which Google treats as a missing file.

### Changed

#### Screens

- **The "New scoring model" notice above a report is gone.** It asked for
  nothing. The line under the score still names both models and leads to the
  comparison.
- **"Where the points went" is a list of bars**, the category that cost the most
  first. "Show all 20 categories" has the weight, score and counts of each. The
  HTML report has the same list.
- Compare puts the issue that moved most at the top. Before, one resolved on
  hundreds of pages could stand under rows of two or three.
- Across two scoring models the report no longer shows resolved issues in green
  and new ones in red, as Compare already did not. The score chart names the
  new model at its dashed line, and a crawl in which nothing moved says so.
- By folder names each check on one line, so more folders fit on the screen.
- On a phone, All pages shows each page as a block with its address and the name
  of each number. Before, the address scrolled out of sight.
- The screens of an audit share a menu at the left, with the number of rows of
  each list. The site's name at its top opens the site's other audits.
- The report shows the score crawl by crawl and leads to the pages that got
  better or worse. What is asked for less often is in closed rows.
- All pages, All links, All files and Duplicate groups have a bar that shows
  what the list is made of. A click on a part lists it. The filters are in one
  row, so the table starts higher.
- All pages shows a page's title under its address. By folder shows the fails
  for each page of a folder. Issue history has a column for each audit and a
  dashed box for one that did not measure the check.
- The page panel opens on four numbers, what to fix first, the page's issues
  audit by audit and where the links to it stand. Its facts open below and stay
  open from page to page.
- Compare shows each issue with resolved and new pages side by side. Every
  number opens the list of its pages.
- An issue has the same name on every screen. A page opened from an issue stays
  in that issue.
- Audits that found files among their pages say so:
  `169 URLs: 76 pages, 93 files`.
- A change between two crawls that read very different numbers of pages, or one
  that only the measurement moved, is no longer green or red. The number stays,
  with the reason (`coverageDiffers` in the API). A value that is not known is
  a dash; a 0 was counted.
- An audit records its time limit, whether it ignored the crawl-delay and
  whether it checked external links again. **Run again** starts with them.
- New audit asks for a local or private address typed without a scheme over
  http.
- The HTML report opens on the score, where the points went and the first ten
  fixes. The rest is in closed rows, which links, filters and printing open. It
  names its audit and the SEOmator version.

#### Command line and reports

- The HTML, Markdown, LLM and terminal reports say how to lift a score cap.
- The advice for an error page answered with 200 names the status of the error,
  not 404 alone.
- An interrupted crawl says which checks wait for its end, and for how many pages,
  in every report and on the audit page (`interrupted.waitingRules` in JSON).
- A site is found with or without `www.` when only the other form is stored.
  The command says which one it read.
- The Markdown report says how to fix every failure and warning, prints rule
  ids as code, and shows the first five entries of a long list in a finding's
  details.
- The advice for ten image and performance rules fits what was found.
- **Every report gives the check's own advice where it has some**, such as
  "create a sitemap first" on a site with none. Until now only the image checks
  did. A finding whose pages need different things done shows advice that holds
  for all of them, and the page view has the advice for one page. An audit
  stored by an older version shows the general advice.
- Advice on security headers and `noindex` says what to try or check first,
  before a change that can break a site.
- Advice holds no free text of the audited site. An address of the site in a
  fix is marked in the LLM report and listed in the new `fixQuotes` of MCP
  `get_findings`, so an agent can tell it from our words.
- Reports say when the numbers in a message are those of the first of several
  pages, and how many of a finding's pages name another URL as their canonical.
  "Found N failing checks" counts each rule once, and no report says "on every
  page checked" of a check while a link or image gave no answer.
- The Markdown report counts the pages and elements of each colour pair with
  too little contrast. The JSON has the colours in `violations[].colors`.
- The agent skill answers from stored audits, names the command for each
  question, and says what to do when `seomator` is another program. Flags and
  MCP tools are in `references/commands.md`.

#### Crawling

- Pages that gave no answer in a short break of the connection are asked once
  more when the crawl is over, if the site answers again. A start page that
  gives no answer is asked once more before the run ends.
- While a site spaces the link and image checks, the progress line says about
  how long they still take.
- `links-external-valid` checks the other hosts of the audited domain first and
  then one link of each page in turn, so a long directory of links no longer
  uses up the time. A link that did not answer in time is asked once more, and
  the report says when the time limit left links out.

### Fixed

- **Words in separate blocks of a link are no longer glued together.** A card
  with "Staff" over "All records" was read as "StaffAll records" in All links
  and in the checks of link text.
- An advisory check has its own mark on its page, not the red square of a
  failure.
- **Screens no longer move while you read them.** The page's scrollbar came and
  went during a crawl, and the whole dashboard moved sideways with it; its room
  is now always kept. The run screen keeps the same height from the first page
  to the last, and no longer shows the form for a moment before the report. A
  report, a comparison and an issue are drawn once, with what the earlier audit
  says, instead of in two or three steps.
- **A leaked key is masked everywhere in a report.** `security-leaked-secrets`
  masked the key itself and showed it whole in the text around it. Audits
  stored before this still hold that text.
- **A page with a large embedded file no longer stalls the audit.** The search
  for leaked keys took more than 20 minutes on one page of 6 MB.
- **Pages with long response headers are read.** Answers with more than 16 KB
  of headers failed, although every browser shows them. The limit is now 256
  KB.
- **Links to installers and archives are not crawled as pages** (`.pkg`,
  `.msi`, `.exe`, `.dmg`, `.tgz` and others), and an answer too large to read
  no longer counts toward giving its host up. A download page could end a crawl
  early.
- **A link or image is no longer called broken because the DNS server of your
  own machine failed.** It is reported as not verified.
- The pages of more bot protection services are known, also when sent with
  status 200, 202 or 400. They are not judged as pages of the site.
- An answer that is only JSON is no longer audited as a page when the server
  labels it `text/html`.
- What stands inside an inert `<template>` is no longer read as a link of the
  page. This moves every rule that counts links.
- What React streams after the rest of the page is read where it ends up.
- Plain text sitemaps are read, and so is a sitemap index that robots.txt names
  and another index lists too.
- Cancelling a crawl during a pause after HTTP 429 or 503 took as long as the
  pause. It now ends at once.
- Sitemap URLs whose check was cut by `--max-duration` while the host asked to
  wait are counted as not checked.
- A connection timeout no longer advises raising `--timeout`, which does not
  move that limit.
- `links-broken-internal` kept only the first 10 broken links of a page. It now
  keeps all of them.
- The LLM report cut addresses in the middle. They are now whole, and a long
  list says how many it leaves out and which command has them.
- The Markdown and HTML reports name the external links that could not be
  verified, with the reason. They only counted them.
- Advisory findings of a stored audit were counted by check, and are now
  counted by page.
- Lists of pages with the same title, description, H1 or text, and lists of
  linking pages, give the address that was crawled, with its slash at the end.
  Link Score is shown for those pages too.
- The number of checks an interrupted crawl did not run is that of the version
  that ran it. Older audits did not record it, so none is given
  (`skippedRulesNote`).
- A crawl that was cut short after its first page is shown as a crawl, and no
  longer as an audit of one page.
- `compare --trend` no longer shows a difference between a crawl and an audit
  of one page, and says what each score is of.
- `seomator diff` finds a page whose site is stored with or without `www.`
- An audit without a link list is no longer said to be of "an older version"
  when it has the version that is running.
- The page panel no longer says that a page's content was edited when its HTML
  is the same in both audits.
- The HTML report no longer scrolls sideways on wide tables, and the chosen
  filter is readable in the dark theme.
- All pages no longer leaves empty space under the table in a narrow window.
  Reports of very large crawls open faster.
- MCP `get_findings` with `url` returns everything stored for that page. It
  looked at a few sample pages of each rule and could answer 0 for a page with
  problems. A page the audit does not have is `page-not-found`.
- MCP `compare_audits` left out a rule that improved or got worse on many pages
  when its worst status stayed the same.
- Page details of audits stored before 9.0.0 show which findings are advisory
  and why a check was not measured.

### Rule changes

#### Several rules

- Rules that ask something of an article (`eeat-author-byline`,
  `eeat-author-expertise`, `eeat-content-dates`, `schema-article-missing`,
  `social-share-buttons`) speak only where the page is an article for certain: its
  own data says so, or more than one sign does. Other pages are not measured.
- `eeat-author-byline`, `eeat-author-expertise`, `social-share-buttons` and
  `eeat-terms-of-service` are advisory and move no score.
- `content-placeholder-text`, `content-unrendered-markup`, `content-mojibake` and
  `htmlval-lorem-ipsum` no longer report examples in documentation, readers'
  comments or articles about the subject.
- Rules that ask for the content of a page no longer judge an answer that is
  none: the body of a redirect, an error screen sent with status 200, a sign-in
  form in place of the page, a feed, or a page that only sends the visitor on.
  They say "not measured". A sign-in form and an error screen are still checked
  for security, accessibility, forms, speed and layout, and the rules about the
  answer itself still report it.
- The score of a single page is no longer capped for a missing title or thin
  content where the answer is no page. An error screen sent with status 200
  still caps it, and the reason now names the error.
- A page that asks to stay out of search (`noindex`) is no longer judged by
  `content-description-pixel-width`, `content-word-count`,
  `content-thin-vs-site`, `schema-present`, `schema-breadcrumb`,
  `core-description-length`, `content-keyword-stuffing` and
  `links-chrome-inbound`, nor warned by `geo-content-structure` and
  `geo-semantic-html`. With `--staging` it still is.
  `content-title-pixel-width` and `core-nosnippet` do not judge it either.
- A page whose canonical names another page is no longer judged on what a search
  result shows, by `content-word-count`, `schema-article-missing`,
  `schema-present`, `schema-breadcrumb`, `core-description-length`, the two
  pixel width rules, `content-keyword-stuffing`, `geo-semantic-html` and
  `geo-content-structure`. It is judged when that other page is an error,
  noindex, blocked or on a host that does not exist, when it is the homepage,
  the page's own folder or the first page of its list, and when the whole site
  names one other page.
- What counts as an article is read more carefully, for every rule that asks
  (bylines, dates, share buttons, Article markup and others). Category lists,
  documentation, software guides, short "About" pages, help centers, shop pages
  marked as articles by an app, and the start page of a government service are
  no longer asked for an author or a date.
- The empty shell of an application that was not rendered is not judged by
  `content-word-count`, `geo-content-structure` and `geo-semantic-html`. It
  counts as a shell only when something says that a script writes the page. The
  first two do not judge a page of under 100 words either whose main part React
  left to the browser. A shell whose links all lead to other sites is not said
  to lack a contact page, an about page or a privacy policy.
- The text of an accordion or tab panel closed with `aria-hidden` counts as the
  page's own, as one closed with `hidden` did. Tooltips that are hidden until
  asked for do not. The rules that read the main text also count a page that
  keeps all of it in a box named for a sidebar, and text that a framework
  streams in.
- A search result page (`/?s=words`) is no longer judged as the homepage. A
  two-letter address such as `/ai` is a homepage only where the page says it is
  written for that country.
- Sign-in, account and basket pages are known in more languages, and are not
  asked for an about or contact page.
- The same pages are known by joined, capitalized and translated addresses
  (`/iniciar-sesion`, `/Hesabim.aspx`), while an article about signing in is
  judged as an article.
- An error page sent with status 200 is reported by `technical-soft-404`, which
  now knows server errors too, and no longer asked for an H1, a description,
  share tags, social profiles or words in its address. An article that explains
  an error is not taken for one.
- A piece of HTML that a script loads into another page is not asked for a main
  landmark, other landmarks or a skip link.
- A link with an app's own scheme (`podcast://shop.test/feed`) is no longer
  read as an internal link, and `links-external-count` counts web links only.
- Google's site ownership file is not asked for a title, an icon, an H1 or the
  other parts of a page for readers.
- A hidden part of a page is no longer judged as if a visitor met it: the
  accessibility rules read `hidden`, inline styles and the page's own
  `<style>`. What only an external stylesheet hides is still reported. Rules
  that read sizes and positions from a page's CSS also read nested CSS, and no
  longer apply CSS of a shadow root to the rest of the page.
- A server error, a rate limit or a missing answer no longer counts as a
  missing file: `geo-llms-txt`, `geo-agents-md`, `geo-well-known`,
  `geo-rsl-license`, `geo-ai-bot-access`, `geo-markdown-page` and
  `geo-markdown-response` are not measured then. A robots.txt refused with a
  403 is no longer described as missing.
- With `--render`, 21 rules about what a visitor meets (landmarks, labels, alt
  text, headings, `lang`, links to the about, contact and privacy pages, social
  profiles, internal links, hidden text) read the page again as the browser
  shows it before they report something. What JavaScript adds is no longer
  reported as missing. An error screen, a bot check, a sign-in form or a
  half-loaded page clears nothing, and neither does one name that a script gives
  to many links or images.
- The windows of more cookie consent services are recognized, and their text no
  longer counts as the page's own. A box with the class or id `header` inside
  `<main>` or an article does count; menus and footers still do not.
- An empty page whose script opens a document is no longer advised to be
  removed, but to carry its text or a link to the document.
- Clearer messages and advice in many rules, among them `perf-js-file-size`,
  `perf-lazy-above-fold`, `perf-cache-policy`, `content-text-html-ratio`,
  `images-size`, `images-picture-element`, `redirect-type`,
  `schema-required-fields`, `url-stop-words`, `geo-semantic-html` and
  `geo-content-structure`.

#### Links

- `links-excessive` counts links to places on the page itself apart.
- `links-broken-internal` asks a link that answered 500, 502 or 504 once more
  before it reports it, and says "leads to a server error" when that is what it
  found. It lists links that redirect in a loop apart (`loopingLinks`).
- `links-external-valid` no longer counts a link as reachable when it ends at
  an error page that answers 200. A broken link whose redirect leads to a dead
  domain names that domain, not the one linked. A redirect without end is
  called that, not "no response", and one to a host kept for a bot check
  (`captcha.`) could not be verified.
- `links-external-redirect` leaves out share buttons, sign-in forms, app and
  map links, a home page that sends each visitor to the one for their country,
  an address for the newest version (`/stable/`), and links that end at a 404,
  which `links-external-valid` reports. It says when a link that ends at a home
  page, or at the section above it, may have lost its page. A link to the
  site's own other name (with or without `www.`) is named as that. A link whose
  site refused the check is in `refusedLinks` and is not called an error.
- `links-redirect-chains` leaves out share buttons, sign-in and account pages,
  and links that end at an error, which `links-broken-internal` names. So does
  `links-avoidable-redirect` for broken links. The advice says when the page
  may be gone, or when a section moved to its own host.
- `links-broken-fragment` leaves to the script a route (`#/portal`), a link
  with a data attribute of its own and a fragment a script selects by its
  address. It says that a target a script adds later is seen only with
  `--render`.
- A link in the header of a card or an article counts as a link in the content,
  so `links-chrome-inbound` reports less. It also leaves out legal pages and
  the numbered pages of a Webflow list, and gives the number of linking pages.
- `links-orphan-pages`, `links-weak-inbound`, `links-inbound-low-quality`,
  `links-inbound-all-nofollow` and `crawl-isolated-url` say how many linked
  pages were not read. When that is over a tenth, the finding is advisory. They
  speak of the pages of the crawl, not of the whole site.
- `links-orphan-pages` names the address at which the same content is linked,
  and asks for a redirect or a canonical to it. A page without links in is also
  told about the page of its folder.
- `links-weak-inbound` leaves out later pages of a list, internal search
  results, which `url-internal-search` reports, and error pages sent with
  status 200, which `technical-soft-404` reports.
- `links-inbound-low-quality` counts a source whose canonical is its own `www.`
  or `https` form, or the linked page itself, as passing its link on, and
  leaves out sources that answered with an error. `links-inbound-anchor-text`
  accepts the letter of an A to Z index.
- `links-dead-end-pages` and `links-internal-present` ask for no links on a
  site verification file, a bot protection page, a feed sent as `text/html`, a
  page that sends its visitors straight on, or a sign-in form that answered in
  place of the page. They are not measured when the only internal links stand
  in a `<template>`.
- `links-nofollow-internal` leaves out share buttons, links that also carry
  `sponsored`, and empty hidden links. `links-nofollow-appropriate` takes
  "sponsored" for a paid label only where it stands as one, not within a
  sentence or the name of an office.
- `links-tel-mailto` accepts short numbers of 3 to 6 digits (`tel:1100`) and
  spaces a browser strips, and reports `mailto://`. `links-non-http-protocol`
  names `te:+90…` as a mistyped `tel:`, and leaves out files a page offers as a
  download from its own address (`data:`).
- `links-onclick` reports only code that sets the address on the click, not a
  button that reads it.
- `links-whitespace-href` tells a no-break space, which browsers keep as part
  of the address, from the spaces they strip. A link with one is broken, so it
  counts toward the score.
- `links-invalid` no longer reports the first line of a table of contents
  ("Overview", to `#`), and finds an address that holds a tag.
- `links-anchor-text` accepts an entry of a table of contents that repeats its
  heading, and the name of a field in a reference.
- `links-localhost` warns instead of failing when every link found shows its
  own address, as in a tutorial. `links-https-downgrade` leaves out devices on
  the reader's own network (`192.168.x.x`).
- `links-orphan-pages` advises to take a thank-you page out of the sitemap, and
  not to link to it. `links-redirect-chains` has its own advice for links that
  leave the site.

#### Redirects

- `redirect-javascript` reads the conditions around a script redirect: the
  page's own address, an empty value, a page shown in a frame, an early
  `return`, a named cookie or stored value, or Internet Explorer. It passes one
  that a first visit never meets. One for phones, or for a visitor without a
  cookie, still warns.
- `redirect-type` and `links-redirect-chains` know `/auth/?next=…` as a sign-in
  form. `redirect-type` no longer asks for a 301 where a language version is
  sent to another or an inner address is sent to the home page. It still warns.
- `redirect-case-normalization` blames the canonical tag when the canonical's
  own spelling redirects to the served page.
- `redirect-broken` is not measured when bot protection answered at the end.

#### Crawling, sitemaps and canonicals

- `crawl-sitemap-orphan-urls` no longer counts the sitemap files that a sitemap
  lists as pages without links.
- `crawl-isolated-url` follows a link through an address that redirects to the
  page, or to another form whose canonical names it, on the whole way from the
  start page. It is not measured for a page that is noindex or names another
  page as its canonical.
- `crawl-sitemap-non-200` does not call a sitemap URL broken when the server
  refused the crawl (401, 403, 429 or a bot protection page). They are counted
  in `refusedCount`; 404, 410 and 5xx still fail. The message says how many
  listed URLs were neither crawled nor checked.
- `crawl-sitemap-domain` holds each address against the host of the file that
  lists it, so the sitemap of a subdomain that robots.txt names is no list of
  foreign addresses. It accepts an entry whose hreflang links name the site,
  and names an address that lacks the slash after the domain.
- `crawl-sitemap-url-limit` passes a file with 50,000 URLs when the series it
  belongs to goes on in a file with room left. It is not measured when reading
  stopped at 50,000 addresses with sitemap files left unread.
- `crawl-sitemap-orphan-urls` leaves out addresses on hosts the crawl did not
  read, and gives their number. An address that redirects to a linked page
  counts as linked.
- `crawl-sitemap-cross-duplicates` no longer reports pages that an image, news
  or video sitemap lists beside the plain one.
- `crawl-sitemap-lastmod` is not measured when a sitemap was read in part and
  the only finding is that the dates are all the same or all missing.
- `crawl-noindex-in-sitemap` and `crawl-sitemap-date-drift` compare the whole
  address with its query, so `/?s=word` is no longer taken for the home page.
  `crawl-sitemap-date-drift` does not take the dates of a list's entries for
  the date of the page.
- `crawl-sitemap-non-canonical` no longer reports an address whose page names
  exactly that address, reads no canonical from an error page, and counts an
  address listed in several forms once.
- `crawl-indexable-not-in-sitemap` names another address with the same content
  (`sameContentAt`) and leaves out the numbered pages of a Webflow list.
  `crawl-sitemap-in-robotstxt` advises creating a sitemap first where the site
  has none.
- `crawl-schema-noindex-conflict` counts only types that give the page itself a
  rich result, each once. `Organization`, `Person`, `FAQPage` and `HowTo` no
  longer make a conflict.
- `crawl-pagination-canonical` judges page 2 and later only, and knows a list
  that counts its pages from 0. A page 2 that names page 1 still fails. It and
  `crawl-pagination-orphaned` no longer take a product or article that kept
  `?page=2`, or a WordPress `?p=` address, for a page of a list.
  `crawl-pagination-isolated` asks for no links to `?page=1` when its canonical
  is the list.
- `crawl-canonical-redirect` fails when the canonical redirects to an address
  that answers 4xx or 5xx, and is not measured when an address refuses the
  request or gives no answer.
- `crawl-canonical-chain` and `crawl-canonical-to-noindex` say when the
  canonical target answers with an error. They advised pointing the canonical
  at the error page.
- `crawl-canonical-form-drift` holds only the site's own canonicals against
  each other. A canonical that names the other `www.` form or a subdomain is
  reported on the page that carries it, not on every page. A site that both
  forms serve, each page naming itself, still warns on every page.
- `core-canonical-loop` and `core-canonical-to-noindex` take addresses that
  differ only in the order of their query parameters for one page.
- `core-canonical-present` accepts a canonical in the HTTP `Link` header.
  `core-canonical-to-homepage` leaves out another site's homepage and copies of
  this site's own.
- `crawl-hreflang-to-noindex` and `crawl-hreflang-reciprocity` read only
  hreflang targets that answered with a page. Where a target redirects, the
  advice is to correct the tag on this page.
- `crawl-blocked-images` leaves out counting pixels, but not a logo written one
  pixel large that has an alt text. `crawl-blocked-resources` leaves out
  Shopify's folder of web pixels and rules for other file types.

#### Titles, headings and technical checks

- `core-description-present` does not measure noindex pages, as
  `core-description-length` already did.
- `content-title-pixel-width` and `content-description-pixel-width` measure a line
  break or several spaces as one space, and advise a length that fits Chinese,
  Japanese and Korean.
- `technical-consent-mode` says that it speaks of Google tags only when the page
  loads just Universal Analytics.
- `core-h1-present` reads the first H1 with text, and is not measured without a
  render when a script writes the text.
- `core-title-unique` no longer compares a page with its own address or its
  language versions. `core-title-length` counts a long German, Dutch or Nordic
  compound as two words.
- `technical-robots-txt-valid` accepts a file with only `Sitemap` lines, a
  `User-agent` without rules, and records of other tools such as `Agentmap`. A
  misspelled directive still warns.
- `technical-robots-txt-exists` is not measured for a rate limit or a bot
  protection page. A server error on robots.txt stays a failure, because
  crawlers then stay away from the whole site.
- `technical-sitemap-valid` accepts a plain text sitemap, and does not judge an
  RSS or Atom feed by the structure of a sitemap. `technical-sitemap-exists` no
  longer warns about a sitemap the audit itself read, and is not measured when
  the server answers with an error or bot protection answers.
- `technical-404-page` asks a second time when the first request gave no answer
  or a server error. It is not measured when a proxy keeps answering 502 or
  higher, or the site has begun to refuse the audit. A page is called the
  server's default only when it carries the server's own words.
- `technical-soft-404` no longer takes "when the file does not exist" in a text
  for the page saying that it is gone.
- `technical-www-redirect` no longer reads the canonical of another site as
  this site's choice, and names the host when one of the two names leads
  somewhere else.
- `technical-duplicate-ga` counts only real Google Analytics IDs that the page
  uses, and `technical-duplicate-gtm` no longer counts the ID of a Google
  Optimize experiment.
- `technical-consent-mode` no longer takes a connection hint, a product name or
  a code sample for a Google tag. It is not measured where a tag may exist that
  the HTML does not show. A page with only Universal Analytics is told to
  remove it, since it processes no data any more.
- `technical-form-get-method` leaves out forms that the browser cannot send.
  `technical-amp-pairing` passes an AMP page that names the same canonical as
  the page it belongs to. `technical-url-structure` fails only an underscore
  between two letters or digits, as `url-underscores` does.
- `htmlval-missing-charset` accepts a charset declared outside `<head>` within
  the first 1,024 bytes, where browsers read it. `htmlval-missing-doctype`
  allows a comment or an XML declaration before the DOCTYPE. Where anything
  else stands before it, the rule asks to remove that, not to add a DOCTYPE.
- `htmlval-invalid-head` no longer takes an apostrophe in a value for the start
  of another, nor reports elements inside comments. `htmlval-lorem-ipsum`
  passes a sentence, a link or a tag about lorem ipsum.

#### Security

- `security-leaked-secrets` counts a key only where one can start, and no empty
  example or `example.com` login. A payment test key warns instead of failing.
- `security-x-frame-options` and the HSTS rules read a header that was sent
  twice as browsers do. `security-referrer-policy` uses the last value it
  knows, as a browser does.
- `security-csp` says when the policy is in a `<meta>` tag.
  `security-trusted-types` says when the policy is report-only and so blocks
  nothing.
- `security-cookie-flags` leaves out cookies the server is deleting.
  `security-obfuscated-script` reads only scripts that run.

#### Structured data and social tags

- `schema-present` does not fail a page whose script may add JSON-LD; it asks for
  a render.
- `schema-breadcrumb` does not judge a noindex page.
- `schema-breadcrumb` warns when a JSON-LD breadcrumb item has no name, an item
  other than the last has no address, or the positions do not start at 1.
- `schema-article` warns when an author has a type and no name. It asks no
  date, author or image of the sections of an article. `schema-article` and
  `schema-review` warn about dates that are not ISO 8601, such as `06/07/2026`.
- `schema-article-missing` is not measured on a page with Recipe markup of its
  own.
- `schema-product` warns when variants of one product share a `sku` and have no
  GTIN, ISBN or MPN of their own. It no longer judges the subscription an
  article is part of, knows every value of schema.org's ItemAvailability, and
  asks no image of a product with only an `AggregateOffer`.
- `schema-faq` reads a Question or an Answer that the page names by `@id`.
- `schema-rating-scope` finds a rating the page writes in another form: 4.80 as
  "4.8", 4.23 as "4,2" or 3.0 as "3 out of 5".
- `schema-organization` reads the nodes of one `@id` as one organization.
  `schema-entity-split` is reported on the pages that publish the name, not on
  every page. `schema-entity-dangling` no longer takes the page's own address
  in `mainEntityOfPage` for an `@id`. `schema-entity-id` names the property
  that holds the node.
- `schema-main-entity-page` accepts the address a page reached by a query gives
  in `og:url`.
- `schema-website-search` no longer takes an address with parameters (`/?p=12`)
  for the homepage, unless its canonical is the homepage or the homepage
  redirects there.
- `schema-present` says when the only structured data is RDFa of another
  vocabulary than schema.org.
- `social-og-title` and `social-twitter-card` are not measured when Next.js
  streamed the tag into `<body>`. `social-tags-in-body` names the tags to
  delete because the head has them.
- `social-duplicate-og` leaves out a page's versions for other regions of one
  language. `social-meta-multiple` lets `og:see_also` have several values.
  `social-twitter-attribute` names only the tags that `name=` does not declare.
- `social-og-image-size` asks for a larger image when the real one is under
  200x200. `social-og-image-reachable` names the 1.91:1 shape it checks.
- `social-profiles` knows LinkedIn pages linked by a tab or with a point in the
  name, Bluesky accounts linked by id and the `sameAs` of a `contactPoint`. It
  tells an author's profiles from the site's, and no longer takes a share link
  for a profile. A basket or sign-in page without any profile is not measured.
- `social-share-buttons` finds buttons a script finds by a `data-` attribute,
  and does not judge documentation.

#### URLs

- `url-uppercase`, `url-underscores` and `technical-url-structure` leave user
  names, identifiers and signed tokens in an address as they are.
- `url-repetitive-path` reads two equal numbers as two numbers: `/05/05/` is a
  date. A repeated word still fails.
- `url-slug-keywords` takes the last part of an address for a name when the
  title or H1 uses it (`/iso27001` for "ISO 27001"), and passes the archive of
  a month or a day. Plain numbers and UUIDs are still reported.
- `url-length`, `url-parameters` and `url-slug-keywords` judge the address a
  redirect leads to when the page has no canonical. The advice of `url-length`
  names the 200 characters the rule fails above.
- `url-parameters` allows a `?` inside an address carried as a value.
  `url-internal-search` takes one letter outside a search path
  (`/authors?keyword=R`) for an entry of an index.
- `url-stop-words` keeps "to-do" and "a-to-z", and suggests its shorter address
  for new pages only. `url-uppercase` suggests no lowercase form of an
  identifier.

#### Content

- A soft hyphen or a zero-width character no longer cuts a word in two, so word
  counts are right on pages that use them.
- `content-meta-in-body` counts meta elements and icon links apart.
- `content-keyword-stuffing` reads running text only, and does not count the names
  of the site, its company and its products.
- `content-word-count` does not count template patterns such as `${item.title}` as
  words, and waits for a render where a short page holds unfilled ones.
- `content-hidden-text` no longer reports menus, the JSON a tracker reads, the
  source of a code box, a custom property such as `--card-display: none`, a
  class that a `<noscript>` style shows, or sections that an inline script
  opens on a click. The message counts every hidden block.
- `content-thin-vs-site` names no word count to write. Search results, filters,
  category pages and later pages of a list no longer raise the usual length,
  and a page whose canonical names another is not compared.
- `content-word-count` does not judge contact and demo pages.
- `content-placeholder-text` passes template syntax that a page explains or
  quotes, and syntax a script fills in before anyone sees it.
- `content-article-links` looks for too many links in the paragraphs, so tags,
  share buttons and lists beside an article no longer count. Links to other
  hosts of the page's own domain are counted apart.
- `content-title-pattern` asks a title for the suffix of its own language and
  section, accepts a section where no more than half of the titles end in the
  site's name, and takes a Turkish name in capitals and in small letters for
  one name.
- `content-title-pixel-width` and `content-description-pixel-width` reckon with
  kerning.
- `content-duplicate-near` no longer reports versions of a page for other
  regions of one language that hreflang links. It lists them in
  `regionalVersions`. A version that was not translated still fails.
- `content-duplicate-exact` does not call pages copies when their HTML holds
  nothing but the menu and the footer and their titles differ.
  `content-duplicate-h1` says when the page has another H1, and advises by the
  cause.
- `content-date-agreement` leaves out dates of related posts and of a list's
  entries, and lets a magazine's first issue of a year come out in the year
  before. `content-stale-copyright` reads "2018-present" as this year.
- `content-mojibake` finds "Â" and "Ã" before a no-break space, passes a
  replacement character shown beside words about it, shows the corrupted part
  of a long text, and names each text once.
- `content-heading-unique` counts a heading once when a page builder made
  copies for a phone and a desktop. It, `content-heading-length` and
  `a11y-heading-order` read the words of a heading: not a style sheet or a
  `<template>`, but the text of its image where that applies.
- `content-heading-hierarchy` names the heading a page starts with.
  `content-title-same-as-h1` names the other H1 to add to the title where the
  first is only the logo.
- `content-keyword-stuffing` no longer reads style sheets between the products
  of a list as text, and allows more for the words of the title and the H1.
  Words repeated in the links to different pages count once, so a list of
  products is not stuffing.
- `content-heading-unique` leaves out a heading written once per screen size
  with classes such as `hidden-phone`.
- `content-unrendered-markup` passes the examples in a guide to a markup
  language.
- `content-unrendered-markup` no longer takes footnote marks, masked words or
  names in code (`__DIR__`) for Markdown. `content-meta-in-body` warns of a
  copy, and no longer of a lost signal, where `<body>` repeats a viewport with
  `1` in place of `1.0`. `content-broken-html` tells an image with an empty
  `src` from one without.

#### Trust (E-E-A-T)

- The rules for about, contact, privacy, terms and editorial pages say that no
  link has a name they know, not that the page is missing. They show the closest
  link (`nearest`) when its name or address resembles the page sought and, in a
  crawl, the page other pages link by such a name (`linkedElsewhere`).
- `eeat-terms-of-service` asks for terms only where a page shows two different
  signs of a shop or an account, and lists them in `evidence`.
- `eeat-contact-page` counts a link to the site's own help or support host when
  the link's name says help, support or contact, and not a request for donations.
- `eeat-disclaimers` measures only pages that state a health or finance type, or
  are a calculator on such a subject. `eeat-editorial-policy` measures only the
  articles of a site that marks itself as a publication.
- `eeat-author-byline` knows a name that links to a folder of authors in other
  languages (`/yazar/`, `/autor/`, `/auteur/`). It and `eeat-author-expertise`
  no longer take the speaker of a quotation for the author.
- `eeat-affiliate-disclosure` reads a disclosure that names the site ("Example
  receives a small percentage commission from sales").
- `eeat-affiliate-disclosure` no longer takes a `?ref=` parameter alone for a paid
  link, and `eeat-citations` warns on articles only.
- `eeat-about-page` and `eeat-contact-page` read a link by its accessible name
  and know these pages by more names and in more languages. A link to another
  site's "About" page no longer counts. `eeat-contact-page` reads an e-mail
  address written as "name [at] example.com".
- `eeat-about-page` knows a link with the site's own name in every supported
  language ("Über Example", "À propos de Example"). `eeat-contact-page` knows
  one that joins the contact with another page of the site ("Hilfe & Kontakt").
- Where the footer links one page for all legal texts, `eeat-privacy-policy` and
  `eeat-terms-of-service` read it: a text that is not there is a finding, and
  not measured when the crawl did not read the page.
- `eeat-author-byline` and `eeat-content-dates` read the line under the title,
  where most sites print the author and the date without markup, and Dublin
  Core dates. They ask nothing of a license agreement, a donation form or a
  page marked up as a product or a service.
- `eeat-author-expertise` no longer judges an author line without a name, or
  one that names a team, the agency that built the site, a slogan or a "Press
  Release" label. It reads a job title that stands under the name.
- `eeat-disclaimers` needs two different words of a subject, or a calculator,
  before it asks for a disclaimer, and knows disclaimers in eight languages.
- `eeat-affiliate-disclosure` counts a link as an affiliate's only where its
  address says so. A link that is only marked `rel="sponsored"` is called a
  sponsored link, and one that wears its own "Sponsor" badge is accepted. The
  site's own address in another country is no partner's, and the footer link of
  whoever built the site is not sponsored.
- `eeat-privacy-policy` knows more names of the page and no longer accepts a
  list of posts tagged "privacy". `eeat-terms-of-service` asks for terms where
  visitors can buy, sign up or write.
- `eeat-physical-address` knows Turkish, German and Dutch addresses and one
  written whole in `streetAddress`, and asks no address of a page whose
  products are all sold on other sites. `eeat-nap-consistency` reads "US" and
  "USA" as one country, and takes two shops of one name with an `@id` each for
  two places.
- `eeat-citations` counts only the links inside the page's main text and knows
  more research institutes and authorities. `eeat-editorial-policy` does not
  read code samples, and asks nothing of a press release.

#### AI search and JavaScript

- `geo-semantic-html` passes a page that lacks no element and names only the
  missing ones.
- `js-ssr-check` no longer takes a page with its text in the HTML for an empty
  shell because of its `noscript` note.
- `geo-schema-drift` compares both texts as a reader sees them, and only the
  markup about the page itself. An author named in two places of the JSON-LD is
  one field.
- `geo-content-structure` counts a table as structured data only when it has
  headers or a caption. Old pages that use tables for layout can go from a
  warning to an error.
- `geo-semantic-html` proposes `<article>` only on a page that reads as an
  article.
- `geo-content-signals` accepts `use=immediate`, `use=reference` and
  `use=full`. `geo-well-known` also looks for
  `/.well-known/mcp/server-card.json`.
- The js rules that read the render are not measured when a bot protection
  service answers the browser in place of the page.
- `js-ssr-check` no longer calls a short page with a main and a link an empty
  root. `js-console-errors` says what React's hydration errors do.
- `js-rendered-content` and `js-rendered-links` leave cookie dialogs out, and
  text that the rendered page hides.
- `js-failed-requests` no longer fails a page for Google's ads or for Google
  Analytics sent through the site's own address, and counts a request the
  browser dropped as cancelled.
- `js-document-write` tells a few words of text from a file the call loads, and
  says when it cannot see what is written.
- `js-document-write` no longer counts a fallback for scripts from a CDN, or a
  call that writes a new document. `js-blocked-resources` leaves out scripts
  that draw nothing.

#### Languages

- `i18n-hreflang-lang-mismatch` also checks, in a crawl, a page that does not
  list itself: it warns when no hreflang code other pages give it is its
  language, such as `eu` (Basque) for a page in English. Codes that name no
  language stay with `i18n-hreflang-incoming-invalid`. It reads `pt_BR` as
  `pt-BR` and an address with its parameters.
- `i18n-hreflang-to-broken` names the statuses, and does not call a target
  broken that refused the request. `i18n-hreflang-to-non-canonical` takes `%ea`
  and `%EA` for the same letter.
- The advice of `i18n-lang-attribute`, `i18n-hreflang-region`,
  `i18n-hreflang-to-redirect`, `crawl-indexability-conflict` and
  `crawl-pagination-noindex` fits what was found.

#### Accessibility

- `a11y-landmark-regions` asks for labels on the menus where only they and
  `<main>` are missing. Its advice ended there with "the page also lacks".
- `a11y-iframe-title` leaves out a frame without an address in a hidden box,
  unless something says that a script will fill it.
- `a11y-empty-heading` and `core-h1-present` are not measured for a heading whose
  text a script writes.
- `a11y-color-contrast` reads the colour that holds when a `style` names two, and
  leaves out controls that are switched off.
- `a11y-autocomplete` names a fax input as one.
- `a11y-color-contrast` names the colours, the ratio measured and the one
  needed. It leaves out text nobody sees, and looks for the background in
  inline styles, the page's own `<style>` and common utility classes. Light
  gray text whose background only an external stylesheet can set is not
  measured.
- `a11y-focus-visible` accepts an underline, a focus style set through a
  parent, a ring drawn on the box around one field (`:focus-within`) and a
  focus shown by a script.
- Names that a script writes are not measured without a rendered page, instead
  of being called empty: `a11y-empty-heading`, `a11y-aria-labels`,
  `a11y-button-name` and `a11y-form-labels`.
- `a11y-label-name-mismatch` accepts "X" on a button named "Close", leaves out
  a section number such as "[ 01 ]", and no longer says that a card whose name
  holds its heading breaks voice control.
- `a11y-link-text` leaves out links nobody reaches, the site's own name, and a
  "Download" that leads to the download page. An `aria-label` that only says
  "Read more" now counts.
- `a11y-identical-links-purpose` leaves out `javascript:` addresses, links in
  hidden parts, and addresses that differ only in `www.` or in the letter case
  of an email address.
- `a11y-table-headers` and `a11y-table-caption` tell a table that lays out the
  page, or a grid of pictures, from one that holds data.
- `a11y-aria-hidden-focusable` leaves a closed modal, popup or lightbox to a
  rendered check. An open one still fails.
- `a11y-video-captions` leaves out silent loops and recordings with a
  transcript on the page, and does not judge a player that names no file.
- `a11y-form-multiple-labels` no longer takes two fields that share an id for
  one field with two labels. `a11y-duplicate-id` warns instead of failing when
  only `aria-describedby` points at the ID and every copy has the same text.
- `a11y-skip-link` knows more wordings, does not measure a button that says it
  skips, and names a link that leads to the menu or comes after it.
- `a11y-landmark-regions` asks a sign-in, registration or lost-password page
  for `<main>` only. `a11y-iframe-title` asks no title of a frame with
  `display:none`, and tells an `<iframe>` that is an unescaped word of the
  text.
- `a11y-autocomplete` suggests `fax tel` for a fax number, and says which value
  fits a field for both.
- `a11y-autocomplete` accepts `username` on the email field of a sign-in form.
  `a11y-list-structure` accepts `<style>` and a `<slot>` in a list.
  `a11y-aria-required` follows `aria-owns`. `a11y-aria-valid` counts deprecated
  roles apart from invalid ones in its message.
- `a11y-presentation-role-conflict` leaves out elements in a hidden part.
  `a11y-main-landmark` and `a11y-landmark-regions` no longer count the copy
  that a streamed part of the page replaces.
- `a11y-touch-targets` measures the picture inside a link, not the line of text
  around it. `a11y-redundant-alt` no longer counts pictures a screen reader
  skips. `a11y-xml-lang-mismatch` sees no conflict between `en` and `en-US`.
  `a11y-valid-lang-element` says that a code such as `x-unicode` is for private
  use.
- The axe rules are not measured on the page a protection service shows in
  place of the site.

#### Mobile

- `mobile-interstitials` no longer reports a dialog that starts closed, a
  loading screen the page replaces, the box a page scrolls in, a consent window
  marked only by a `data-` attribute, or a window named a disclaimer that
  offers nothing and has no field.
- `mobile-horizontal-scroll` leaves out wide boxes that a parent clips or a
  table shrinks, and a page without a device-width viewport, which the viewport
  rules report.
- `mobile-font-size` takes 9pt for the 12 pixels it is, leaves out text a phone
  does not show, and lets an `!important` size in the page's own CSS win over a
  small inline one. `mobile-image-maps` leaves out a `<map>` without an area.

#### Images

- `images-dimensions` accepts an image in a clipped box whose size the page sets.
- `images-lazy-loading` and the rules about the first screen know an image that
  a script loads late by `data-lazy-src` and the like, without a class that says
  so. They no longer take an image for lazy when `src` already loads the file
  that `data-src` names, so some sites get a new warning.
- `images-lazy-loading` judges an image by the slot it is drawn in. A
  placeholder, a spinner and icons without a size no longer push the main image
  below the fold.
- `images-modern-format` does not name the format of a Shopify image from its
  address, or of an image nobody asked for where its host sent WebP or AVIF for
  all the others.
- `images-background-seo` does not count a background on an `<img>` or
  `<picture>`, a video player's cover, or a tiny or blurred copy of a picture.
  When every background stands outside the page's content, the rule warns at
  most.
- `images-alt-quality` accepts the site's own name as the alt text of its logo,
  a word the title repeats, and several product names that start alike. It now
  finds "Product image" and "Product 1 Image". `images-alt-length` lists the
  longest first, with their length.
- `images-alt-present` counts apart the fallback image inside a `<video>` and
  other images no browser draws. `images-figure-captions` leaves out a loading
  icon, a figure in a link with words of its own, and a hidden copy of a
  figure. With `--render` it reads the alt text a script fills in.
- `images-broken` asks an image that timed out once more, no longer cuts an
  address in `srcset` at a no-break space, and leaves out an `<img>` whose
  `src` a framework has yet to fill in. It does not pass a page while an image
  got no answer; neither do `images-size` and `links-redirect-chains`.
- `images-dimensions` sees the place that a parent's padding in percent holds
  for its one image. `images-responsive` knows `data-widths`.
- `images-filename-quality` reads `14923_mini.jpg` as a numbered name.
  `images-loaded-not-shown` does not count a `data:` image as downloaded, nor
  the largest painted image as never shown.

#### Performance

- `perf-dom-size` no longer counts scripts and styles among the children of the
  widest element.
- `perf-response-time` asks a page slower than 800 ms again before it says so,
  and once more when it is still slow. It and `technical-timeout` do not judge
  a slow page that could not be asked again when other pages show that the
  audit's own network was slow.
- `perf-download-weight` finds scripts and stylesheets over 2 MB, the most
  Googlebot reads of a file, without a render too.
- `perf-page-weight` uses the compressed size a page was sent in instead of an
  estimate, and names the form fields or embedded images that make a page
  heavy.
- `perf-lazy-above-fold` takes a large image above the H1 that loads at once
  for the hero, leaves out an image the page preloads, and does not score a
  lazy image drawn at 100px or less that is not the LCP element.
- `perf-font-loading` asks for `font-display` only of a font that is
  downloaded, and counts a preload in the `Link` header.
- `perf-css-file-size` counts only the stylesheets a screen loads.
  `perf-text-compression` asks for no compression of a response of 2 KB or
  less.
- `perf-asset-cache-policy` leaves out measuring requests such as `/collect`,
  lists the site's own files first, and is not measured when every file kept
  too briefly is one the CDN adds. `perf-private-static-cache` does not take
  Google tag scripts for static files. `perf-cache-policy` gives a page the
  same answer whether Vercel sent it from its cache or from the origin.
- `perf-image-encoding` does not judge the pictures of ad servers.
- `perf-legacy-javascript` does not call Angular's `polyfills` file legacy,
  whatever the application's root element is called.
  `perf-duplicate-js` does not take `jquery_browser.js` for a second jQuery.
  `perf-minify-js` reads no comment inside the page data of Next.js, Remix or
  SvelteKit, and `perf-js-file-size` calls that data by its name.
- `perf-video-for-animations` reads the real format in an address that ends in
  `.gif`, and leaves out placeholders.
- `perf-cls-unsized-image` does not blame a layout shift on an image too low to
  cause it. `perf-dom-size` does not name a hidden list as the widest element.
  `perf-lcp-hints` says when the address of the largest image stands in a style
  of the HTML.
- `perf-unused-css` and `perf-unused-js` give the unused share as measured.
  `perf-minify-css` and `perf-minify-js` say when a file is another domain's.

## [9.0.0] - 2026-12-30

Everything since 8.1.0, the last version on npm. A version 8.1.1 was tagged
in the repository on 2026-12-20 but never published to npm; its changes are
part of this release. Read [Upgrading from 8.1 to
9.0](docs/upgrading-to-9.md) before you move a CI job: the JSON report, the
LLM report, several defaults and many verdicts changed.

Two numbers below are data formats, not versions of the package. The **scoring
model** goes from 5 to 11, and the **JSON schema** from 4 to 10. Both moved in
steps during development; only the last step ships.

### Highlights

- **Two audits compared page by page** (`compare --from --to`), with the pages,
  facts, robots.txt lines and sitemap URLs that changed.
- **A list of every page of an audit** with filters and CSV export
  (`seomator pages`, the dashboard and the desktop app).
- **Page HTML is stored**, so `seomator diff` shows what changed on a page.
- **Crawls of thousands of pages finish**, are stored while they run, and
  continue after an interruption (`--resume`).
- **A crawl can cover a whole domain** (`--include-subdomains`, off by default)
  and audits the pages only the sitemap lists (on by default).
- **Fewer false alarms.** Findings from crawls of fifteen live sites were checked
  against the pages themselves, and thresholds against public sources.
- **20 new rules**, all but one advisory: 418 rules in all, none removed.
- **A render measures more**: which element is the LCP and why it is slow, what
  the largest layout shift moved, what the page downloaded, and how a phone
  displays it.

### Breaking changes

- **Passing results are counted, not listed, in the JSON report.**
  `categoryResults[].results` holds what failed, warned or was not measured, and
  the new `categoryResults[].rules` gives each rule's counts, passes included.
  Stored audits follow the same rule. Scores, counts and the other report
  formats are unchanged. `--include-passed`, or `[output] include_passed = true`,
  lists every pass again, as before. The JSON of a 460-page crawl went from 81 MB
  to 25 MB and its database from 77 MB to 12 MB. The library's `AuditResult` has
  the same shape: `new Auditor({ includePassed: true })` lists the passes. [What
  a script has to change](docs/upgrading-to-9.md#reading-the-json-report).
- **The LLM report starts each element on its own line**, so `grep`, `sed` and
  `head` read it. The content is the same. `--compact` prints it on one line, as
  before. The MCP tool `get_audit` returns the new layout.
- **New audits write no rows to the `audit_results` table.** SQL of your own
  that reads it finds nothing for them: read `audit_rules` and `audit_findings`.
  Rows of older audits are not touched.
- **`seomator crawl` stores one page per line**, in `.seomator/crawls/<id>.jsonl`.
  It wrote every page's HTML into one JSON document, which `analyze` could not
  read past about 1,300 heavy pages (V8's longest string). The file is now read
  one page at a time. Crawls stored as `.json` are still read by `analyze` and
  `db migrate`; 8.1.0 cannot read the new files. A file cut short or damaged is
  reported by name, and `analyze` with no id passes over it to the newest crawl
  it can read, saying so: it reads that crawl through once first, a line at a
  time, to find a damaged line before any output. The command no longer keeps a
  page that redirected to another host.
- **A gate on a rule that now needs a browser exits 1 without one.**
  `perf-lcp-hints`, `mobile-font-size`, `mobile-horizontal-scroll` and
  `a11y-touch-targets` guessed from the source and passed when they found nothing.
  Without the render that measures them they now judge only what the HTML and CSS
  prove and are otherwise not measured, and a `fail_ci`
  gate on a rule that could not look fails. In a crawl, the two mobile rules need
  `--render --phone-layout`. [What to
  do](docs/upgrading-to-9.md#gates-that-now-need-a-render).
- **Scores and gates move on sites that did not change.** Scores use scoring
  model 11; `compare` reads an 8.x audit (model 5) as measured differently, not
  as a regression. [Which gates change](docs/upgrading-to-9.md#what-can-change-a-ci-gate).
- **A crawl of a dead site fails.** `audit --crawl` and `crawl` exit 2 with code
  `http-error` when the start page answers 4xx or 5xx, itself or through a
  redirect, as `audit` without `--crawl` did. It scored the error page (86 on a
  small site answering 500), stored that and passed `--fail-under`. The dashboard,
  the desktop app and MCP end the run as failed with the same message.
  The same holds for a start page with an empty body or one that is not HTML
  (code `non-html`): no score, no report, and nothing is stored. No option scores it
  anyway.
  [What to do](docs/upgrading-to-9.md#what-can-break-a-script).
- **A port is part of a site's identity.** `localhost:3000` and `localhost:4000`
  are two sites in the history, trends, `compare`, `--resume` and the dashboard, and
  a crawl no longer follows links to another port of its host, which count as
  external, unless `--hosts` or `--include-subdomains` covers the host. Default ports
  are left out, so ordinary sites keep their name. Audits
  already stored with a port are renamed from their start URL when the database is
  opened, and 8.1.0 then [no longer finds them](docs/upgrading-to-9.md#rolling-back)
  under the bare host. In 9.0 a bare host still finds its audits when they are all of
  one port, and is refused, naming the ports, when they are not.
- **`compare --rule` refuses a rule that does not exist** and
  **`config <key> <value>` a value no audit would accept**, both with exit 2.
- **A start URL that carries `user:password@` is refused** before any request,
  with the error code `credentials-in-url` (see "No credentials in output"
  below).

### Added

#### Proxies and CI gates

- **Audits go through the proxy your environment names.** `HTTPS_PROXY`,
  `HTTP_PROXY` and `NO_PROXY` were read by the update check alone, so behind a
  corporate proxy an audit failed on its first request. Pages, robots.txt,
  sitemaps, link and image checks, the certificate reading and browser renders
  now follow them, in the CLI, the dashboard, the MCP server and the desktop app.
  This machine is always asked directly. The proxy resolves names, so the
  private-address check refuses only addresses written as numbers there. A proxy
  that is down or refuses is named in the error. `ALL_PROXY` stands in for
  whichever of the two is not set, as in curl, and `NO_PROXY` takes ranges such
  as `10.0.0.0/8` and `fd00::/8` for hosts written as addresses. Without the
  variables nothing changes. [What follows the proxy and what does not](docs/configuration.md#proxy).
- **`[ci] unmeasured = "ignore"`** lets a `fail_ci` rule that took no reading
  pass, named on stderr and in `gate.skipped`. The default, `"fail"`, exits 1 as
  before. The `Exit 1:` line now says how to choose, and names `--render` for
  every rule that needs one.
- **`SEOMATOR_DEBUG=1`** prints the stack trace of an unexpected error.

#### Comparing audits

- **`compare` goes page by page, for any two audits.** `seomator compare
  --from <id> --to <id>`, or the **Before** and **After** menus in the dashboard
  and the desktop app. It lists each page whose title, description, H1,
  canonical, indexability, status code, redirect target, sitemap listing, word
  count or measured numbers changed, with both values; pages that are new, gone
  or not crawled this time; the changed lines of robots.txt and the sitemap URLs
  added and removed. `--changed <kinds>`, `--rule <id>` and `--limit <n>` narrow
  the list, `--page <url>` gives one page in full, and `--fail-on-new-issues`
  exits 1 when an issue appeared on any page. An interrupted audit is refused
  unless you pass `--allow-partial`. `--json` gains `notices`, `changes` and
  `pages`; the dashboard API gains `compare/changes`, `compare/pages` and
  `compare/page`.
- **Issues are compared by the pages that have them**, not only by a rule's
  worst page, so one that spreads from 5 pages to 500 shows. An issue counts as
  resolved only when its page was crawled again and passes: a page that is gone,
  not crawled or not measured is listed as that, and no longer shown as
  "Improved" or "fixed".
- **A finding about the site is listed once, and changes no page.** The 31 rules
  about robots.txt, the sitemaps, the certificate and the like give every page the same
  answer, so one URL that redirects in the sitemap put an issue on every page and
  called all of them changed. `compare` and the compare page now have **Site
  findings**: what appeared, was resolved or is still there, with the message and
  the URLs it names. Such a finding no longer puts a page in **Pages that
  changed**, its counts or its CSV, or among the changes of one page. It is stored,
  counted and scored per page as before, and `--fail-on-new-issues` and
  `--fail-on-regression` still fail for it. In JSON it is `changes.siteFindings`,
  and `site: true` marks these rules in `changes.issues` and in a page's `issues`.
  The CSV files gain a last column each. Audits already stored compare the same way.
- **The dashboard says when two audits are not alike**: different settings or
  page limits, an interrupted audit, or one stored before page data was kept.
- **Score histories and comparisons say when the scoring model changed.** A
  new scoring model moves scores and verdicts without the site changing.
  `seomator compare --trend` prints a line where the model changes, naming
  both versions ("scoring model 4 → 5"), and shows no delta across it; with
  `--json` each point carries `scoringVersion` and `scoringModelChanges` lists
  where it changes. In the dashboard and the desktop app the trend line breaks
  at each change, under a dashed rule naming both models; the compare page
  says "Different scoring models" with both versions and greys out the score
  and category deltas, as does the audit page's "Since" line. The History
  Site menu says "scoring model changed" in place of ▲ or ▼. An audit stored
  before the model was recorded, before 7.0.0 (before 5.0.0 for `analyze`),
  reads "not recorded", never a guessed number. The trend API
  (`/api/domains/:domain/trend`, `getTrend()`) adds `scoringVersion` per
  point; the compare API and the domain summaries (`/api/domains`,
  `listDomains()`) add `scoringVersions` and `scoringModelChanged`.

#### Pages of an audit

- **A list of every page of an audit**, in the dashboard, the desktop app and
  the new `seomator pages [audit id or site]`. Filter by any stored fact or
  number, or by the pages a check fails or warns on; start from a ready-made
  view (non-indexable, redirects, not in sitemap, thin content, duplicate titles
  and more); choose the columns; sort by any of them. **Export**, or `--format
  csv`, writes every matching page: UTF-8 that Excel reads as it is, with commas,
  semicolons or tabs, and no text a spreadsheet would run as a formula. The
  filters are in the address, and each issue in a crawl's report links to its
  pages. New routes: `/api/page-fields`, `/api/audits/:id/pages`,
  `pages/overview`, `pages.csv` and `page`.
- **Issues by folder**: `seomator folders`, the web API, the desktop app's API
  and the MCP tool `get_issues_by_folder` give, for each host and URL folder, its
  pages, the pages with an issue and the checks on the most of them, for all
  checks or one. The page list has a filter for it: `folder=/blog`. In the
  dashboard and the desktop app, **By folder** is a table that opens folder by
  folder, and **Where is this?** under a fix leads to it.
- **The history of an issue**: `seomator compare <site> --trend --rule <id>`
  shows on how many pages a check had an issue in each audit, and `--trend
  --issues` every check at once. It marks interrupted audits, changed settings
  and pages an audit did not check. Also in both APIs and as the MCP tool
  `get_issue_history`. `--trend` alone still shows the score. In a report, each
  fix and check has a line of its last 10 audits; it opens a chart that leaves a
  gap where an audit took no reading and marks interrupted ones.
- **Duplicate pages as groups**: `seomator duplicates`, both APIs and the MCP
  tool `get_duplicate_groups` list pages with the same or similar content, title,
  description or H1 together, and say which groups a canonical already settles.
  A URL that redirects is not counted as a duplicate of its target. **Duplicates**
  in the dashboard and the desktop app filters them by kind and state and opens
  each to its pages. New downloads: `folders.csv`, `history.csv` and
  `duplicates.csv`.
- **One page in full**: its status, redirects, indexability, robots.txt and
  sitemap state, every number beside its limit, every issue, and the same page
  in the site's other audits. What an audit did not store is said.
- **A page opens in a panel beside the list**, in the dashboard and the desktop
  app, from the page list and from a comparison. Its sections: overview, issues,
  changes, links in and out, images, structured data, measurements, source and
  history, each with its count. **Next page** goes through the list in its order
  and filters; the panel can take the whole window; the address opens the same
  view, and addresses of the earlier page screens lead to it. New routes:
  `pages/place`, `page/contents` and `links.csv` under `/api/audits/:id`.
- **Long lists go to any page by its number**, with Enter or by leaving the field,
  and the page list can write every address out in full (**Whole addresses**). Where
  there is little room, Previous and Next are arrows.
- **Which pages link to a page, and what a page links to.** An audit now keeps
  every link of every page: linking page and its status, anchor text, nofollow,
  sponsored and ugc, whether it is text, an image, a canonical or a redirect, and
  what the linked URL answered. The new `seomator links <url>` lists links to a
  page, `--out` those on it, and `seomator links <site> --broken` each broken URL
  with the pages that carry it, as a table, JSON, CSV or TSV. Also over
  `/api/audits/:id/links` and `links/broken`, in the desktop app's API, as the MCP
  tool `get_links`, and as `listAuditLinks()` and `listBrokenLinks()`. Audits
  stored by an older version say they have no link list.
  - **One meaning for "links in" everywhere**: `<a>` links on other pages, and the
    pages that carry them, each once. The page list's `inlinks` is that number of
    pages. Canonicals, redirects, links through a redirecting URL, links read
    twice and links to the page itself are counted apart, each under its own name.
    The checks count the same way: `links-inbound-*`, `links-chrome-inbound`,
    `crawl-isolated-url` and `crawl-pagination-isolated` counted a link again for
    every URL that redirects to the linking page, and `links-inbound-low-quality`
    could warn on a page because of such a copy. `links-orphan-pages` and
    `links-weak-inbound` also judge links through a redirecting URL, and give
    their number as `throughRedirects`. On a site with redirects these numbers are
    lower than an earlier version gave; an audit whose stored `inlinks` still count
    the old way says so.
  - `seomator links <URL of another site>` finds the audits that link to it.
    `--audit` takes a site as well as an audit id.
  - A page can be named without its scheme (`seomator links localhost:3000/a`),
    and is found under either. A port with no audit names the ports that have one.

#### Stored HTML

- **Each audited page's HTML is stored**, compressed, in `html.db` beside
  `audits.db`: the last 5 crawls of a site and at most 1 GB in all. Past either
  limit the oldest HTML goes and its audit stays. A page that did not change is
  stored once. The new `[storage]` section sets it (`save_html`,
  `save_rendered_html`, `html_crawls_per_site`, `html_max_mb`);
  `--no-save-html` or `save_html = false` turns it off.
- **`seomator diff <url> [before] [after]`** shows what changed on one page
  between two stored audits: the text a visitor reads, or the source with
  `--html`, or the browser-rendered DOM with `--rendered`. Differences a build
  makes by itself (hashed file names, nonces, build ids, the class names
  styled-components generates) are left out and
  counted; `--raw` shows them. `--json` gives the two sides as data. `--rich`
  marks headings, lists, links and image texts, and shows a link target or a
  heading level that changed under the same words; without it such blocks are
  counted.
- **`seomator db html <audit> [url]`** lists the pages whose HTML an audit has,
  or prints one page's.
- **Stored HTML and page changes, side by side.** Read a page's stored HTML or
  its text, with a search, and put it beside any other crawl of the page:
  removed in red, added in green, each with its sign, and the changed words
  marked. It says when only a link's target or a heading's level changed. Next
  and previous change (`n`, `p`), a strip that shows where on the page they are,
  and a search that also finds folded lines. Build noise is left out with its
  count and a way to show it. A page of 1 MB opens at once. In the dashboard and
  the desktop app, from a page or a comparison. New route: `/api/audits/:id/html/lines`; `html/diff` takes
  `from` and `rows`, and its hunks have `from`. It also gives every change's place
  on the page (`changes`, `totals`) and the words added and removed, and with
  `rich=1` each block's kind, its links and its changed words as runs to draw;
  `whole=1` gives every row, unfolded and uncut.

#### Large and interrupted crawls

- **A crawl can cover more than one host.** `crawler.include_subdomains`
  (`--include-subdomains`) crawls every host under the start URL's domain that
  the pages lead to; `crawler.hosts` (`--hosts`) names hosts, `*.example.com`
  included; `crawler.exclude_hosts` (`--exclude-hosts`) leaves some out. Each
  host has its own robots.txt, `Crawl-delay`, delay between requests and
  sitemaps, so a slow host does not hold up the others and none is asked faster
  than before. `max_pages` stays the total, and `crawler.max_pages_per_host`
  (`--max-pages-per-host`) caps one host's share. Links between covered hosts
  count as internal. The report names each host with its pages
  (`coverage.hosts`), and `seomator pages`, its CSV export and the dashboard's
  page list have a `host` column and filter. On `audit`, `serve --audit`, the
  MCP `audit_url` tool, the run form of the dashboard and the desktop app. Off by
  default: a crawl stays on its start host.
- **`crawler.crawl_sitemap_urls`** (default `true`), **`--no-crawl-sitemap-urls`**,
  `crawlSitemapUrls` over MCP and the dashboard run API: `false` only checks the
  status of the sitemap URLs no link led to (see "How a crawl reads a site").
- **A crawl is stored while it runs.** Its audit exists from the start, and
  pages are written to `audits.db` as they are scored. A crawl that is
  cancelled or killed stays as an audit marked `interrupted`, with the scores
  of the pages it had: `seomator report <id>` opens it, `report --list` shows
  it, and comparisons, trends and history lists leave it out. One cut short
  before its first page says "No pages were audited" and has no score and no
  grade (`overallScore: null`, `noPages: true`). `--no-save` still writes nothing.
- **`seomator audit <url> --crawl --resume`** continues the last interrupted
  crawl of that URL with the settings it started with, and does not fetch
  again the pages it had. The flag used to be accepted and ignored. It takes up
  crawls of the dashboard, the desktop app and MCP too, and an interrupted audit
  has a **Resume** button in the first two. New route:
  `POST /api/audits/:id/resume`; an interrupted audit's detail has `resume`.
- **`audits.db` keeps what a crawl knows about each page and the site**:
  `audit_pages` (status, redirects, indexability and why, title, description,
  H1, canonical, words, links, content hashes, whether a sitemap lists it),
  `audit_findings`, `audit_rules`, and `audit_site` (robots.txt and every
  sitemap URL). `AuditsDatabase` reads them with `listPages`, `getPage`,
  `getPageByUrl`, `getPageFindings`, `getSiteFiles`, `getRulePageChanges` and
  `getPageFactChanges`. See [Storage
  Architecture](docs/STORAGE-ARCHITECTURE.md).
- **A crawl stops starting pages near the heap limit.** Once V8's old
  generation, as its last full collection left it (garbage does not count),
  with 0.1 MB kept for each page fetched (what the end of a run adds),
  passes 85% of the old generation's limit
  (`--max-old-space-size`), the crawl requests no new page, scores what it
  fetched and ends completed with gaps; the queued pages count as not
  fetched. `extras.crawl.stoppedByMemory` records it beside
  `stoppedByDeadline`, `audit` and `crawl` print a notice (lower `max_pages`,
  or give Node more memory with `NODE_OPTIONS=--max-old-space-size=8192`),
  the dashboard and desktop app say it under Site, and the MCP run summary
  gives `coverage.stoppedByMemory` (and `stoppedByDeadline`).
- **`extras.crawl.phases`**: the time and the HTTP requests each part of a
  crawl took: `crawl` (pages, robots.txt, sitemaps, link-form and sitemap URL
  checks), `ownLinkChecks`, `externalChecks`, `imageChecks` and `scoring`, plus
  `pageRules`, the time inside `crawl` spent on rules that read one page.
  `--verbose` prints them on one line. The link and image checks run side by
  side, so their times overlap; `imageChecks` counts the requests made during the
  crawl too, and its time is what was left after it. `crawl` includes the start URL's redirect trace.
  A request that followed redirects counts once, and a browser render's own
  requests are not counted.
- **A crawl says what its page limit went to.** Redirects and error pages use
  `max_pages`, and a crawl that stopped at the limit said nothing about the
  URLs it had found and left. The coverage line now has both (`Of 5,010 URLs:
  5,000 pages, 5 redirected to a page, 5 answered 4xx or 5xx`, `Page limit:
  stopped at 5,000 URLs (max_pages); 510 more found and not crawled`), and so
  do JSON (`coverage.redirected`, `errorResponses`, `pageLimit`), the
  dashboard and MCP. What `max_pages` counts has not changed.
- **`coverage.offHost` and `coverage.offHostSample`**: linked URLs of the site
  that redirect to another host, with the first 50 in crawl order, in the
  JSON, the coverage line (`Off-site redirects: 2 linked URLs not scored`),
  the stored audit, the dashboard and MCP.
- **Coverage notes for a crawl** in the JSON, the coverage line, the
  dashboard and MCP: `coverage.loops` (URLs that redirect in a loop),
  `coverage.robotsBlocked` with the first 50 in `robotsBlockedSample` (links
  robots.txt kept the crawl from), `coverage.robotsTxtProblem` (a robots.txt
  that could not be read) and `coverage.finalUrls` (where each page was
  served from). The coverage line names them even when every page was
  measured. Stored audits keep them.
- **`coverage.sitemapProblems`** names the sitemaps that gave no answer, a 429 or a
  5xx, on every crawled host, since pages only they list are missing from the crawl.
  The coverage line, the dashboard and MCP say so, and the sitemap checks are not
  measured for that reason; they said "No sitemap was found". A sitemap or a robots.txt
  that gives no answer is asked for once more first.
- **A page that gives no answer is asked for once more** in a crawl, a second later,
  while its host answers other pages. One connection that timed out left the page out,
  and the pages only it links to looked like orphans. `i18n-hreflang-to-broken` and
  `crawl-hreflang-reciprocity` no longer warn about a target the crawl could not load.
- **`coverage.formChecks` and `coverage.formChecksEligible`**: how many other
  forms pages linked an audited page in (`/a` beside the `/a/` fetched), and
  how many of them were checked. The coverage line says `Link forms: checked
  23 of 31`.
- **`crawler.check_sitemap_urls`** (default `true`), **`--no-check-sitemap-urls`**
  on `audit` and `serve --audit`, `checkSitemapUrls` on the MCP `audit_url`
  tool and the dashboard run API: turn off a crawl's checks of sitemap URLs
  it did not reach. `run.checkSitemapUrls` records the choice on crawls, and
  `compare` reads two crawls that differ in it as measured differently.
  `coverage.sitemapEligible`, `sitemapChecked`, `sitemapCap` and
  `sitemapNotChecked` say how many there were and how many were checked; the
  coverage line says `Sitemap: checked 10 of 2,340 URLs the crawl did not
  reach (limit: max_pages)`, and `audit` warns when the time limit left some.
- **Progress while a crawl checks link forms and sitemap URLs.** Both sets of
  checks run after the pages and can take minutes under a `Crawl-delay`. The
  progress bar now counts them (`checking sitemap URLs: 12 of 120`);
  `--verbose` without a bar prints a line when each starts and ends. The
  dashboard and desktop app say the same while the bar stands still, MCP
  `audit_status` gives `progress.checks` (`kind`, `checked`, `total`) while
  they run, and the library takes an `onStatusChecks` callback.
- **Error codes `redirect-loop` and `too-many-redirects`** for a start URL
  that never reaches a page, with the cycle in the message and the hint "Fix
  the redirect on the server, then rerun, or audit the URL the page should
  land on." Exit 2 on the CLI, `state: "failed"` over MCP.

#### What a render measures

- **A render reads LCP and layout shifts inside the page.** One collector,
  installed before the page loads, describes the LCP element while it is in
  the page (tag, `loading`, `fetchpriority`, the image it loaded), splits LCP
  into time to first byte, load delay, load time and render delay (not when
  the browser gave no timing for the LCP image), and records what the
  largest layout shift moved and when each image loaded.
  `cwv-lcp` details carry the element, its resource and the four parts;
  `cwv-cls` details name the element the largest shift moved, and both name
  the element in a warning or failure message; their verdicts are unchanged. The
  desktop app installs the same collector in its hidden window.
- **A render counts the requests it makes.** The browser's own network
  layer reports each request's transfer size (headers included), its size
  once decoded and the protocol it arrived over, counted as the bytes stream
  in, so no file is held in memory. The totals by resource type cover every
  request of the page and the frames on its site, also past the 500 rows
  kept per page, and each kept row carries its sizes and protocol. Requests
  made inside a frame from another site or by a web worker are not counted,
  and their rows carry no sizes. CLI, web dashboard, MCP and
  desktop app.
- **`extras.resources`** in the JSON and the stored audit: the run's
  totals by resource type, each page's totals, and the files a resource rule
  would report (listed once with the number of pages that load them), within
  900 KB. What did not fit is counted in `dropped`. The LLM report and MCP
  `get_audit` show it as a `<resources>` block, and the MCP run summary
  gives the totals.
- **Phone-layout measurements in the mobile render.** A single-page
  `--render --mobile` audit measures the displayed font size of a sample of
  text, the page's width against the phone's viewport, and the size and
  spacing of tap targets; `mobile-font-size`, `mobile-horizontal-scroll` and
  `a11y-touch-targets` read them instead of guessing from the source.
- **The same measurements in a crawl: `crawler.phone_layout`, `--phone-layout`**
  (off by default), with `--crawl --render`. After its other readings, each
  rendered page is laid out again at a phone's width in the same tab, without a
  second load: 34 ms a page on a 20-page local crawl (11.98 s to 12.66 s, average
  of three runs each). It does not fetch the page as a phone, so a site that
  serves phones other HTML still needs `--mobile`, and the `mobile-parity-*`
  rules are not measured. CLI, web dashboard, MCP and desktop app.
- **The grouped axe rules show rendered violations an HTML check also
  covers.** With a render, the 47 axe rules a SEOmator rule also answers from
  the HTML used to be dropped; their violations now show in the `a11y-axe-*`
  group for their area, with the elements and the HTML rule's id, as a
  warning at most.

#### New rules

All but `social-og-image-reachable` are advisory: reported in every format, never
scored.

- **`schema-article-missing`**: a blog post, news article, customer story or
  guide without Article, NewsArticle or BlogPosting markup.
- **`security-hsts-directives`**: an HSTS header without `includeSubDomains` or
  `preload`.
- **`perf-inline-css-size`**: the CSS in `<style>` elements, counted in bytes,
  warns over 50 KB and fails over 100 KB. It takes over the inline half of
  `perf-css-file-size`, which now counts external stylesheets only.
- **`perf-lcp-subparts`** (render): when LCP is 2.5s or more and one of its four
  sub-parts is over 500ms, it names the largest, so you know whether to work on
  the server, finding the image, downloading it or drawing it. It warns at most.
- **`perf-cls-unsized-image`** (render): when CLS is 0.1 or more, it warns if an
  image without width and height (or a CSS `aspect-ratio` or `height`), placed
  before what the largest shift moved, finished loading just before that shift.
  Moved text counts, named by the element that holds it. A banner pushing an
  image down does not make it fire. It warns at most.
- **`perf-download-weight`** (render): it warns when a page downloads over 4,000
  KiB in all, or when the page or one of its scripts or stylesheets is over 2 MB
  decoded, where Googlebot stops reading a file.
- **`perf-private-static-cache`** (render): it warns when the site's own
  stylesheets, scripts, images or fonts are sent with `Cache-Control: private`,
  which keeps them out of CDN and proxy caches. Other sites' files and responses
  that also say `no-store` are left out.
- **`perf-preconnect-unused`** (render): it warns when a preconnect hint names an
  origin the page never requests.
- **`social-tags-in-body`**: it names `og:*` and `twitter:*` tags written in
  `<body>`, where share previews do not read them. A tag written in `<head>`
  after something closed it early is not listed; `htmlval-invalid-head` reports
  that break.
- **`url-parameter-order`**: it names URLs the page and its links write with the
  same query parameters in more than one order, which search engines read as
  separate URLs.
- **`i18n-hreflang-region`**: hreflang regions that are not countries. `en-UK`,
  `en-EU` and `en-AA` are well-formed, so `i18n-hreflang` accepts them, but none
  names a country and Google skips the annotation. The message names the code
  meant (`en-GB` for `en-UK`) or says to drop the region (`en-EU`).
- **`crawl-hreflang-target-canonicalized`**: in a crawl, an hreflang target whose
  page names a different URL as canonical is listed with that canonical. Targets
  the crawl did not fetch are counted, not judged, and the details say why from
  the run's robots.txt reading (disallowed, another site, or not crawled). A
  target that redirects to another page is left to `i18n-hreflang-to-redirect`,
  and one that answered 4xx or 5xx or looped to the rules that report broken
  targets.
- **`crawl-sitemap-hreflang`**: hreflang in the XML sitemap. The sitemap reader
  now keeps each entry's `<xhtml:link rel="alternate">` alternates. For the
  audited page's own entry, the rule checks that each alternate has a valid code,
  a full URL, a `<url>` entry of its own, that this entry lists the page back,
  and that robots.txt does not disallow it. An alternate on another site is not
  expected in this site's sitemap. The scored hreflang rules still read only the
  HTML.
- **`core-preview-directives`**: the directives that shape a search result. It
  lists `max-image-preview`, `max-video-preview`, `notranslate`,
  `indexifembedded` and `data-nosnippet` as Google reads them for the page, and
  warns only on `max-image-preview:none`, which turns off image previews and
  keeps the page's images out of Discover's large cards.
- **`links-avoidable-redirect`**: internal links whose redirect only adds or drops
  a trailing slash, changes letter case, or moves from http to https. In a crawl
  it reads every link from what the crawl already asked of that exact URL, with
  no request of its own, and also names a redirect that only reorders the query:
  the hops `redirect-type` and `redirect-broken` leave out of a page's own chain
  are named on the pages that link that way. Other links are judged among the
  ones `links-redirect-chains` samples, sharing its requests.
- **`links-malformed-href`**: hrefs that parse but lead somewhere else:
  `www.example.com` with no `https://`, `http//`, `https:/` and other wrong slash
  counts, and backslashes before the query or fragment. The message shows where
  the first one really leads.
- **`links-external-redirect`**: external links that redirect. It reads the run's
  one check of each external target and lists the links whose address redirects,
  with the URL each ends at; the message names the first. Answers from the link
  cache carry that URL too. A page where nothing redirects, but a link gave no
  answer or was past the budget, is not measured.
- **`images-loaded-not-shown`** (render): images downloaded but not shown. The
  render's image-sizing probe now also counts images that finished loading but
  are hidden or have no size on screen (closed tabs, later carousel slides),
  leaving out tracking pixels. The listed ones carry the bytes the render's
  network ledger counted for them; `data:` images are counted but not listed.

- **`links-unreachable-pages`**: in a crawl, pages that link only to one another,
  so that no click path leads to them from the start page. Each has inbound links,
  so `links-orphan-pages` passes it. Usually it is a language version that only
  hreflang names. On four sites it named 157 pages, and none of the 7,052 pages
  that can be reached holds a link to one of them.
- **`schema-main-entity-page`**: `mainEntityOfPage` that names another address
  than the page and its canonical. On four sites 1,134 pages state one: it named
  the 110 whose template leaves out the language folder, and no other.

#### Findings that are everywhere

- **Reports say when a finding is on every page checked, or is one finding for the
  whole site, or one per host.** A missing header read as "1,202 pages" of work, where one server
  setting is missing. The note stands beside the page count in the console, HTML,
  Markdown and LLM reports (`everywhere="every-page"`, `"site"` or `"host"`) and in the fix
  queue. Counts, scores and the JSON report are unchanged.

#### JSON reports of any size

- **`--format ndjson`** (also `[output] format`) writes the JSON report as one
  record a line: `audit`, `category`, `extra`, `page`, `result`, and a last
  `end` record that says the report is whole. The JSON of a crawl of thousands
  of pages can pass 512 MB, the longest string Node.js holds, and then
  `JSON.parse` cannot read it; a line at a time has no such limit.
- **`--json-compact`** (`[output] json_compact`) writes `--format json` without
  indentation, about a third smaller. The default output is unchanged.
- **Stored JSON files past that length are read.** Legacy reports, `.json`
  crawls and `db migrate` read files of up to 2 GB; a larger one is refused with
  a message that names `--format ndjson`.

#### Gates, reasons and MCP

- **A not-measured reason for readings a run did not ask for:
  `not-requested`.** It means nothing to find in this run, like
  `not-applicable`. `perf-http2` uses it without `--render`.
- **`gate.skipped`** in the JSON (always present, usually empty) lists each
  `fail_ci` rule that passed only because the run did not ask for its reading,
  and `audit` and `analyze` print it on stderr:
  `fail_ci rule perf-http2 not evaluated: this run did not render; add --render`.
- **MCP `get_findings` marks advisory findings** with `advisory: true|false`
  on every finding, and adds a `hint` to a finding that needs a render: run
  again with `render: true`. The stored message is unchanged.

#### Stored audits and the command line

- **`analyze --min-coverage <pct>`**, and `[ci] min_coverage` for `analyze`: exit 1
  when the crawl measured too few of its pages. `crawl` stores how many pages
  stayed rate-limited and how many it never fetched, and `analyze` counts them.
- **`crawl --ignore-crawl-delay`**, as on `audit`. A crawl that a site's
  `Crawl-delay` slows down now says how long it may take.
- **The console, HTML and Markdown reports say why checks were not measured**,
  counted by reason with what to do about each. Markdown now names those checks;
  it only counted them.
- **`seomator db prune --older-than <age> --keep-latest <n>`** deletes stored audits
  and their page HTML, by age, by number for each domain, or both. It lists them
  and asks first (`--dry-run` only lists, `--yes` does not ask), and never deletes an
  audit that is running or can be resumed. Nothing runs it for you.
- **Every error code is on one page**: [docs/errors.md](docs/errors.md), for the
  command line, the dashboard's API and MCP, with what to do about each.
- **`seomator crawl <url> --resume`** continues a crawl that was cancelled, failed or
  was killed, without fetching its pages again. It said it had no effect. Ctrl-C now
  exits 130 and names the command that goes on.

#### The dashboard and the desktop app

- **How many pages a check fails on, and how many it only warns on.** A rule's
  summary carries `warnedPages` beside `failedPages`, and the fix queue shows both
  where a check did both. The priority of a finding (`priority`, which breaks ties
  of score points and orders the terminal and stored reports) counts a page that
  warned as a warning: a rule that failed one page and warned on 999 ranked as if
  all 1,000 failed. No score changes.
- **A crawl that waits says so.** While a host that rate-limited the crawl is
  waited for, the run view names it and counts down to the next try. Under a
  robots.txt `Crawl-delay` it says how often a page can come, how long the whole
  crawl may take, and **Restart without the delay** starts it again on a site of
  your own. The run state of the API carries both, as `waiting` and `crawlDelay`.
- **New audit audits the whole site by default**, up to 10,000 pages and
  for six hours at most (a day can be asked for). **Whole site**
  and **This page only** stand under the address, with what will run beside them; it
  was one page, and ten once a crawl was ticked. A one-page default the form had
  remembered gives way once, other remembered options stay, and **Run again** of a
  one-page audit stays one page. `seomator audit`, `seomator.toml`, MCP and the HTTP
  API keep their defaults.
- **The New audit form is short again.** Every setting that is not needed each time
  is under one closed row, **More settings**, which names what was changed; the
  browser render is named at its own option. The
  column at the right is gone: the project's settings file and the same run as a
  command open from **⋯** in the toolbar, and a settings file in use is named under
  the address. With rendering on, the form says
  how long it takes for that many pages. The command it prints now includes the
  time limit its crawls have.
- **A crawl its page limit stopped offers to crawl more**, from the audit's page.
- **The run screen answers while a large crawl is scored.** The dashboard and the
  desktop app were sent the run's state after every rule on every page; they now get
  the latest ten times a second, and the start, the end and each phase at once. The
  scoring also lets the app answer between two categories of a page: it held a window
  for a minute and a half after 10,000 pages.
- **The HTML report prints as a document.** The first page names the site, the
  pages and the date, which were missing on paper. Bars and shapes are drawn,
  every finding has its fix and its first pages open, a finding is not cut
  by the end of a page, and a dark report prints in light colours.
- **The tabs over All checks show one number each**, the checks they list. On a
  crawl one sentence under them says the rest: "8 checks fail and 20 warn, 147
  times in total across 6 pages." It follows a search, as the tabs do.
- **A new scoring model is told of on the report**, once: a score that moved
  because the model did is where the question comes up. **Got it** puts it away.
- **The report's sections and a new audit are reachable with the keyboard.** Links
  under the site's name lead to each section, and `/` puts the cursor in the
  address of a new audit from any screen.
- **The dashboard says when a newer version is out**, or when the one that runs was withdrawn, with the command for it: in the header, from what the daily update check stored (`GET /api/update-status`). Opening the dashboard asks nobody.
- **Runs started in the dashboard or the desktop app read the project's `seomator.toml`**: rule filters, `[rules.override]`, `[rule_options]`, `[external_links]`, `[[custom.*]]` and `[crawler]`, where they read `[storage]` only. `seomator serve` finds the file the way `audit` does, or takes `--config <file>`; the desktop app has **Choose a seomator.toml…** in its form. The form names the file and what it sets, a mistake in it refuses the run, and no key loosens the private-address policy or the limits of a run. With no file and nothing set, runs are as before.
- **An audit keeps which configuration it used**, by name with a fingerprint of each value (`run.config`). The audit page names it, and **Run again** says which settings of the audit the new run will not apply.
- **The fix queue says what `[rules.override]` did**: a fix it moved says so, and what it hides is listed under the queue in "Ignored by config".

#### For contributors

- `npm run check:docs` also checks that relative links and their headings exist, and
  that every flag the docs name is one the built CLI takes
  (`scripts/check-doc-refs.mjs`).
- **Recorded runs and a verdict diff** (contributors) for checking that a
  change moves only the verdicts it means to: record a site's responses once,
  replay them through two builds with no network, and compare the two
  reports with `scripts/verdict-diff.mjs`. Its header has the steps;
  `src/net/replay.ts` explains the recordings. Rendered runs replay too; the
  diff then leaves out the rules a played-back render cannot judge (timing,
  protocol, transfer and `content-length` sizes, file redirects) and says
  which.

### Changed

- **Messages count in plain English**: "1 page" and "3 images have" instead of
  "1 page(s)" and "3 image(s) have". A script that matches message text needs the
  new wording; rule ids and `details` are the same. Comparing with an audit stored
  before the change does not report the wording as a difference.
#### Defaults and limits

- **`-m, --max-pages` on `audit` and `crawl` accepts 1 to 10,000**, the same
  range as `crawler.max_pages` in `seomator.toml`. The flag stopped at 1,000,
  so a crawl the config file allowed could not be asked for on the command
  line. `serve --audit`, the dashboard, the desktop app and the MCP server take the
  same range now. Their runs share one process that stays open: a crawl that comes
  near its memory limit stops asking for pages, scores what it has and says so.
- **Page HTML is stored by default** (see "Stored HTML" above).
- **A crawl audits the pages only the sitemap lists, by default**
  (`crawl_sitemap_urls`, below), and checks the status of those it has no page
  slot for (`check_sitemap_urls`, below). Scores of sites with such pages can move.
- **New keys that change nothing until they are set**: `include_subdomains`,
  `hosts`, `exclude_hosts`, `max_pages_per_host` and `phone_layout` under
  `[crawler]`, `json_compact` under `[output]`.
- **Each page's render has a time limit**, `[crawler] render_timeout_ms`, 60 s by
  default (see Fixed).
- **`seomator init --preset blog`** no longer writes `min_length = 120,
  max_length = 160` for `core-description-length`; a `seomator.toml` that sets
  them keeps that range.

#### How a crawl reads a site

- **The User-Agent carries the release**: `SEOmatorBot/9.0 (+https://www.npmjs.com/package/@seomator/seo-audit)`.
  It said `SEOmatorBot/3.0` in every version. robots.txt groups for `SEOmatorBot`
  apply as before; a firewall rule that allows the whole old string needs the new
  one, or `[crawler] user_agent` set to the old.
- **A crawl starts where its start URL lands.** A start URL that redirects to
  the `www.` form of its name, or from `http` to `https`, moves the crawl
  there: its links, robots.txt, `Crawl-delay` and sitemap. The page it lands
  on is the start page in the checks between pages too, under the URL that
  served it: a canonical naming that URL is its own, links and hreflang
  alternates that name it reach it, its links pass link equity, and it takes
  part in the duplicate and sitemap comparisons. Reports still list it under
  the URL that was requested. Any other entry
  redirect keeps the crawl on the start host and warns on stderr, in the JSON
  `warnings` and in MCP `warnings`: `start URL redirected to <X>; the crawl
  stays on <Y>; audit <X> instead`. The MCP crawl estimate reads the landing
  origin's `Crawl-delay`, and takes at most 5 seconds: a 429 on robots.txt or
  a slow start page no longer holds up `audit_url`.
- **A page is judged under the URL that served it.** Self-canonical,
  hreflang self-reference and `og:url` checks compare against the final URL
  after redirects. So do the checks of the page's protocol, host or origin:
  `security-https`, `security-hsts`, `security-mixed-content`,
  `security-form-https`, `security-password-http`, `security-cookie-flags`,
  `security-ssl-expiry` and `security-ssl-protocol`, and `geo-markdown-page`,
  which asks for the page's own Markdown version. `technical-www-redirect`
  reads it too: a site that redirects its bare name to `www.` and names
  `www.` as canonical passes when the audit starts at the bare name, where
  it warned "Current page is non-www but canonical points to www".
  `crawl-hreflang-disallowed-target`
  asks robots.txt about the URL requested and the final URL, each where the
  site's robots.txt governs it, and counts hreflang annotations that name
  either. The files that belong to
  the whole site (`technical-sitemap-exists`, `technical-sitemap-valid`,
  `crawl-sitemap-domain`, `technical-404-page`, `geo-well-known`,
  `geo-agents-md`, `geo-markdown-response`, `geo-rsl-license`) are looked for
  on the run's site, the origin its robots.txt was read from: where a start
  URL lands on its `www.` or `https` form, and never the host of a page the
  crawl reached through a redirect to another host. Relative
  links, images, canonicals, hreflang and pagination URLs resolve against the
  final URL and the page's `<base href>`; links a `<base href>` on another
  origin resolves are external. A page that redirected to the `www.` form or
  bare name of the crawl's host counts its links to its own host as
  internal; the crawl still requests only its own host. `core-canonical-conflicting` and
  `core-canonical-header` resolve the canonical element that way and the
  `Link` header against the final URL, so a relative canonical on a
  redirected page no longer conflicts with a header naming the same URL.
  Rules about the URL itself (`url-*`) still read the URL that was requested.
- **robots.txt is read once per run**, from the origin the crawl settles on,
  and every reader shares that answer, within the run's `--timeout` (a
  single-page audit too). A 429 is retried honouring `Retry-After`, with the
  same waiting notice a rate-limited page gets; a 4xx other than 429 means
  no robots.txt. The checks that
  judge canonical, hreflang and sitemap targets read it as Googlebot does,
  for every target on the site's origin, crawled or not; they are not
  measured (`could-not-verify`) when robots.txt answered 5xx, kept answering
  429, timed out or could not be reached, and not applicable on `--staging`.
  `respect_robots = false` still reads the file for them.
- **A redirect loop inside a crawl is a finding**, scored by `redirect-loop`
  on the looping URL alone, instead of a page that failed to load.
  `links-redirect-chains` names links into a loop. Redirect chains are
  followed for at most 20 hops.
- **`url-tracking-params` and `url-parameters` read links as written**: a
  crawl drops tracking parameters and sorts the rest before it requests a
  URL, so both now also warn on the page's internal links that carry
  tracking parameters, a repeated parameter or a second `?`.
- **No credentials in output.** `user:password@` is removed from every URL in
  `details.pageUrl`, messages, coverage fields, the JSON report, the console,
  MCP replies and the database; query strings are kept. A start URL that
  carries them is refused before any request, with the error code
  `credentials-in-url` and a fixed message (`audit`, `crawl`, the dashboard,
  the desktop app and MCP).
- **A crawl requests the form a page linked.** A link to `/about/` is fetched
  as `/about/`, its query in the order written, without the fragment and the
  parameters `drop_query_prefixes` or `allow_query_params` remove. Pages are
  still told apart by the sorted, slash-less page key and audited once. When
  pages link one page as `/a` and `/a/`, the first form found is audited; if
  it ends on a 4xx or 5xx, no answer or a loop, the next linked form is
  fetched and audited instead when it answers 2xx. The other forms are each
  checked once (HEAD, GET when HEAD fails, first response only), at most
  `max_pages` checks a crawl, each request (the GET too) spaced by
  `delay_ms`, `per_host_delay_ms` and `Crawl-delay`. `links-broken-internal` and `links-redirect-chains` judge the
  form each page linked, so a broken `/b` beside a working `/b/` is reported
  in either discovery order. `redirect-type` and `redirect-broken` skip a
  redirect between two forms of one page, except the start URL's own (the
  form you gave). robots.txt is matched against the
  URL requested: `Disallow: /x/` keeps out `/x/`, not `/x`. Two forms that
  both answer 2xx with different content still depend on order: the first
  fetched is audited.
- **A redirect walk asks again with GET when HEAD fails.** Each hop of a
  link's redirect chain was a HEAD, so a server that refused HEAD (a 405, or
  a 404 to HEAD alone) ended the walk at that hop. Each hop is now the URL's
  first-response check, shared with the crawl's link-form and sitemap checks:
  HEAD, then GET when HEAD fails. `links-redirect-chains` can report more or
  longer chains on such servers, such as login links that redirect several
  times.
- **A crawl audits the pages only the sitemap lists.** Once no page found by a
  link is waiting, the slots left of `max_pages` go to the sitemap URLs no link
  led to: those on a crawled host, allowed by `include`, `exclude` and
  robots.txt, one from each child sitemap in turn. Each is fetched, rendered when
  the run renders, and scored like any page. It has no click depth, and stays an
  orphan: `links-orphan-pages` now fails on it, where a crawl never saw such a
  page before. `coverage.sitemapPages` counts them. Unlinked pages are often old
  ones, so the score can move: on a local site of 10 linked pages, 5 sound
  sitemap-only pages left it at 90, and 5 without a title, description or H1 took
  it to 87. `crawl_sitemap_urls = false` or `--no-crawl-sitemap-urls` only checks
  their status.
- **The coverage line says which hosts were left out.** A crawl that keeps to
  its start host names the other hosts of the domain its pages link to: `Not
  crawled (other hosts of this domain): support.example.com (962 pages link to
  it) and 4 more; include them with --include-subdomains`. In every report
  format, the dashboard, the desktop app and MCP; in JSON, `coverage.outOfScope`
  (the 20 most linked) and `outOfScopeHosts`. It is a note, not a gap.
- **A link with a mistyped scheme is not crawled.** `ttps://example.com/x` was
  queued as a page, failed to load, and made the crawl end
  `completed-with-gaps`. Only `http` and `https` URLs are requested now; the link
  is still reported by `links-invalid` and the other link rules.
- **A crawl checks the sitemap URLs it has no page slot for.** After the pages, `audit
  --crawl` asks each sitemap URL on the crawl's origin that it did not
  request, allowed by `include`, `exclude` and robots.txt, for its first
  response (HEAD, GET when HEAD fails), spaced like page requests: at most
  500, or `max_pages` when smaller, one URL from each child sitemap in turn.
  `crawl-sitemap-non-200` reads each sitemap URL exactly as listed, so a 404
  no page links to fails and a listed `/a` that redirects to the crawled
  `/a/` warns; a check that got no answer is not verified, never broken.
  When the time limit, or a host the crawl gave up on, stops the checks
  short and none found an error, the rule is not measured
  (`could-not-verify`), and says which; when no listed URL is one the
  crawl would request (all on another origin, or kept out by `exclude` or
  robots.txt), it is not measured (`not-applicable`), and a gate on it
  passes. `crawl-sitemap-non-canonical`
  also reports a checked URL whose 2xx answer names another canonical in its
  `Link` header. The checked URLs are not pages: they are not scored and
  stay orphans. A crawl with a time limit keeps part of it, at most half,
  for these and the link-form checks, and stops a check still under way at
  the limit (one waiting out a 429, say), which counts as not checked. Under
  a `Crawl-delay` or per-host delay, a page whose turn would start inside
  that share is left unfetched, so the delay cannot spend it. The
  `Crawl-delay` estimate (CLI notice, dashboard, MCP `crawl-too-slow`) counts
  both, and the CLI notice and dashboard name each: `It counts up to 10
  link-form checks and 10 sitemap URL checks after the pages`. A single-page
  audit checks none.
- **`crawl-noindex-in-sitemap` reads the sitemap URLs a crawl checked.** A
  sitemap URL the crawl did not reach, whose checked first answer was a 2xx
  with `X-Robots-Tag: noindex` or `none` for every crawler or for
  `googlebot`, fails the rule on every page of the crawl, since the URL has
  no page of its own; `crawl-sitemap-non-200` reports a listed 404 the same
  way. Only the header is read, as the page was not downloaded, and a
  noindex addressed to another crawler is not judged. When the time limit
  stops the checks short and nothing failed, the rule is not measured
  (`could-not-verify`); with the checks off, each page is judged alone, as
  before. `details.sitemapOnly` lists the URLs.
- **A crawl follows hreflang and rel=next/prev targets.** Same-host targets
  of `<link rel="alternate" hreflang>` and `<link rel="next">` / `rel="prev"`
  are recorded as discovered (`hreflang`, `pagination`) and crawled within
  `max_pages`, after every page found by a link at the same depth or above,
  whichever page answered first: a home page's 30 alternates no longer
  compete with its navigation for a 10-page crawl. URL patterns and
  robots.txt apply as to links. `crawl-pagination-isolated` and
  `crawl-isolated-url` now see series and locale pages no anchor links; the
  hreflang target rules judge the targets this brings in, and say how many
  of a page's targets were crawled (`targetsCrawled`);
  `crawl-pagination-isolated` gives `paginationTargets` (found, crawled).
- **A linked page that redirects to another host is not scored.** It was
  audited with the other site's content, and its links back to the crawled
  host were followed. It is now recorded as a redirect
  (`coverage.offHost`), not rendered, scored or read for links, and left
  out of `coverage.pages`, `attempted`, `measured` and `crawledPages`;
  `coverage.finalUrls` says where it landed. Cross-page rules read the URL
  as the redirect it is. It still uses one of the crawl's `max_pages`: the
  redirect shows where it lands only once it is requested. A redirect
  between the host's `www.` form and its bare name stays the site's page,
  as for the start URL.

#### Speed, memory and storage

- **Pages are scored while the crawl runs**, in the time it waits between
  requests, and their results are not held in memory. A crawl of
  450 pages of 200 KB at the default politeness took 103 s instead of 121 s,
  with 10 s of work after the last page instead of 27 s. A crawl without
  pauses between requests takes about as long as before.
- **`content-duplicate-near` keeps the 20 closest pages of a page and the
  number of the rest**, instead of every pair: 1,200 pages made from one
  template held 600,000 of them. Its findings are the same.
- **Every number measured on a page is kept, pass or not**: the Core Web
  Vitals, page weight, DOM size, title length, inline script size and over
  fifty more, under fixed names, in `audits.db` and in the JSON report's new
  `pageMetrics`. Two audits can be compared on them. The names are listed in
  [Storage Architecture](docs/STORAGE-ARCHITECTURE.md#page-metrics).
- **Scoring a crawl asks the site far less and takes a fraction of the time.**
  On a local site of 450 pages of 200 KB, scoring sent 103 requests instead of
  1,841, and took 28 s instead of 222 s with the default settings and 100 ms
  of server delay. What rules share is now worked out once:
  - `security-https-redirect` and `technical-www-redirect` ask the site once
    per crawl, at the start URL, and every page reads that answer; each page
    used to be asked again under every form of its URL. A missing page no longer
    gets a warning about its own 404: neither rule runs on an error page.
  - `geo-markdown-page` asks the 50 pages nearest the start page, a new
    `max_pages` option, and reports the rest as not measured.
  - A link that did not redirect when its status was checked is not asked
    again by the redirect rules.
  - Whole-document selections, visible text and main content are read once per
    page instead of once per rule; their results are the same.

  `technical-www-redirect` also passes a page without a canonical when `www.`
  and the bare name redirect to one host. It failed such a page before,
  because it read the status the redirect ended on. `security-https-redirect`
  asks with GET when a server refuses HEAD, instead of warning.
- **`db migrate` skips a report it already imported** and counts it, instead
  of listing an error.

### Rule changes

What each rule does now, against 8.1.0, grouped by category. Findings from a
crawl of four live sites, 100 pages each, were compared with the pages
themselves, and thresholds and severities with public sources (each rule's code
comment cites the page it follows); the verdicts below were wrong and changed.
"Render" marks what changes only on runs with `--render`.

**18 rules left the score.** They are reported as before, marked advisory, and a
`fail_ci` gate on one still trips when it fails:

- No search engine sets the limit or asks for the choice: `core-title-length`,
  `core-description-length`, `perf-js-file-size`, `content-text-html-ratio`,
  `content-title-same-as-h1`, `schema-entity-id`.
- One page cannot show the harm: `security-x-content-type-options`,
  `security-x-frame-options`, `security-external-links`.
- They repeat another scored rule: `core-canonical-header`,
  `url-http-https-duplicate`, `content-heading-hierarchy`.
- They only describe a page. Five of them were scored and could never warn or
  fail, so they added points for nothing: `core-canonical-loop`,
  `geo-noai-signals`, `eeat-ymyl-detection`, `eeat-trust-signals`,
  `redirect-resource`, `i18n-hreflang-x-default`.

`seomator explain`, the dashboard and the desktop app say of notes that will
never be scored that they are "never counted in the score", instead of "not
counted yet", which is the wording of a new check waiting to be promoted.

**Two defects count for more.** A page whose share image does not load, or is too
small, is charged for it: `social-og-image-reachable` is scored, at weight 5. It
moves the overall score by about one point when every page has the fault. A broken
internal link weighs as much as a broken image: `links-broken-internal` goes from
weight 1 to 15.

**One defect costs once.** The rule that scores a defect carries the finding; the
other is not measured and says "counted under" it:

- an unnamed or "click here" link (`links-anchor-text`, under `a11y-aria-labels`
  or `a11y-link-text`);
- JSON-LD that does not parse (`schema-type`, under `schema-valid`);
- no charset anywhere (`content-mime-type`, under `htmlval-missing-charset`);
- an http canonical beside a right `og:url` (`social-og-url-canonical`, under
  `core-canonical-http-mismatch`);
- only `<main>` missing or repeated (`a11y-landmark-regions`, under
  `a11y-main-landmark`);
- a development address (`links-https-downgrade`, `links-external-valid`, under
  `links-localhost`);
- a repeated H1 (`content-heading-unique`, under `core-h1-single`).

**One missing element is charged once.** `core-title-unique`,
`content-duplicate-description`, `core-h1-single`, `core-canonical-valid`,
`crawl-pagination-canonical`, `perf-brotli`, `security-trusted-types` and
`technical-robots-txt-valid` are not measured when the thing they judge is
absent; the rule for its presence keeps the charge. `core-canonical-present`
asks nothing of a noindex page.

**`<meta>` names are matched in any letter case.** The rules that read the
description, robots, viewport and share tags missed `<meta name="Description">`,
and so did the page snapshot and the duplicate checks.

#### Core

- **`core-title-length` counts words, not characters.** A title of one or two
  words warns (MDN's `<title>` guidance); there is no 30- or 60-character bound,
  because Google sets no length and cuts a title to the screen's width, which
  `content-title-pixel-width` estimates. Words are counted in any script,
  approximately: symbols are not words, and a one-character Japanese particle
  such as `の` is not counted. A missing or empty title is not measured
  (`not-applicable`): `core-title-present` fails it, so the length rule no longer
  fails it as well.
- **`core-description-length` has no minimum by default.** Google sets no length
  and its own good examples are 80 and 108 characters, so the 120-character floor
  is gone (`min_length` defaults to 0); over 160 still warns, as a hint. A
  missing or empty description is not measured: `core-description-present` fails
  it.
- **`core-canonical-external` can warn and fail.** It finds a canonical left on
  `localhost`, a private address or another name no search engine reaches (fail),
  or on the hosting platform's own address (warn), and is not measured without a
  canonical.
- **`core-canonical-loop`** is a note, "page is canonicalized to another URL",
  worst result warn. The id is unchanged; its name is "Canonicalized Page". Loops
  are `crawl-canonical-loop`'s finding.
- **`core-canonical-header`** is a note; the HTML/header canonical mismatch is
  scored once, by `core-canonical-conflicting`.
- **`core-canonical-conflicting`** resolves the HTML canonical and the Link
  header target against the page before comparing them, so `/page` and
  `https://example.com/page` no longer conflict.
- **`core-canonical-outside-head` and `content-meta-in-body`** judge a tag by
  where it was written. One written in `<head>` after an element that closes
  the head early is `htmlval-invalid-head`'s finding, so these two pass and
  note it instead of failing the same mistake again. A tag written in `<body>`
  is judged as before.
- **`core-canonical-present`, `core-robots-meta` and `i18n-hreflang`** add a note
  when their tag comes after the head was closed; the tag still counts.
- **`core-nosnippet`** passes `max-snippet:-1`, which means no limit; only
  `nosnippet` and `max-snippet:0` block a snippet.

#### Performance

- **Time to first byte has one source, web.dev: 800 ms or less is good, over
  1800 ms is poor.** `perf-response-time` used 500/1000 ms: it now passes up
  to 800 ms, warns to 1800 ms and fails past it, and says the time is one
  sample from the audit's network. When a render measured TTFB,
  `perf-response-time` is not measured (`not-applicable`) and `cwv-ttfb`
  scores it, so a slow server costs points once; a `fail_ci` gate on
  `perf-response-time` then passes, so gate `cwv-ttfb` on render runs.
  `cwv-ttfb` passes exactly 800 ms, and its weight drops from 15 to 7: it is
  not a Core Web Vital, and `cwv-lcp` already counts what it delays.
- **`perf-page-weight` judges the HTML as it is downloaded.** It held the
  uncompressed size to 100 and 300 KB, which every page of four real sites
  exceeded. The same limits now apply to the compressed size: what a render
  received, or the HTML gzipped by the audit. The uncompressed size is still in
  the message, the details and the stored page data, and `htmlval-size-limit`
  holds it to the 2 MB Googlebot reads. New page metric: `html_transfer_bytes`.
- **Inline JavaScript and CSS size are advisory hints.** No public source
  gives a limit for inline code, and the search harm of a heavy HTML file is
  `htmlval-size-limit`'s. `perf-js-file-size` is advisory. Inline CSS leaves
  `perf-css-file-size`, which now counts external stylesheets only (more
  than 3 warns, more than 6 fails) and is named "External Stylesheet Count";
  the new `perf-inline-css-size` reports inline CSS, counted in bytes rather than
  characters. A page with over 100 KB of inline CSS no longer fails a scored
  rule.
- **`perf-http2`** is not measured without `--render` (reason `not-requested`)
  instead of reading the `alt-svc` header; `seomator explain` (and `explain
  --json`, as `renderOptional`) says the rule is judged only with a render. With
  a render it judges the protocol the site's own static files arrived over: it
  warns when one origin serves 6 or more of them over HTTP/1.1, and passes
  otherwise, where it used to warn on any page without an `alt-svc` header.
- **`perf-lcp-hints`** (render) judges the LCP element the browser reported
  instead of guessing it from the markup. A lazy LCP image fails even when a
  script inserted it; an LCP image the initial HTML neither shows nor preloads
  warns; one in the HTML with `fetchpriority="high"` passes without a preload. The
  HTML's image URLs resolve against the URL that served the page and its
  `<base href>`, so a page reached through a redirect (apex to `www.`, `/blog`
  to `/blog/`) is not told its LCP image is missing, and a `srcset` is read as
  browsers read it, so an image CDN URL with commas in it (`w_800,c_fill`)
  matches. An image preload in the HTTP `Link` header counts as one in the
  HTML.
- **`perf-lazy-above-fold`** (render) takes the LCP element as the hero: a lazy LCP
  image fails wherever it sits in the source, and a lazy first image that is
  not the LCP element warns instead of failing.
- **Without a render, `perf-lcp-hints` and `perf-lazy-above-fold`** are not
  measured where they guessed, and still judge what the page's own HTML and CSS
  prove (a lazy image right after the H1 or across the top of the page). A lazy
  LCP image is charged once, by `perf-lazy-above-fold`. A lazy full-width
  background at the top of a page is called the hero only when the HTML shows it
  is tall (a cover, hero or banner by name, or a block with a height in its
  style); the background of a one-line announcement bar is not measured.
- **`perf-minify-css` and `perf-minify-js`** (render) judge external files from
  their own text: a file warns when comments and whitespace are over 10% of
  a script or 5% of a stylesheet, and that share of the bytes it took to
  download is over 2 KiB (so a compressed file must waste more text). A
  large file without `.min.` in its URL no longer warns for that alone, and
  a file the URL heuristic passed can now warn. Without a render they keep their
  inline verdict and say in `details.externalNotMeasured` that external files
  were not measured. `perf-minify-js` ignores a lone comment in minified code.
- **`perf-asset-compression`** (render) sizes files by the decoded size the browser
  counted, so files sent without `content-length` (most files over HTTP/2)
  are judged instead of leaving the rule not measured.
- **`perf-asset-cache-policy`** (render) **asks for 30 days, not 1 hour**, the bar in
  Chrome's cache-lifetime guidance. A file sent with `no-cache`, `no-store`,
  `must-revalidate` or `private` has opted out on purpose and is not listed, and
  audio and video files are judged too. It reads `Expires` (minus `Date`) when
  there is no `max-age`, so a file with a far-future `Expires` passes; an
  `Expires` that is not an HTTP-date, such as `0` or `3600`, counts as already
  expired. Sites caching for an hour to a month now warn; sites that revalidate
  on purpose stop warning. The `short-cache` flag in `extras.resources` follows
  the same rule, and `details.optedOutCount` counts the files that opted out.
- **`perf-render-blocking` and `perf-legacy-javascript`** skip `nomodule` scripts;
  **`perf-brotli`** accepts Zstandard; **`perf-cache-policy`** accepts `s-maxage`.
- **`perf-font-loading`** no longer warns about a `preconnect` to the Google Fonts
  hosts, which has no `display` to set, accepts `display=optional` and `fallback`,
  and says "display set" only of a page that loads Google Fonts.
- **`perf-source-maps`** passed a page whose script files it had not read. It now
  reads the site's own files from the render, and without one is not measured
  (`needs-render`) when the page has any. Scripts of other companies are not
  judged. A page whose files name public maps now warns.

#### Links

- **`links-anchor-text`** reads an image link's alt text as the link's text.
- **Links are named as a reader meets them.** `links-anchor-text`,
  `a11y-link-text` and `a11y-button-name` find a name made only of invisible
  characters. A link's recorded text leaves out its `<noscript>`, which put the
  source of a lazy image into it, and `LinkInfo.imageAlt` holds the alt of a link
  with no text.
- **`links-inbound-anchor-text`**: a linked image's `alt` is its anchor, unless it
  names nothing ("arrow", "logo") or one page gives it to three or more
  addresses, which now counts as generic for text links too.
- **`links-redirect-chains`** judges every link of a crawled page, not the first
  20; **`links-excessive`** warns above 1,000 links and fails above 3,000, not 100
  and 300.
- **`links-nofollow-appropriate`** reads only links labelled as paid, and accepts
  `sponsored` and `ugc` as well as `nofollow` on them.
- **`links-local-file`** flags `file:` URLs, Windows drive paths and Windows
  network paths only. Site routes under `/home/` or `/Users/` pass.
- **`links-localhost`** matches a link's host and port, not words in its path.
- **`links-orphan-pages`** passes a page with one linking page;
  **`links-weak-inbound`** owns that warning and counts distinct linking
  pages.
- **`links-onclick` passes an `<a>` whose `href` a crawler can follow,**
  whatever its `onclick` does: Google lists that exact pattern as a link it
  can parse. An `<a>` with no `href`, an empty one, `#` or `javascript:`,
  and a `span`, `div` or `button` that navigates by `onclick`, still fail.
- **`links-chrome-inbound`** exempts homepages.
- **`links-localhost`** counts a development port on a private host or on the
  site's own domain only. `https://ci.example.net:8080` is a public address.
- **`crawl-blocked-images`** is not judged with `--staging`, like the other checks
  that read robots.txt.
- **`links-external-valid`** passed a page when some of its external links were
  past the budget and never asked. Such a page is now not measured
  (`could-not-verify`). A link whose site refused the check or gave no answer still
  does not change the status, and the message counts it. A broken link still warns.

#### Images

- **Every image of a page is checked, not the first 20.** `images-broken`,
  `images-size` and `images-responsive` read one check of the run's images:
  each unique URL is asked once per crawl, HEAD first. Images on another host
  (a CDN) are asked while the pages are fetched, in that host's own queue; the
  site's own after them. The first 20 of a page are asked as before. The rest,
  most shown first and then those that complete a page soonest, take about a third
  of a host's turns between those and go on up to `max_seconds` (10) after them, spaced like page requests (`per_host_delay_ms`, Crawl-delay). That option,
  `max_per_page` (200) and `max_urls` (5000) are under
  `[rule_options."images-broken"]`. A page with
  images the budget left out is not measured and says how many, never passed.
  An image that answers 400 or 5xx, or whose domain does not resolve, is
  broken too, as it is for links. The size of an image the link cache already
  knew is asked again, so a second crawl within 7 days still reports heavy
  files. `extras.crawl.phases` gains `imageChecks`, and three page metrics are
  new: `broken_images`, `largest_image_bytes` and `image_file_bytes`.
- **`images-size`** reads the size the server states instead of guessing it from
  the file name, of the file browsers load. Where the `srcset` or `<picture>` gives
  one of six common screens another file than `src` (Next.js puts its 3840 px file
  in `src`, even for a picture 200 px wide), the heaviest file they load is judged,
  by its address, and `largest_image_bytes` and `image_file_bytes` count that one.
  So a heavy file behind a light `src` is found too, and `calc()` in `sizes` is
  worked out. It costs one request for each such file, once a crawl: on a stored
  1,246-page crawl 1,622 beside its 3,320 images. A run whose rules do not read
  those files (`images-size`, `images-broken`) does not ask for them. It stays inside
  the budget above, and the result says for how many images the budget ended first
  or a narrower file was not looked at. When the server states no
  size for that file, the rule is not measured instead of passing.
- **`images-broken` finds an image whose `src` loads but whose `srcset` file is
  gone**, from the same request; where the budget ends first, `src` decides as before
  and the result says for how many images.
- **`images-responsive`** missed the `srcset` of every image with a relative
  `src`, and judges an image that writes no size by its file (100 KB or more), or
  says it could not tell.
- **`images-alt-quality` finds an alt that is only a number.** It, along with
  `images-filename-quality`, `images-figure-captions` and
  `images-picture-element`, no longer flags short names, figures without an image,
  or a `<picture>` without `<source>`.
- **`images-dimensions`** accepts an image that CSS holds in place: its own style,
  the page's `<style>` blocks (both sizes, or one and an `aspect-ratio`, on every
  screen), or, on a page built with Tailwind CSS or Bootstrap, that framework's
  class names. External stylesheets are not read; the message says how many images
  pass by class name alone, and by which framework. An image that two media
  queries hide on every screen is left out, and the message says which dimension is
  missing. On 5,314 stored pages 1,654 warn, against 3,392 when only attributes and
  the image's own style are read.
- **`images-lazy-loading`** leaves out the header, an image with `loading="eager"`
  or `fetchpriority="high"`, the likely LCP image, and any image likely on the
  first screen: measured with `--render`, else estimated from the HTML. The largest
  images come first; those at most 64 px large come last and are counted in the
  message. 2,552 of the 5,314 pages warn, against 3,080 when only the first three
  images counted as the first screen.
- **`images-filename-quality` reads names it missed**: `image_540.webp`, a bare
  hash or UUID, a screenshot's name in English, Turkish or German, a design tool's
  `Frame-427319542.png`, and the file behind `/_next/image?url=…` and other image
  services. A source file counts once, however many places or widths of a service
  (`w=640`, `w=750`) show it. Files on another domain (Gravatar, Medium, a CDN) are
  no longer judged, and the message says how many there are and on which hosts: 1,844
  of the same 5,314 pages warn, against 3,589 with them. A page whose images are all
  on other domains is not measured.
- **`images-alt-quality` finds numbered and translated generic alts** ("Görsel 1",
  "Vorschaubild 3", "arrow right") and a screenshot's file name. For
  an arrow or an icon it now advises `alt=""`.
- **`images-modern-format`** judges the format browsers get: the JPEG fallback of a
  `<picture>` with a WebP or AVIF source, and a PNG an image service converts, are
  not old formats. Where a HubSpot address does not tell the format sent, the image
  is counted as not known, and a page with no other old format is not measured.
- **`images-background-seo`** reads the `background` shorthand, and no longer counts
  the anchor marks of an editor.
- **The image rules find a lazy image's `<noscript>` copy after the element that
  wraps the placeholder**, and leave out an `<img>` inside a `<template>`.
- **Every image finding names its images**, in the console, Markdown,
  HTML and LLM reports too (the first five), with how to fix it, and with
  `images-figure-captions` and `images-picture-element` now among them. An image a
  page repeats takes one of the ten places, with its `count`. **`images-broken`**
  lists its images in page order, and **`images-alt-length`** no longer recommends
  `longdesc`, which HTML dropped.

#
- A canonical that redirects back to the page names the page itself, also when the crawl did not
  fetch that address: `crawl-canonical-redirect` asks for it in the same run, and the other rules
  now read its answer. `crawl-sitemap-non-canonical` told one site to take 56 right addresses out of
  its sitemap; those failures go. `content-duplicate-description`, `social-duplicate-og`,
  `content-duplicate-near` and the inbound link rules left such pages out: 38 pages shared a
  description where the finding said 26. No request is added. Where the target was not asked, the
  finding says to check it first.
- `crawl-sitemap-non-200` also reads what a link check of the same run learned about a listed
  address. It passed over a 404 that `links-broken-internal` reported.
- `links-chrome-inbound` passes a page that a link in the text reaches through a redirect (4 false
  warnings on one site).
- `links-onclick` does not take `location.reload()` for a link.
- `crawl-blocked-images` counts an image address once, however often the page shows it: 13 where it
  said 22.
- `redirect-resource-chain` told owners to update addresses that are not on their site, such as the
  pixels an advertising tag loads. It now says which files the HTML does not name, and what to do
  about those. It warns as before.
- `social-og-image`, `social-og-url` and `social-twitter-attribute` accepted `https:card.png`,
  without the slashes, as a full address. They warn now.
- `geo-llms-txt` asks for a file on the page's own site that a `Link` header names, as it does for
  one in the HTML, and warns when it is not there. A page passed on a header that led to a 404.
- `eeat-physical-address` does not take a page for a shop's because a menu entry has "shop" in its
  class (59 false warnings on one site), and reads the address of every kind of organization in the
  structured data, such as `Corporation` (54 pages of another).
- `eeat-affiliate-disclosure` does not ask for a disclosure of logos under a heading that says
  "Sponsors", or for `?ref=` on the link that credits a picture.
- `eeat-editorial-policy` knows "Publishing policy" and "Editorial process" on the site's own pages,
  and says that the page links no policy. It said that none was found, on sites that have one.
- `eeat-terms-of-service` is not measured where the Turkish footer has one page for all contracts
  ("Sözleşmeler"), as with "Legal" in other languages.
- `content-thin-vs-site` does not compare a sign-in page at `/auth/`, an account or a basket.
- `content-duplicate-near` says when it compared only the first 500 words of two long pages; its
  percentage read as that of the whole pages.

### Security

- **An audit of `localhost` no longer fails for being on this computer.** Every page
  of a development server failed `links-localhost`, `security-https` and
  `security-https-redirect`. When the audited address is a loopback one
  (`localhost`, `*.localhost`, 127.0.0.0/8, 0.0.0.0, ::1), rules whose answer would be
  about that address and not about the live site are not measured, and say why:
  those three, `technical-www-redirect`, `security-password-http`, and, where they
  would report the address itself, `security-form-https`, `security-hsts`,
  `security-hsts-directives`, `core-canonical-http-mismatch` and
  `crawl-sitemap-domain`. A public page that links to `localhost` still fails, as does
  a local page that links to another port. Private-network and staging hosts are
  judged as before.
- **`security-ssl-expiry` and `security-ssl-protocol` read the real certificate
  and TLS version.** Both judged the HSTS header instead, and never saw a
  certificate that was about to expire. An audit now makes one TLS
  connection to each host, not each page, and reads what the host presents. An
  expired, not yet valid or untrusted certificate fails. Under 14 days left
  warns and under 2 days fails, or under a sixth and a thirtieth of the
  certificate's lifetime when that is less, so one that renews automatically
  does not warn while its renewal is on schedule. The options `warn_days` and
  `fail_days` change the days. TLS 1.2 and 1.3 pass, older fails. A certificate
  that cannot be read is not measured. Both rules count toward the score.
  Neither fails a page served over HTTP, which has no certificate: that is one
  fault, and `security-https` charges it. A `fail_ci` gate for it belongs on
  `security-https`. The number of days is stored for every page as
  `cert_days_left`.
- **What the two rules said about HSTS is still reported.** A missing header, an
  invalid `max-age` and one under a year are `security-hsts`'s findings. A header
  without `includeSubDomains` or `preload` is listed by
  `security-hsts-directives`.
- **`security-hsts` is not measured on a page served over HTTP**
  (`not-applicable`), where it warned: browsers ignore the header there, and
  `security-https` already reports the page. HTTPS pages are judged as
  before.
- **`security-x-content-type-options` is advisory.** A missing `nosniff`
  still fails and is listed, but moves no score: its harm needs files served
  with the wrong MIME type, which one page cannot show, and Lighthouse has
  no audit for it.
- **`security-x-frame-options` is advisory, and `frame-ancestors *` no
  longer passes.** Clickjacking harms pages with actions a framed click
  could trigger, which one page does not show, and Lighthouse weighs its
  clickjacking audit 0. The rule now reads the `frame-ancestors` sources: `*`,
  a wildcard host such as `https://*`, or a bare scheme such as `https:` lets
  any site frame the page and fails, even next to `X-Frame-Options`, which
  browsers ignore when `frame-ancestors` is set. For the same reason a
  `frame-ancestors` that restricts framing passes, whatever
  `X-Frame-Options` says.
- **`security-external-links` is advisory.** Browsers apply `noopener` to
  `target="_blank"` links on their own (WHATWG HTML; Chrome 88, Firefox 79,
  Safari 12.1), so a missing `rel="noopener"` is listed for older browsers
  and moves no score.
- **`security-sri`** asks for an integrity hash only on scripts and
  stylesheets a public CDN serves at an exact version (`@1.2.3`, a `/1.2.3/`
  path segment, a versioned file name). Tag managers, analytics and other
  files that change by design are counted as not judged, as are the files
  jsDelivr builds on request (`/combine/`, `/+esm`, a package's default
  file), which it advises against hashing.
- **`security-csp-xss`** warns about a list of hosts in `script-src`, which it
  ignored: most can be bypassed, and Lighthouse reports them. It no longer fails
  `https:` beside `'strict-dynamic'`, the strict policy web.dev recommends, where
  browsers ignore it.
- **`security-hsts-directives`** asks for `preload` on a registered domain only; the
  preload list takes no subdomain.
- **`security-password-http`** and **`security-brand-impersonation`** no longer speak
  of password fields and sign-in links a page does not have.

#### Accessibility

- **`a11y-skip-link`** knew a skip link by its English words, so "İçeriğe geç" and
  "Zum Inhalt springen" warned. It now judges the place and the target, in any
  language: one of the first focusable elements, `href="#id"`, and a target that is
  or holds the main content, or lies at its start. A link to the footer, to a
  wrapper that starts with the navigation, or deep in the page no longer passes
  for its words or its id.
- **`a11y-link-text`**, `links-anchor-text` and `links-inbound-anchor-text` read
  one list of generic link texts, in English, Turkish, German, French, Spanish,
  Italian and Portuguese: "Buraya tıklayın", "Devamını oku", "Hier klicken" and
  "Weiterlesen" are found as "click here" is, in capitals too. The whole text has to
  match. The English list gained "more info", "more information" and "continue
  reading"; "click" and texts ending in dots now count for all three rules, and
  "see more", "view more" and "this link" for the two anchor rules.
- **On a render that ran axe-core, 16 more rules score axe's verdict**, as
  `a11y-color-contrast` and `a11y-touch-targets` already did: their HTML check
  tests the same thing as their axe rules, and axe reads the page users get. A
  serious or critical violation fails, any other warns, none passes; the HTML
  check's verdict stays in `details.staticCheck`, with `details.staticAgrees`.
  The rules are `a11y-accesskey-unique`, `-aria-hidden-focusable`,
  `-aria-required`, `-aria-valid`, `-empty-heading`, `-heading-order`,
  `-iframe-title`, `-input-image-alt`, `-label-name-mismatch`, `-object-alt`,
  `-presentation-role-conflict`, `-svg-img-alt`, `-valid-lang-element`,
  `-xml-lang-mismatch`, `-zoom-disabled` and `-tabindex-positive`. Their axe
  violations do not show in the `a11y-axe-*` groups, so a group's
  `disable_axe_rules` exception for one of them no longer applies: set it on
  the rule instead (`[rule_options."a11y-heading-order"] disable_axe_rules =
  ["heading-order"]`), which then answers from its HTML check if it owns no
  other axe rule. Rules whose HTML check covers more than their axe rules,
  the images, title, h1, lang and meta refresh rules, and
  `a11y-form-multiple-labels` and `a11y-identical-links-purpose` (whose axe
  rules only ever ask for a manual review) keep their own verdict.
- **`a11y-axe-*`** (render) can rise from pass to warn on violations an HTML check
  also covers. Advisory, so no score moves, and no group fails where it did not
  before.
- **`a11y-aria-labels`** accepts an icon's `aria-label` as the name, skips content
  hidden from assistive technology, and finds a link that holds only an invisible
  character.
- **`a11y-button-name`** names a submit, button or reset input by its `value`,
  and passes a submit or reset input with no `value`, which the browser labels
  "Submit" or "Reset" itself. A `type="button"` input with no value still
  warns. It accepts an icon's `aria-label` too, and skips content hidden from
  assistive technology.
- **`a11y-aria-valid`** accepts the DPUB-ARIA `doc-*` roles and the Graphics
  ARIA roles (`graphics-document`, `graphics-object`, `graphics-symbol`, used on
  SVG icons and charts). The deprecated `doc-biblioentry` and `doc-endnote`
  are still flagged.
- **`a11y-aria-required`** counts the role an element has by itself
  (`<ul role="list"><li>`).
- **`a11y-identical-links-purpose`** reads the alt text of image links and letters
  of every script, and prints Turkish names whole.
- **`a11y-label-name-mismatch`** leaves out `<noscript>` and `aria-hidden` text.
- **`a11y-video-captions`** asks nothing of a muted clip without controls, and does
  not measure an embedded player.
- **`a11y-heading-order`** lets a menu heading come before the H1.
- **`a11y-table-headers`** asks for `scope` only when rows and columns both have
  headers, and leaves captions to `a11y-table-caption`.
- **`a11y-aria-hidden-focusable` and `a11y-form-labels`** skip `inert` and `hidden`
  content, which takes no focus.
- **`a11y-focus-visible`** reads each CSS rule, accepts an outline that
  `:focus-visible` draws instead, and finds a class that takes the outline from a
  control.
- **`a11y-color-contrast`**, without a render, no longer reports white text and
  computes the ratio of two colours set together.
- **`a11y-touch-targets`**, without a render, is not measured where it guessed, and
  still judges a button sized under 24px. The bar was 44px.
- **`a11y-table-headers`** accepts merged cells when every header has a `scope`, as
  W3C's tutorial marks such tables up. It still warns when a header lacks one, or
  column headers start again below the data.
- **`a11y-skip-link`** knows a skip link written with the page's address before the
  `#id`, and names one that does not lead to the main content instead of saying
  there is none.
- **`a11y-identical-links-purpose`** keeps the signs of a name of code: `<title>` and
  "title" are two names, as are C, C++ and C#.
- **A `<header>` or `<footer>` inside `<main>` is not the page's.**
  `a11y-landmark-regions` took any on the page for its banner or footer region.
  Inside `<main>`, `<article>`, `<aside>`, `<nav>` or `<section>` it is no such
  region to a screen reader, so the page now warns and the message says where the
  element is.

#### Mobile

- **`mobile-font-size`, `mobile-horizontal-scroll` and `a11y-touch-targets`**
  (`--render --mobile`, single page) judge the page as a phone displays it. A page
  the phone shows zoomed out has its text and tap targets measured at the size
  they appear, and the message names the cause: no device-width viewport, or
  content wider than the screen on a `width=device-width` viewport without
  `initial-scale=1`, which the phone shrinks to fit. Horizontal scroll fails
  content wider than a device-width layout, whether the phone scrolls it or
  zooms out to fit it. A page without a device-width viewport passes it
  however wide its content is; the viewport rules report that page.
- **`mobile-font-size`**, without a render, is not measured where it guessed, and
  still judges text written under 12px (a warning used to start under 16px) and tight
  paragraph lines.
- **`mobile-horizontal-scroll` and `mobile-interstitials`**, without a render,
  judge only what the HTML itself proves, the first not measured when it finds
  nothing. `mobile-interstitials` also reads the rendered page when there is one.
- **`mobile-horizontal-scroll` no longer fails pages for images that only
  state their size.** Without a browser render, an image with a `srcset` or
  `sizes` is read as a responsive image: its `width` attribute is the file's
  size, which reserves its space while it loads, and the stylesheet sets how
  wide it is drawn. Next.js `<Image>` writes both, so every such page was
  flagged. Each wide image or iframe was also counted twice, so two images
  failed a page; each is now counted once. A render, when one runs, still
  measures the page's real width.

#### Structured data

- **`schema-required-fields`** checks only types that have requirements and no rule
  of their own. It reads a node nested in another (`about`, `mainEntity`) when it
  describes its thing: an application without `offers` there used to pass.
- **`schema-required-fields` asks an app for a rating or a review.** Google wants one
  of `aggregateRating` or `review` beside `name` and `offers`. When only that is
  missing the rule warns, and the advice is to add a real one visitors can see on the
  page, or none. `MobileApplication` is checked too, as Google treats it the same.
- **`schema-type` and `schema-required-fields` read a top-level JSON-LD
  array.** A script whose body is `[{"@type":"Organization"},{"@type":"WebSite"}]`
  lists its nodes the way `@graph` does. Both rules ignored it, so
  `schema-type` failed the page for having no `@type` and
  `schema-required-fields` warned that it found no types to check.
- **`schema-article`** requires no field, and warns when the headline is missing; **`schema-review`** accepts a
  review inside the thing it reviews; **`schema-product`** accepts a price range
  and a price of 0, and lists missing recommended fields without warning;
  **`schema-organization`** asks for a logo on the homepage only;
  **`schema-breadcrumb`** starts two levels down.
- **`schema-website-search`**, now named WebSite Schema, no longer asks for the
  search action Google retired.
- **`schema-entity-*`** report a disagreement on the pages that take part in it.
- **`schema-rating-scope`** finds a rating written with a decimal comma;
  **`schema-video`** does not ask for a view count.
- **Microdata and RDFa are read.** A site that marks up its pages in either was told
  "No Product schema found", and that its homepage had no WebSite schema.
  `schema-article`, `schema-faq`, `schema-local-business`, `schema-organization`,
  `schema-product`, `schema-review`, `schema-video`, `schema-website-search`,
  `schema-rating-scope` and `eeat-geo-meta` now judge the type there when the page's
  JSON-LD has none of it, by the same requirements, so an incomplete one can now
  fail.

#### Content

- **Title and description pixel widths** are measured with Arial's character widths.
- **`content-duplicate-description` judges uniqueness only.** On a crawl it
  also warned on a unique description under 50 characters, a number with no
  source; that page now passes. Its pass no longer carries
  `isOptimalLength` (120 to 160 characters), and its advice names no length.
- **`content-duplicate-near`** says when two pages of different languages share
  their text, so one was not translated. It keeps the 20 closest pages of a page
  and the number of the rest, instead of every pair: 1,200 pages made from one
  template held 600,000 of them. Its findings are the same.
- **`content-thin-vs-site`**: a page is held to its own section when that asks
  less than the whole site does (help articles, customer stories). Homepages and
  index, contact, demo, sign-in and legal pages are not compared.
- **`content-keyword-stuffing`** leaves out tables, numbers and post dates, and the
  length under each video or post of a list ("52 min").
- **`content-placeholder-text`**: a page that explains merge tags or quotes a
  prompt after "e.g." passes, with the tags listed in `examples`.
- **`content-hidden-text`** skips tab panels and blocks a script fades in;
  **`content-unrendered-markup`** skips names such as `__init__`.
- **`content-reading-level`** reads the paragraphs where the page's text is not in
  sentences, and does not measure a page that has too few of them; **`content-date-agreement`** accepts a visible update date;
  **`content-heading-length`** has no minimum; **`content-title-pattern`** accepts
  a homepage, and a title that names the site elsewhere.
- **`content-broken-html`** allows a block inside a link, and leaves duplicate IDs,
  empty headings, unnamed buttons and unlabelled inputs to the accessibility rules
  that score them.
- **`content-meta-in-body`** leaves a canonical in `<body>` to
  `core-canonical-outside-head`, and `og:*` and `twitter:*` tags in `<body>` to
  the share-preview rules, which score them as missing. A misplaced `<title>` is
  `htmlval-title-outside-head`'s alone, and RDFa `<meta property>` and robots tags
  are allowed. It still fails a description or other meta tag and an icon link
  written in `<body>`.

#### HTML validation

- **`htmlval-invalid-head`** allows only the eight elements that belong in
  `<head>` and catches any other element or stray text, including a
  character that shows nothing but is not HTML whitespace (a no-break space,
  or a byte order mark left by an included file). It fails when a canonical
  or hreflang tag comes after the element that closed the head, since Google
  reads those only in the head, and warns otherwise. A robots meta tag after
  the break only warns: Google honours robots meta tags in `<body>` as well,
  per its robots meta tag documentation. A head written with neither
  `</head>` nor `<body>`, which HTML allows, ends at the first body content
  and is not a break.
- **`htmlval-size-limit`** warns from 1.5 MB and fails from 2 MB, where Googlebot
  stops, not from 250 KB.

#### Social

- **The Open Graph and Twitter card rules** count only tags written in
  `<head>`, or between `</head>` and `<body>`, where the parser still puts
  them. A tag in `<body>` is missing, and the message says where it is.
- **A page with no Open Graph tags gets one finding.** `social-og-title`
  fails with "No Open Graph tags in `<head>`", and `social-og-description`,
  `social-og-image` and `social-og-url` are not measured (`not-applicable`),
  where all four failed. `social-og-url-canonical` is not measured when
  either `og:url` or the canonical is missing, where it failed or warned:
  `social-og-url` and `core-canonical-present` report those. On a page that
  has a block, a missing `og:description` warns instead of failing, since
  The Open Graph protocol lists it as optional.
- **`social-og-url-canonical`** resolves a relative canonical against the page
  before comparing it with `og:url`, and reads `og:url` only where
  `social-og-url` does, so an `og:url` written in `<body>` is missing.
- **`social-duplicate-og`** (advisory) also compares `twitter:title` and
  `twitter:description` across the crawl, each only on pages that declare it (one
  that repeats the page's shared `og:*` text is not counted twice).
- **`social-twitter-attribute`** (advisory, now "Twitter Card Markup") warns on a
  `twitter:image` that is a relative path.
- **`social-share-buttons`** is asked of articles, not of every page.

#### E-E-A-T

- **`eeat-author-byline`, `eeat-content-dates`, `eeat-editorial-policy`,
  `eeat-citations` and `content-article-links`** are asked of articles, not of
  every page; a long text is an article wherever it lives, `/guides/` and root
  addresses included. Integration, help, documentation, feature and product pages
  are not asked for an editorial policy, even when marked up as articles.
- **`eeat-ymyl-detection`** needs the topic in the title, description or H1, and
  knows crypto, trading, credit cards and buying stocks.
- **`eeat-about-page` and `eeat-contact-page`** know the page's name in Turkish,
  Portuguese and Dutch and the paths used in German, French, Spanish and Italian.
- **`eeat-privacy-policy` and `eeat-terms-of-service` match links written with
  accents, in Portuguese and in Turkish.** Link text and hrefs are matched with
  accents removed, so "Política de privacidad" and
  `/es/pol%C3%ADtica-de-privacidad` are found. Portuguese "Política de
  Privacidade", "Termos de Serviço", "Termos de Uso" and "Termos e Condições"
  are recognized, as are Turkish "Gizlilik Politikası", "KVKK Aydınlatma
  Metni", "Kişisel Verilerin Korunması", "Kullanım Koşulları", "Hizmet
  Şartları" and "Üyelik Sözleşmesi", and Spanish, Portuguese, French and
  Turkish URL slugs.
- **`eeat-physical-address` reads a street word only at the start of a word.**
  "St", "Rd", "Way" and the other street words used to count inside any word,
  so a footer with words like "Pinterest" or "request" could pass as an
  address. Such a page now gets the rule's no-address result. On 270
  recorded pages from 27 sites this moved one page's verdict; ten others
  matched a false address before and their real one now. Street words that
  end in "way" are listed whole (Parkway, Broadway, Highway, Freeway,
  Expressway, Gateway), so "away" is not a street, and a US address may have
  no name before its street word ("1585 Broadway") and one more part before
  the town ("1000 Highway 55, Eagan, MN 55121", "Suite 400,").
- **`eeat-affiliate-disclosure`** skips a `ref` that names a site;
  **`eeat-author-expertise`** is not asked of a page that lists posts.
- **`eeat-privacy-policy` and `eeat-terms-of-service`** no longer count an address
  that only contains the word, such as `/docs/Web/Privacy`,
  `Define_terms_with_HTML` or `/midterms`. A page whose only match was one of those
  now warns.
- **`eeat-author-byline`** reads a credit to a group ("by MDN contributors"),
  **`eeat-editorial-policy`** a link to writing guidelines, and
  **`eeat-trust-signals`** matches class names by the start of a word: "remember" is no
  member, "preview" no review.

#### AI readiness

- **`geo-llms-txt`** asks for `/llms.txt` once per origin; it looked for a link only
  and warned on sites that publish the file.
- **`geo-markdown-page`** asks the 50 pages nearest the start page of a crawl
  (`max_pages` raises it).
- **`geo-schema-drift`** also looks in the title.

#### Crawl, technical, redirects and URLs

- **`i18n-hreflang` sees a default language without a folder.** `/de/docs/a`
  linking to `/docs/a` with no hreflang passed, because only two prefixed
  addresses were compared. In a crawl it warns when both pages answered and the
  prefix is shown to be a language, by `<html lang>` or by a third version.
- **Messages count in words.** "1 sitemap URL(s) redirect (3xx) and 0 could not be
  fetched" is now "1 sitemap URL redirects (3xx)": what counts nothing is left out,
  and one is not written as many. Every message of the crawl rules, and the messages
  of 36 more rules that a small clean site shows. Rule ids, statuses and `details` are the same; match on
  those, not on the words.
- **`crawl-canonical-redirect`** asks each hop again with GET when HEAD is
  refused or gets no answer, and reports a page with no canonical as not
  applicable instead of warning.
- **`crawl-sitemap-orphan-urls`** lists its URLs without scoring them when the crawl
  left more than a tenth of the linked pages unread; **`crawl-pdf-size`** skips
  other sites' files; **`crawl-sitemap-date-drift`** accepts one moment written in
  two time zones; **`crawl-pagination-canonical`** compares the final URL.
- **`technical-form-get-method`** warns only when personal data would end up in the
  URL.
- **`redirect-broken`** passes a page reached without a redirect, whatever its
  status; it fails only a chain with at least one redirect that ends in 4xx or
  5xx. Every 404 page of a crawl used to fail it at weight 15.
- **`redirect-meta-refresh` severities are reversed.** An instant redirect
  (delay 0 with a URL) now warns, where it failed: Google treats it as a
  permanent redirect, though a server-side one is preferred. A redirect
  after a delay now fails, where it warned: Google treats it as temporary,
  and WCAG lists a timed redirect as a Level A failure (F40). A refresh with
  no URL reloads the page and fails (F41). Past 72,000 seconds (20 hours)
  neither failure applies, as in WCAG's test procedures and axe-core: such a
  reload passes and such a redirect warns. `http-equiv` is matched in any
  letter case, so `Refresh` is no longer missed, and `content` is read as
  browsers read it, skipping only ASCII whitespace. `redirect-http-refresh`
  judges a `Refresh` response header the same way, where it failed every
  one: browsers run the same refresh steps on it (WHATWG HTML), and Google
  reads it as the same redirect.
- **`redirect-resource`** lists `http://` resources on an `https://` page;
  `security-mixed-content` scores them.
- **`js-failed-requests`** and the three `redirect-resource-*` rules (render) keep
  their verdicts; details give the render's full count of failed requests,
  and a pass says when resources past the 500-row cap were not inspected.
- **`url-slug-keywords`** passes a language homepage and **`url-stop-words`** a path
  of one or two words.
- **`crawl-pagination-canonical`** took every URL that ends in a number for a
  page of a series, so a product `/product/6` with the canonical `/product/1`
  failed as "page 6". A bare number counts now only when the page confirms it:
  its canonical is the same path without the number, or a rel=prev/next tag names
  the series. `/blog/page/3`, `/blog/3` and `?page=3` pointing to page 1 still
  fail, and so does `?page=3` of a list whose own path ends in a number, which
  only warned. `crawl-pagination-orphaned`, `crawl-pagination-isolated` and the
  duplicate checks read the same definition, so they also know `/blog/3` with the
  canonical `/blog`, `/page/3?utm_source=x`, and translated forms such as
  `/sayfa/3` and `/seite/3`.
- **`crawl-sitemap-non-canonical`** listed a sitemap URL that redirects as
  canonicalised, on top of `crawl-sitemap-non-200`. It is left to that rule and
  counted in `redirectedCount`. A page whose canonical redirects back to it is
  left to `crawl-canonical-redirect`.
- **`crawl-canonical-loop`** called a redirect a loop when a page's canonical
  redirects back to the page. Each URL now stands for the page it leads to, in
  `crawl-canonical-chain` too; two pages that name each other still fail.
- **An uppercase letter is charged once**, by `url-uppercase`.
  `technical-url-structure` failed the same address for it.
- **`crawl-canonical-form-drift`** compared the trailing slash of unrelated paths, so
  `/en-US/` and `/docs/a` disagreed. It now reports one address named both ways; www
  and scheme are compared across the site as before.
- **`crawl-blocked-images`** reads robots.txt as `Googlebot-Image` does (its group, else
  Googlebot's, else `*`), not the group for SEOmator.
- **`crawl-sitemap-duplicate-urls`** names an entry as the file has it, and the other
  spelling when there are two.
- **`%c3` and `%C3` are one address** in the crawl rules, `social-og-url-canonical` and
  the site graph, so a sitemap and a link that differ only there name one page.
  A crawl requests such a page once, not once per spelling.
- **`url-stop-words`** reads `HTML` as one word, not four letters, and IT or WHO in a
  mixed-case path as a name.

#### Checked on eleven more sites

620 pages of eleven sites were crawled: shops, news, documentation, a public health
body, a charity and pages drawn by JavaScript. A sample of
their findings was judged against the stored pages: 18.0% were false alarms on the first
seven sites, before these changes, and 15.8% on four sites the first changes were not
made for. What those four showed was then fixed too, and is not in that count. The
scoring model stays 11.

**Titles, addresses, share tags and languages**

- A page that is only an instant refresh ("Redirecting") is no longer asked for a title,
  description, H1, canonical, viewport, favicon, `lang`, share tags or social profiles.
  `redirect-meta-refresh` and `redirect-http-refresh` report the redirect.
- `/tag/x/page/1` counts as the first page of its series, so its title, H1, share text and
  content are compared with other pages. `/page/2` and on, and every `?page=N`, are left
  out as before.
- `social-og-image-reachable`: an image 1200 pixels wide or more with a card's shape
  passes; 1200×628 and 1200×600 were called not sharp.
- `social-twitter-card` reads a card declared with `property=`, as X does.
  `social-twitter-attribute` still reports the attribute.
- `social-share-buttons` looks for buttons: the share part of a photo lightbox, sprite
  icons and headings no longer count as a widget. A hidden or empty share element is not
  measured. It counts every LinkedIn share address, no longer takes a WhatsApp chat link
  for a share link, and does not ask WordPress pages (as opposed to posts) for buttons.
- `social-profiles` also reads short YouTube addresses, YouTube subscribe links, Telegram,
  Medium, regional hosts, links with a query, and `sameAs` inside an `@graph`.
- `url-slug-keywords`: `/gb/en/`, `/index.html` and the like are homepages and need no
  keyword.
- `url-stop-words`: the suggested address keeps its folders.
- `url-stop-words` no longer counts the name of the site ("who" on who.int) or a folder
  named by one word (`/about/`) as filler.
- `social-profiles` counts the follow button of X (`intent/follow?screen_name=`).
- `i18n-hreflang-conflicting`: one URL for several regions of a language (`en` and
  `en-IE`) is allowed, as Google documents, and is listed as `sharedUrls`. One code with
  several URLs, and one URL for two languages, still fail.
- `core-robots-meta` warns about a directive written as two words (`no index, no follow`),
  which search engines ignore.
- `i18n-hreflang` no longer warns about a missing `x-default`, which Google calls
  optional. `i18n-hreflang-x-default` still says whether there is one.
- `i18n-hreflang-to-redirect` finds targets that the crawl or its link checks saw
  redirect, and says where they lead. Before, most of them passed.
- `core-canonical-loop` says when the canonical redirects, back to the page or to another
  URL.
- `core-robots-meta` passes `noarchive`: it hides a cached copy and does not keep a page
  out of search.
- `core-h1-present` reads the alt text of a logo, or an ARIA label, as the text of the H1.
- `url-parameters`, `url-length` and `url-slug-keywords` judge the canonical address when
  it is on the same site, and are not measured on a noindex page. The length and parameter
  count kept for the page are still those of its own URL.
- `url-uppercase` accepts language folders such as `/en-US/` and `/zh-Hant/`.
- `url-stop-words` leaves short names such as `/who-we-are` and `/what-we-do` alone.
- `social-profiles` leaves out the accounts in an author's bio, and finds the site's own
  links outside the header and footer.
- `social-duplicate-og` does not compare a page with its own language versions.
- A page that only sends the browser on is asked nothing by any rule about its content;
  one list of those rules serves the whole engine.

**Content, E-E-A-T, AI readiness and legal**

- The text of a page no longer includes menus, sidebars, footers, cookie banners and
  comment forms built from plain `div`s. Word count, near-duplicate checks and the rules
  below read the page's own text, so some thin pages are now reported that their menus had
  hidden.
- `content-word-count`, `content-thin-vs-site`, `geo-content-structure` and others do not
  judge a page that forwards at once. A page whose text only JavaScript writes is not
  measured without a render instead of being called thin.
- `content-reading-level` scores sentences only. A page that lists other pages, or is
  mostly labels or tables, is not measured.
- `content-keyword-stuffing` skips code, counts a label repeated on every card once, and
  on a list reads only the text about the list.
- `content-article-links` leaves out related-article cards, links within the page and
  indexes.
- `content-heading-unique` and `content-heading-hierarchy` ignore headings in menus and
  sidebars, and the desktop and mobile copies of one heading.
- `content-hidden-text`, `content-title-pattern`, `content-date-agreement` and
  `content-stale-copyright` have fewer false alarms: more title separators, "since" years,
  and an owner written between © and the year.
- A short WordPress page that an SEO plugin marks `Article` is no longer treated as an
  article.
- `eeat-author-byline` and `eeat-author-expertise` ask articles only; product reviewers
  and commenters are not authors.
- `eeat-affiliate-disclosure`: sponsored links to the site's own pages are not affiliate
  links, and disclosures in seven languages are recognised.
- `eeat-physical-address` no longer takes the word "store" for a shop.
- `eeat-about-page`, `eeat-contact-page`, `eeat-terms-of-service`, `eeat-citations`,
  `eeat-content-dates`, `eeat-trust-signals` and `eeat-ymyl-detection` read more ways of
  naming these pages and signals, and fewer unrelated words.
- `geo-schema-drift` has fewer false alarms on text the page shows in another form.
- `geo-llms-txt` checks that an `llms.txt` the page references on its own site is really
  there.
- `legal-cookie-consent`: a page that loads trackers and shows no banner in its HTML is
  not measured without a render when a tag manager or another script may add one. It warns
  when nothing could, or when the rendered page has none. It recognises more consent
  services, also ones an inline script loads, and no longer takes the "save my name" box
  of a WordPress comment form for a banner.
- `geo-ai-bot-access` and `geo-content-signals` read robots.txt with the crawl's own
  reader: several `User-agent` lines share a group, and a crawler with a group of its own
  does not read the one for `*`.
- The header of an article or a section counts as its content; the site's header does not.
- `content-duplicate-near`, `content-thin-vs-site` and `content-word-count` do not judge a
  list that a script fills from a template.
- `content-hidden-text` leaves out closed menu panels in the site header and the full
  wording of a shortened title.
- `eeat-disclaimers` no longer asks news for a disclaimer. `eeat-editorial-policy` takes
  "Ethics" for a policy only on articles, and `eeat-terms-of-service` skips the terms of
  one section.
- `geo-semantic-html` counts `role="main"` as the main area.
- A page is not taken for an article because its template writes `og:type` article on
  every page: it needs an `<article>` around its H1, or a date or byline beside it.
  `eeat-author-byline`, `eeat-citations`, `content-article-links` and
  `eeat-editorial-policy` no longer ask it of listings, sign-up forms and shops.
- `eeat-physical-address` reads an address under a list of types and inside a publisher.
  On a page that links the site's imprint or contact page it is not measured; the finding
  is reported on that page.
- `eeat-privacy-policy` and `eeat-terms-of-service` are not measured where the footer has
  one page for all legal texts. A page of advice about online privacy is no policy, and a
  newsletter form needs no terms.
- `eeat-citations` no longer counts every .org site as an authority. `eeat-content-dates`
  ignores a Last-Modified header that is only the time of the answer.
- `eeat-nap-consistency` is not measured when no phone or address is stated twice.
  `eeat-trust-signals` matches whole words. `eeat-author-expertise` asks no credentials of
  a publisher.
- `eeat-author-byline` and `eeat-author-expertise` read a list of authors in JSON-LD.
  `eeat-disclaimers` finds a disclaimer in the text also when the page has small print,
  and "technical debt" is no financial topic.
- `eeat-affiliate-disclosure` no longer takes an offer of sponsored posts or a partner
  program in the menu for a disclosure.
- `legal-cookie-consent` recognises CookieScript, components named for a cookie banner and
  "cookie settings" links in seven languages, and sees Google tags served from the site's
  own address. The id of a heading is no banner.
- `content-broken-html` reports an attribute written twice in one tag.
- `content-thin-vs-site` no longer holds a page to the median of unlike pages unless it is
  next to empty; its messages say what is compared.
- `content-duplicate-h1` lets pages in two languages share the site's name as H1; an
  untranslated heading is still reported. `content-date-agreement` reads "Updated" dates
  as updates. `content-stale-copyright` reads footers built from a `<div>`.
- `content-reading-level` needs 100 words, and reads sentences written inside linked
  cards. `content-word-count` skips a visitor's own pages and counts the words of Chinese,
  Japanese and Thai.
- `content-keyword-stuffing` does not count the names in a list of links.
  `content-hidden-text` ignores the choices of a filter, and `content-heading-unique` a
  basket in a header built from a `<div>`.
- `geo-schema-drift` no longer looks for the name of the site in the page.

**Links, crawl and redirects**

- **What a cut-off crawl cannot know does not count against the score.**
  `links-weak-inbound`, `links-chrome-inbound` and `links-inbound-anchor-text` still list
  their findings, say how many linked pages were not read, and are advisory when that is
  more than a tenth of the crawl. `crawl-sitemap-orphan-urls` is not measured when the
  sitemap files read and the pages read are different parts of a large site.
- **A check that got no answer is no warning.** `links-broken-internal` and
  `crawl-sitemap-non-200` are not measured (`could-not-verify`) when nothing is broken and
  some requests timed out or were rate-limited. Broken links and redirecting sitemap URLs
  are reported as before.
- `links-chrome-inbound` and `links-inbound-anchor-text` leave out front pages (`/gb/en/`,
  `/index.html`) and numbered pages of a list; `links-chrome-inbound` also sign-in,
  account and basket pages, and a page that is only an instant refresh.
- `links-broken-fragment` knows `#top`, percent-encoded fragments and text fragments
  (`#:~:text=`). The name of a form field is no longer taken for a target.
- `links-nofollow-internal` leaves out links to the same page ("Cancel reply"),
  add-to-cart addresses, sign-in, account and basket pages, and addresses robots.txt
  disallows. It counts every link; the count stopped at 8.
- `links-external-redirect` no longer lists a sign-in form, a share form or the same URL
  with parameters added as a link's new address.
- `links-anchor-text` leaves out a heading's link to itself, and says when a link has no
  text instead of calling all of them descriptive.
- `links-invalid` leaves out `<a href="#" role="button">`; `links-tel-mailto` accepts
  `mailto:?subject=...` (RFC 6068).
- `redirect-javascript` reports an address changed as the page loads, not one changed by a
  click or a form. `redirect-type` accepts a temporary redirect to a sign-in page.
- `crawl-schema-noindex-conflict` leaves out sign-in, account and basket pages;
  `crawl-sitemap-date-drift` compares the page that answered, not the URL that redirected
  to it.
- `crawl-sitemap-domain` is not measured without a sitemap; `technical-sitemap-exists`
  reports that.
- **A sitemap that lists `http://` addresses of an https site is reported once**, by
  `crawl-sitemap-domain`. Every listed page used to be called missing from the sitemap,
  and the whole sitemap not linked. The rules that compare the sitemap with the crawled
  pages, and the "In sitemap" column, now read `http://` and `https://` of one host as
  one address (default ports only).
- **`technical-sitemap-valid`, `technical-sitemap-exists` and `crawl-noindex-in-sitemap`
  start from the sitemap robots.txt names.** They asked `/sitemap.xml` first, and failed a site whose sitemap
  is elsewhere and whose `/sitemap.xml` is an ordinary page.
- `crawl-sitemap-duplicate-urls` leaves URLs that only repeat across files to
  `crawl-sitemap-cross-duplicates`.
- `crawl-blocked-resources` ignores WooCommerce's rules for `/wp-content/uploads/`, and
  says what it judges.
- `crawl-blocked-images` says when all images are on another host;
  `crawl-sitemap-in-robotstxt` says when `/robots.txt` answers with an HTML page.
- `crawl-pagination-orphaned` asks nothing of page 1 of a list with one page.
  `/page/3/index.html` counts as page 3 of a list, and `/page/1/` is compared with the
  list it repeats.
- `crawl-blocked-resources` and `crawl-crawl-delay` read robots.txt by the group a search
  engine obeys: every `User-agent` line of a group counts, and a Googlebot or Bingbot
  group replaces `*`. A Disallow that an Allow opens for CSS and JS is no finding, and
  `/*.json` is not JavaScript. The longest `Crawl-delay` is reported, not the first.
- robots.txt with several groups for the same crawler is read as RFC 9309 asks, all of
  them as one; only the first counted. This changes what a crawl may fetch, its delay, the
  robots.txt score cap and every check that reads robots.txt targets.
- `links-onclick` accepts a button or box that holds a link to the address its handler
  opens.
- `links-broken-fragment` leaves out empty, hidden links that a script fills, and is not
  measured where a script of the page reads the fragment (`/countries#A`).
- `links-inbound-anchor-text` counts addresses with one canonical, or that redirect to
  each other, as one page before it calls a name generic.
- `crawl-sitemap-url-limit` says that a file with 50,000 URLs is full.
- `links-external-redirect`, `links-redirect-chains` and `redirect-type` accept a redirect
  that only puts the visitor's language in front of the path (`/privacy/` to
  `/en-US/privacy/`): for the last two, only a temporary one. `links-redirect-chains` also
  leaves out account pages behind a sign-in form.
- Sign-in and account pages are recognised where one script serves every page
  (`index.php?route=account/login`).
- `links-broken-internal` leaves out mail addresses Cloudflare hid
  (`/cdn-cgi/l/email-protection`) while the script that restores them is on the page. The
  link list no longer calls them broken, and `links-nofollow-internal` leaves them out.
- `links-broken-internal` no longer calls a link that answered 401, 403 or another refusal
  accessible. When nothing is broken it is not measured (`could-not-verify`) and says how
  many links could not be verified.
- `links-avoidable-redirect` judges every internal link, not only the first 20 the crawl
  had not asked.
- `links-nofollow-internal` accepts nofollow on an address that only passes the visitor
  on, such as an advert's click counter.
- `links-broken-fragment` is not measured where an element is marked as the anchor for a
  script (`data-anchor`), and lists only the fragments no script answers.
- `links-invalid` says that a link to `#` leads to the top of the page (`byReason.top`)
  and no longer calls it empty. `links-non-http-protocol` counts `javascript:` links.
- `links-whitespace-href`: whitespace around an address is advisory, since browsers strip
  it; an href of nothing but whitespace still warns.
- `links-weak-inbound` does not judge a noindex page.
- `links-weak-inbound`, `links-chrome-inbound` and `links-inbound-low-quality` do not
  judge a page whose canonical names another page; they asked for links to it.
- `links-orphan-pages` counts links to another form of the page (`/form?ref=menu`) whose
  canonical names it, and says how many there are. Links to a different page that names it
  as canonical do not count, and the message says so.
- `crawl-blocked-resources`: a rule for a directory is advisory and says what was not
  checked; a rule for one HTML file or PDF is no finding. A rule for the CSS or JS file
  type still counts.
- `crawl-hreflang-reciprocity` names the other address when the whole set gives one for
  the page.
- `crawl-noindex-in-sitemap` and `crawl-sitemap-non-canonical` are not measured when there
  was no sitemap, or no listed page, to compare.
- `redirect-type` and `crawl-pagination-canonical` say in a pass what they looked at.
- `links-broken-fragment`: a script that compares one named fragment (`#login`) answers
  for that one only; the other missing targets are still reported.

**Images, mobile and accessibility**

- `mobile-interstitials`: a drawer moved off the screen (`translate-x-full`, `transform:
  translateX(100%)`) no longer counts as covering it.
- `a11y-aria-hidden-focusable`: a closed dialog, tooltip or panel, and a link that is
  itself `aria-hidden`, are not measured without a render instead of failing or passing
  unseen.
- `a11y-aria-labels`, `a11y-button-name`: the word an `aria-hidden` icon font draws with
  is no name; `role="textbox"` and other built fields need one; all unnamed buttons are
  counted, not the first eight.
- `a11y-heading-order`, `a11y-empty-heading`: headings that are hidden or have another
  role are left out, `role="heading"` counts, and an empty H1 no longer passes as "has
  content".
- `a11y-focus-visible`: a `:focus` rule for something that takes no focus is not reported;
  one that matches nothing on the page is not measured.
- `a11y-color-contrast`: without a render, inline colours that show no problem are not
  measured instead of passed.
- `a11y-touch-targets`: skip links and inputs hidden from sight at 1x1 px are not tap
  targets.
- `a11y-axe-*`: WCAG level AAA problems say so and come last.
- `a11y-redundant-alt` compares letters of every script; `a11y-link-text` accepts a tag's
  own name; `a11y-skip-link` names a skip link that leads to another address.
- `images-alt-present`: `role="presentation"` and `aria-hidden="true"` declare decoration,
  as `alt=""` does.
- `images-alt-quality`: finds unfilled placeholders (`[unpopulated]`) and machine-made
  ids.
- `images-dimensions`: a box named for its aspect ratio (`aspect-ratio-box`) holds its
  image's place.
- `images-size`, `images-responsive`, `images-modern-format`: files are asked for as a
  browser asks, and a weight impossible for the width in the address is confirmed with
  GET.
- `images-modern-format` says that its share includes SVG; `images-lazy-loading` no longer
  takes WordPress's 1x1 on an SVG for its size; `images-loaded-not-shown` leaves out
  statistics pixels.
- Accessible names and headings: what an inline `display: none` hides is left out; a menu
  level its button says is closed is not measured without a render.
- `a11y-focus-visible`: a focus style drawn on a part inside the control counts
  (Material's tabs).
- `images-alt-quality` finds camera names (`FLB_4394`); `images-filename-quality` accepts
  words after a camera's number.
- `images-figure-captions`: a figure needs a caption only when nothing else describes it:
  alt text on its images, a name of its own or `role="presentation"` is enough.
- `images-modern-format`: reads the format the server states for an address without an
  extension, says "not measured" when nothing states it, and leaves out old-format files
  under 8 KB (counted in the details).
- `images-dimensions`: an address used several times is judged tag by tag.
- `a11y-list-structure`: finds an `<li>` with another role (`role="none"`) in a plain
  list.
- `a11y-label-name-mismatch`: leaves out text for screen readers alone, and finds Chinese,
  Japanese and Thai words inside a name.
- `a11y-identical-links-purpose`: addresses that differ only in `utm_` parameters, or by a
  redirect the crawl met, are one destination.
- `a11y-aria-labels`, `a11y-aria-hidden-focusable`: parts hidden by a `hidden` or `d-none`
  class, closed Bootstrap modals and links an embed script replaces are not reported as
  problems.
- `a11y-empty-heading` reads the label of a link or icon inside;
  `a11y-form-multiple-labels` skips hidden controls; `a11y-table-headers` judges nested
  tables apart.
- `a11y-skip-link`: a page with more than 20 links before its content is no longer called
  simple because its menu is built of plain boxes.
- `a11y-link-text`: a pass says how many links have no text at all; `a11y-axe-media`
  ignores an empty `<blink>`.
- `mobile-font-size`: with a phone render, up to 5% of small text passes and is named;
  `a11y-touch-targets` skips clipped targets a pixel or two wide.

**Performance, JavaScript and HTML validation**

- A page that sends the browser on with a meta refresh is no longer compared with the page
  it leads to: the 11 `js-*` rules that compare raw and rendered HTML answer not measured,
  and `perf-dom-size` counts the page's own HTML.
- `js-ssr-check`: a page with almost no text in its HTML and scripts that may add it is
  not measured without a render (it passed); with a render that adds the text it warns.
- `js-rendered-title`, `-description`, `-h1`, `-canonical` say whether the raw HTML had
  the element, so the advice fits.
- `js-blocked-resources` reads robots.txt as Googlebot does (its own group, `Allow`, query
  strings) and counts a file once.
- `js-failed-requests` names failed data, script and document requests.
- `htmlval-lorem-ipsum` ignores code samples, and finds a phrase split by inline tags.
- `htmlval-missing-charset` checks the first 1,024 bytes, where the HTML standard wants
  the declaration. An `http-equiv` tag without a charset no longer counts as one.
- `perf-duplicate-js`: plugins and companion files (jquery-migrate, jquery.blockUI) are
  not second copies of the library.
- `perf-font-loading`: icon fonts are not asked for `display=swap`. Without a render, a
  page whose fonts could only be in external stylesheets is not measured (it passed). A
  render also finds Google Fonts imported from CSS without `display`.
- `perf-preconnect` no longer fails with "Invalid URL" on `//host` hints and `data:`
  images, and counts each origin once.
- `perf-lazy-above-fold` uses measured positions in a render: a lazy image below the first
  screen is no finding.
- `perf-dom-size` judges the rendered DOM when there is one. The stored metric stays the
  HTML's; the rendered counts are in `details.rendered`.
- `perf-image-encoding` lists an image once and falls back to transferred bytes.
- `perf-asset-cache-policy`, `perf-asset-compression` and the short-cache count skip
  `blob:` and `data:` files.
- The minify estimate reads nested template literals; it reported minified bundles as
  unminified.
- Images inside fixed or absolute boxes are no longer named as layout shift causes.
- `perf-render-blocking`, `perf-unused-js` and `perf-unused-css` word body scripts and uncompressed bytes
  as what they are.
- `perf-css-file-size` counts a stylesheet linked more than once as one file.
- `perf-font-loading` says how many external stylesheets it did not read for fonts,
  instead of calling the page's fonts optimized.
- `perf-video-for-animations` says that it did not check whether a GIF is animated, and
  has advice for a still one.
- `perf-font-loading` counts one file per `@font-face`: fallback formats and the preload
  of the same font no longer add to "font files", now called declared, not loaded.
- `perf-preconnect` no longer asks for a hint to an origin the page uses only for async,
  deferred or module scripts.
- `perf-minify-js`, `perf-minify-css`: inline code whose minifying would save 2 KiB or
  less passes and names the saving, the limit external files already had.
- `perf-lazy-above-fold`: without a render, a lazy image after a header that shows large
  images of its own is not called the hero; with one, a closed menu's icon is no longer
  taken for another copy of the same file on the first screen.
- `perf-dom-size`: the options of a closed list are not judged as children of one element.
  They get no layout box. They still count as nodes, and the stored numbers are the same.
- `perf-page-weight` says when the compressed size is an estimate.
- `perf-private-static-cache` and the `private-cache` flag leave out Google tags a site's
  own tag server writes per request.
- `js-rendered-description` says "empty" when the tag is there without a value.

**Structured data, security and technical**

- **Structured data is judged by Google's current requirements.** `schema-product` accepts
  a review or a rating in place of an offer, warns (no longer fails) when only the image
  is missing, reads a ProductGroup with its variants and skips products that are only
  named. `schema-video` accepts `embedUrl` or `contentUrl`, names its suggestions, and
  warns when `contentUrl` is the page's own address.
- `schema-organization` and `schema-local-business` read every schema.org subtype
  (NewsMediaOrganization, FurnitureStore), and `openingHoursSpecification` counts as
  opening hours. A shop that is only an offer's seller owes no address.
- `schema-entity-type-drift` no longer reports one node that has two types, and
  `schema-entity-id` no longer asks for an `@id` on reviewers and founders.
- `/gb/en/` is a homepage, and `/js/` is not one (`schema-breadcrumb`,
  `schema-organization`, `links-chrome-inbound`, `content-thin-vs-site`,
  `content-title-pattern`).
- `security-hsts` fails `max-age=0`, which switches HSTS off; `security-hsts-directives`
  is not measured then.
- `security-leaked-secrets` passes a Google OAuth client ID, warns (no longer fails) on a
  Google API key or a Firebase address, and finds OAuth client secrets.
- `security-cookie-flags` no longer asks for HttpOnly on CSRF tokens, which the page's
  script has to read.
- `security-protocol-relative` no longer counts `dns-prefetch` and `preconnect` hints.
- `security-sri` also covers Jetpack's CDN (`c0.wp.com`).
- `security-https-redirect` is not measured when the `http://` address gives no answer.
- `security-csp` no longer calls a policy "properly configured": `security-csp-xss` judges
  how strict it is.
- `technical-robots-txt-exists` fails when `/robots.txt` answers with a web page, and
  `technical-robots-txt-valid` then measures nothing. It knows `Content-Signal`,
  `Content-Usage` and `License`.
- `technical-sitemap-valid` is not measured on a site without a sitemap, which
  `technical-sitemap-exists` reports.
- `technical-www-redirect` passes when the `www.` form of a subdomain is an error.
- `technical-duplicate-ga`, `technical-duplicate-gtm` and `technical-consent-mode` see
  Google tags that a page's own script adds, in a rendered audit.
- **No answer to our own request is not a finding.** `technical-404-page`,
  `security-https-redirect`, `technical-www-redirect`, `technical-robots-txt-exists`,
  `technical-robots-txt-valid`, `technical-sitemap-exists` and `technical-sitemap-valid`
  are not measured (`could-not-verify`) when the request times out or the run's time ends
  first. An answer of HTTP 429 to the 404, http, www. or sitemap-exists check is not
  measured either.
- `schema-entity-conflict` compares logos among the pages of one language: a logo drawn
  for each language is no conflict.
- `schema-article` warns (no longer fails) when the headline is missing: Google requires
  no Article property.
- `security-csp-xss` is not measured for a policy that sets no script rules, as for a page
  without a policy; `security-csp` lists the missing directives.
- `technical-consent-mode` reads tags in scripts, frames and event handlers only, not in
  connection hints, links or text. It, `technical-duplicate-gtm` and
  `technical-duplicate-ga` see an ID written in a `data-` attribute.
- `technical-consent-mode` is not measured on a page that has only a Tag Manager
  container, because the consent default may be set inside it. A page that configures
  Google Analytics itself still warns.

**A personal site in two languages**

- `js-failed-requests`: a data request the browser cancelled (`net::ERR_ABORTED`), such as
  an analytics beacon still under way when the render ends, is counted apart
  (`cancelledCount`) and no longer fails the page. A request to an analytics host that
  does fail is a warning.
- `eeat-about-page` knows the about page of one person: "About me", "Hakkımda",
  "Über mich", "Qui suis-je" and the like, by text and by address.
- `eeat-contact-page` counts an e-mail address Cloudflare hid in the served HTML.
- `content-article-links` leaves the words and links of a `<pre>` out of the density, and
  gives their number as `codeWords`.
- `core-title-unique` and `content-duplicate-description` no longer compare a page with
  the versions its hreflang tags name.
- `schema-article` judges the page's own articles. List entries, translations and bare
  references that name an article of another page are left out.
- `a11y-button-name` accepts a name a script gave the button, when the page was rendered.
- The crawl no longer requests `/cdn-cgi/` addresses as pages.
- The coverage line names the first three URLs that answered 4xx or 5xx, and a stored
  audit keeps the first 50 (`coverage.errorPagesSample`).
- The markdown report of a stored audit counted the pages left over from its sample of
  five ("and 2 more" of 76 pages); it counts them all.
- When a rule failed on some pages and warned on others, the reports of a stored audit
  give both numbers: "39 of 76 pages (18 failed, 21 with a warning)".

**A form builder's marketing site**

- `images-figure-captions` leaves out an image its author hid from assistive technology
  (`aria-hidden="true"`, `role="presentation"`): a decoration laid over a described
  picture no longer makes the figure undescribed.
- `crawl-pagination-canonical` warns, and no longer fails, when a page of a filtered list
  names the list without the filter. `details.droppedParameters` lists the filters.
- The markdown report prints the values under Details as they are. It put a backslash
  before every dot and dash, so a copied URL did not open.

**A second look at both sites**

- `eeat-contact-page` no longer takes a price, a timestamp or a byte count for a phone
  number, an AI prompt for a contact form, or any element named `chat-…` for a live chat.
- `social-profiles` counts the `sameAs` of the person a `WebSite` names as its publisher.
- `schema-organization` and `schema-entity-id` leave out a person's employer and school:
  they are not the site's own organization.
- `redirect-javascript` leaves out an address changed only for a certain `#fragment`,
  which no crawler requests.
- `legal-cookie-consent` no longer passes a page for the words "GDPR Consent Form" in a
  framework's data, or for "preferences" inside a sentence that is a link.
- `perf-lazy-above-fold` counts and lists the lazy images the render drew on the first
  screen (`lazyImages`), not every lazy one among the first three.
- A finding of several pages shows the message of the first one; the reports say so.
- "Not measured" no longer says "reason not recorded" over checks that give their reason,
  nor asks for a render of a crawl that was rendered.
- A category in which nothing could be measured no longer counts as 0 in the overall score,
  which cost up to its whole weight. It is left out, and every report and the dashboard say
  "not measured" where they showed 0. JSON keeps `score: 0` with all its counts at 0.

**The crawl itself**

- A crawl no longer waits for hours on a host that keeps refusing it. After a few refusals
  (429 or 503) or unanswered requests in a row, the rest of that host's links and images
  are reported as not verified, with the reason. The run names the host at its end, and
  JSON lists it in `extras.crawl.givenUpHosts`.
- The time limit of the external link checks (`max_seconds`) also holds while other
  requests to the same host wait, or already ask the same URL.
- A link that redirects to a host asking for a pause no longer pauses the host it is on.
- Link and image checks keep their connection open. Every HEAD opened a new one, which
  made the checks slower and led to connection timeouts. Delays and requests at a time are
  unchanged.
- A link whose HEAD answers 404 or a 5xx, and whose confirming GET gets no answer, is not
  verified. It was called broken.
- A link of the site that got no answer is asked once more after the others.
- A crawl's image requests still under way when its pages ended are counted in
  `phases.imageChecks`.
- While links and images are checked, the terminal, the dashboard, the desktop app and
  MCP's `audit_status` say how far the checks are, and which host they wait for and why:
  it asked to slow down (with the seconds left), it does not answer, or it is asked at a
  slow pace.
- `Auditor` option `onLinkChecks`, told the same once a second.
- **`content-heading-unique` counts a heading once where each visitor meets it once.** Two
  copies of a block, of which the page's own `<style>` shows one on narrow screens and the
  other on wide ones, were called duplicates; only Tailwind class names were read. So was a
  copy of the H1 that is `sr-only` and `aria-hidden` at once, which nobody sees or hears. Two
  copies that some screen shows together are still reported. On four live sites 367 of 713
  warnings are gone, on pages with no other duplicate.
- **`content-heading-length` counts the characters of a heading that are seen.** The
  `aria-hidden` "#" of an anchor link and the line breaks and indents of the source were
  counted, so a heading of 70 characters was reported at 71. On four live sites 15 of 1,009
  warnings are gone and others give the right length.
- **`content-date-agreement` reads only the dates that go with the page's H1.** The dates of
  the related posts under an article were compared with its `datePublished` when their cards
  stood inside the same `<article>`. A page whose own date is another year is still reported.
  On one live site all 32 warnings came from such cards and are gone.
- **`content-hidden-text` leaves out text the visitor can open, and text that is in view.**
  It reported the text behind a "Read more" button, a tab, the result box of a calculator,
  text with a size of its own inside a `font-size:0` box, and blocks at `opacity:0` waiting to
  fade in. Text counts as shown on demand when a control names its `id`, or an inline script
  finds it by its `id` and shows or fills it. Text hidden with `display:none` that nothing on
  the page opens is still reported. On four live sites all 19 warnings were of these kinds and
  are gone.
- **`content-text-html-ratio` calls its numbers characters.** The message said "bytes" for
  counts of characters, which differ on any page with an accented letter. The numbers, the
  ratio and the verdict are the same.
- **`content-placeholder-text` knows an example in six languages, and an address pattern in
  documentation.** Only English words such as "for example" marked a `{{tag}}` as shown on
  purpose; "örneğin", "z. B.", "zum Beispiel", "par exemple", "por ejemplo" and "ad esempio"
  now do too. On a documentation page, a tag inside a full address
  (`https://example.com/{{app_id}}`) is the form of that address. On four live sites all 8
  failures were of these two kinds and are gone.
- **`content-unrendered-markup` no longer takes blanks, masked names or a lesson in Markdown
  for leftovers.** "A table for ___ at ___" and "A*** B***" were read as bold text, and an
  article that teaches Markdown was reported for its example. Three marks around words are
  still bold italics. On four live sites 7 of 17 warnings are gone; the other 10 are real.
- **`content-reading-level` and `content-keyword-stuffing` no longer say "this page is not in
  English (lang="en")".** A page that declares English, or no language, and has many words with
  other letters is said not to read as English. It is not measured, as before.
- `mobile-horizontal-scroll`, without a render, no longer counts elements that have no box
  on a phone (the desktop copy of a table in `hidden xl:grid`), nor boxes that an inline
  `clip-path` cuts away entirely. On four live sites 102 of its 105 warnings were about such
  a box; those pages are "not measured" now, and the other 3 count 3 tables instead of 6.
- `i18n-hreflang` and `i18n-hreflang-return-links` look for a page's self-reference at its
  canonical when that is another address; they asked for the wrong address to be added. A
  page listed only as `x-default` was told it is missing from its own set: `i18n-hreflang`
  now says so and names the code to add. On four live sites the message changes on 62 pages
  (all still warn), and one false `i18n-hreflang-return-links` warning is gone. The fix text
  of `i18n-hreflang-return-links` now describes what it checks.
- `core-canonical-attributes` no longer warns about `data-*` attributes, which frameworks
  write on every tag of the head and which change nothing: 60 pages on four live sites. Any
  other extra attribute is reported as before.
- A heading or title that holds only zero-width characters is empty to every rule that
  asks: `core-h1-present`, `core-title-present`, `a11y-empty-heading`, the title and heading
  comparisons and the rendered H1 and title checks. On four live sites `core-h1-present` now
  fails 3 pages whose H1 is a loading placeholder, and `a11y-empty-heading` finds empty
  headings on 4 more pages. Text that uses a zero-width joiner inside a word is kept as is.
- `url-tracking-params` and `url-internal-search` read what the page already says. A page
  whose canonical is clean is told to clean its links (47 pages on four live sites) or to
  keep that canonical (15 pages), not to add a canonical or a noindex. A noindex search page
  passes `url-internal-search`. `hsCtaTracking` is found; its capitals hid it.
- `url-stop-words` suggests no address when the slug has a negation or begins as a question,
  or when fewer than two words would stay: "do-not-sell-my-data" became "sell-data". On four
  live sites 13 of 14 warned pages lose a suggestion; the warnings stay.
- `url-slug-keywords` takes two letters at the end of a path as a word when the title or H1
  uses them, and calls `/xx` a homepage only when it names a language or a country. Two false
  warnings on four live sites are gone.
- `url-spaces` suggests hyphens only for a space in the path. A space in the query string
  passes when the canonical names an address without it; otherwise the message says where it
  is. `url-underscores` counts only underscores between words, not the one in `/_draft`. One
  false finding of each on four live sites is gone.
- **`images-size` asks with GET for a size HEAD does not state.** Many servers state
  one to GET only, and the rule said "No image server stated a file size". Such a file
  is now asked for once more, without reading its body: after every other image check,
  the files on most pages first, spaced per host and within `max_seconds` of
  `images-broken`. `images-responsive` and `images-modern-format` read the same sizes.
  On two of four live sites the rule was not measured on 967 pages for this reason.
  Replayed with the default 10 seconds and a server that states every size to GET, 50
  and 59 requests settle 840 of them, and `images-responsive` is measured on all 38
  pages it had left open on one of them. The checks take up to those 10 seconds longer.
  Where the time ends first, the message says so (`sizeNotAskedCount`) and no longer
  that the server states no size.
- **`social-og-image-reachable` fails an empty image file.** A share image of 0 bytes
  served as `image/png` passed. One page on four live sites. A file with an unknown
  header that is not empty still passes.
- **`images-background-seo` leaves out backgrounds search does not lose**: on an element
  hidden with `aria-hidden="true"` on it or around it, on a `<video>`, and of a file the
  page also shows as an `<img>`. All 12 pages it warned on across four live sites were
  such cases; they pass, with the number left out in `leftOutCount`.
- **`images-figure-captions` reads `aria-hidden` around an image too**, not only on it.
  Five pages of four live sites warned for logos inside a drawing hidden as a whole.
- **`images-filename-quality` sees a number behind the id of a CMS**
  (`6911e093344063818978aa61_1762239907357.png`), as it saw `1762239907357.png`. Six more
  pages warn on four live sites.
- **A homepage is never an article**, also when its JSON-LD says `Article`, as the
  templates of some help centers do. On two such homepages of four live sites,
  `social-share-buttons` and `schema-article-missing` are now not measured
  (`not-applicable`) and `eeat-editorial-policy` no longer warns.
- **`social-share-buttons` does not take a field of an API reference for a share
  widget**: an id like `body-is-image-sharing-enabled` passed one page of four live
  sites.
- **`geo-schema-drift`** no longer takes the name of an organization or of a video for
  the page's headline, nor a video's description for the page's. A parent company in the
  JSON-LD, or an embedded video, failed or warned on 78 pages of two live sites; none do
  now. The headline, author and description of the page's own node are still compared.
- **`geo-schema-drift`** reads every node of a JSON-LD script that is a list. It took the
  list for one node without a name and passed 220 pages of a live site unread.
- **`schema-required-fields`** no longer asks a page for the price and the rating of
  somebody else's app. An app a page is only `about` failed 51 integration pages of a
  live site; none do now. An app with the page's own name, or in `mainEntity`, is still
  checked.
- **`geo-agents-md`** no longer says that a missing file "returned an HTML document". A
  cache can answer a request for the first 16 KB with a 206 out of its stored 404 page,
  as one live site did, on 724 pages. An HTML 206 is asked again in full, and that status
  counts, for every check that looks for a file at a fixed address.
- **`geo-llms-txt`** advises creating `/llms.txt` and no longer offers a
  `<link rel="llms">` in its place: without the file the link ends in the same warning. A
  page's own link is still read.
- **`schema-entity-split`** shows a name as the page writes it, and compares letters of
  every script. Accented letters were cut out ("jos lvarez" for "José Álvarez"), two
  names that differ only in such letters were taken for one, and a name without a Latin
  letter was never checked.
- **`geo-content-signals` and `geo-rsl-license`** pass on a site without robots.txt and
  say that it has none, as they do for a robots.txt without the line. They said the file
  "was not fetched", on 289 pages of two live sites. A 5xx or no answer is still not
  measured.
- **`schema-video`** warns of an `embedUrl` that is a YouTube watch page (`youtu.be/…`,
  `youtube.com/watch`) and not the player: 19 pages of a live site.
- **`schema-article`** lists an article with two types, such as `Article` and
  `TechArticle`, once. It was counted as two, with the same missing fields twice.

**Accessibility, checked again on four live sites (7,408 pages)**

- `a11y-identical-links-purpose`, `a11y-aria-labels` and the other rules that read a link's
  or button's name no longer take the copy of a lazy image in `<noscript>` for its text.
  Two badges with one name and two targets looked different by their file names: 713 more
  pages warn. Linked images without alt looked named: 6 pages list all of them (40 where
  they said 1).
- `a11y-identical-links-purpose`: addresses that differ in tracking parameters (`ref` too,
  not `utm_` alone), in `http` and `https`, or in the spacing of a telephone number are one
  destination. 24 pages no longer warn. The message quotes the link as the page writes it;
  it was in lower case, which broke a Turkish `İ` in two. `a11y-link-text` does the same.
- `a11y-link-text` and `links-anchor-text` leave a generic word alone where it fits: "Link"
  on the page of a component called Link, and "Weiter" on the next page of a list. 51 pages
  no longer warn. "More", "here" and "read more" are never taken for the name of a page.
- `a11y-skip-link` counts the links of a sidebar inside `<main>` that come before the `<h1>`.
  478 documentation pages with more than 20 of them passed as "simple enough" and warn now.
- `a11y-video-captions`: an audio player without a transcript warns, and says a recording of
  the page's own text needs none; it failed for missing captions (166 pages). An `<audio>`
  without controls, such as a notification sound, is left out, and a video that is muted,
  looping and playing by itself has no sound to caption: 61 pages no longer fail. Embeds
  from `youtube-nocookie.com` are not measured, as other embeds are; 63 pages said they had
  no video.
- `a11y-label-name-mismatch`: a keyboard shortcut beside a label (`⌘K`) is not part of it,
  and a button in a closed dialog is skipped. 104 pages no longer warn. The visible text is
  listed with a space between two elements ("4.5 141 reviews").
- `a11y-empty-heading` finds a heading that holds only `aria-hidden` text or a character
  that draws nothing. 143 more pages fail.
- `a11y-color-contrast`, without a render: light grey text on a dark inline background is not
  reported, nor is text on a gradient as text on an image. 9 of 16 pages no longer warn, and
  3 list half as many.
- `a11y-table-caption` accepts `aria-label` and `aria-labelledby` as the name of a table. 8
  pages no longer warn.
- `a11y-svg-img-alt` skips a drawing the markup does not show (4 pages), `a11y-redundant-alt`
  a label a screen reader does not read (3), and `a11y-heading-order` the headings of a box
  hidden by its class, such as a closed dialog (2).
- `a11y-focus-visible` counts a field once when both `.field` and `.field:focus` remove its
  outline. 42 pages list one problem less.
- `a11y-landmark-regions` advises a label for each `<nav>` where that is all a page lacks; it
  asked for regions the page had. `a11y-autocomplete` says its token is needed where a field
  asks for the visitor's own data.
- **`links-depth` counts clicks only.** A page that only an hreflang, a `rel=next` or a
  canonical names was given a depth, as if that were a link, and a link that goes through a
  redirect gave none to the page it leads to. Depth is now counted over followed links when
  the crawl is over; a redirect is no click. A page no such link leads to has no depth and is
  not measured, except on another host with a home page of its own, where the clicks count
  from there. On three live sites 56 findings were about pages no link leads to, 3 more were
  too deep by our count only, and 20 pages that are too deep are now found. Compare may show a
  changed depth once.
- **`links-inbound-anchor-text` knows `/blog/2` as a page of a series,** when its
  `rel=prev`, `rel=next` or canonical says so; only `?page=2` was known. It does not judge a
  noindex page, or one whose canonical names another page. On two live sites 331 findings
  became 22: 91 were page numbers, 218 noindex pages.
- **`links-orphan-pages` does not call a page an orphan when its canonical names another
  page:** that is the page to link to. On one live site 12 of 25 findings were such copies.
- **`links-anchor-text` passes a word that is its target's name:** "Page" to
  `/components/page`, or to a heading that reads "Page". Only words that can be a name (page,
  link, website) count; "More" to `/more` is still reported. On one live site 101 of
  139 findings were such links.
- **`links-redirect-chains` leaves "Sign in with …" links out.** They go by a temporary
  redirect to another host's sign-in page, at an address made for that visit, and the advice
  was to link to that address. A permanent redirect still counts. On one live site 38 of 125
  findings were this link.
- **`links-dead-end-pages` and `links-internal-present` are not measured (`needs-render`) on
  a page a script fills, when it was not rendered.** They said that it has no links, which
  the served HTML cannot tell. The signs are those `js-ssr-check` reads. On two live sites 18
  of 73 pages were such shells, in both rules.
- **A misspelt `http(s)` (`ttps://`, `httpshttps://`) is called a misspelling, by
  `links-invalid` only.** `links-non-http-protocol` said that browsers hand such a link to
  another program. Both of its findings on one live site were misspellings.
- **`links-external-redirect` no longer offers an address that is not the link's new one.**
  Permanent share addresses (`youtu.be`, `wa.me`, `doi.org` and six more hosts) stay as they
  are; general shorteners still count. An error page or a bot check a link ended at is listed
  in `errorPageRedirects`, not offered as the address to link to. A share button that carries
  the page's address without its query is known as one. On four live sites 150 of the listed
  redirects were share addresses or error pages; 116 pages had no other finding.
- **A HEAD that is redirected to an error page is confirmed with a GET,** whose answer counts:
  some servers refuse only the HEAD that way.
- **`links-external-valid` asks a link that answered 500, 502 or 504 once more** after the
  other links, and the second answer counts. A 5xx that stays is called a server error; the
  advice said that the page no longer exists.
- **`links-broken-internal` calls a link to a host name that does not resolve, or that
  refuses the connection, broken,** as `links-external-valid` does. A crawl kept every failed
  request as a network error, so such a link was only "could not be verified". A timeout still
  is.
- **The stored links of an audit agree with the rules.** An internal link that answers 401 or
  403 is `unverified`, not `broken`; a link that was not checked says why (time limit, number
  limit, checks turned off); and a 503 is called unavailable, not rate-limited.

**Performance and security, checked on four live sites**

- **`security-leaked-secrets`** took an email link with `https://` put before it
  (`https://mailto:ann@example.com`) for a user name and password. It no longer does, nor
  for `tel:` and `sms:`. All three findings on the four sites were this.
- **`perf-js-file-size`** told pages to move scripts to a file, and to split bundles, for
  data the framework sends with the page (React Server Components, React Router loaders).
  The message and `pageDataBytes` now give that data apart, and the advice is to send
  less of it. Verdicts and limits are the same. On all 2,135 pages it reported, less
  than 50 KB was left without that data.
- **`perf-lcp-hints`, `perf-lazy-above-fold`** and **`perf-dom-size`** passed a page whose
  HTML is a shell scripts fill ("The page has no image…"). Without a render they are now
  not measured there, reason `needs-render`: 54 pages. A shell that is over a limit as it is
  still warns or fails.
- **`perf-page-weight`** estimated the compressed size with gzip also for a server that
  answers with Brotli, which came out larger than what it sends. It uses Brotli when the
  response did, and the message names the method. 64 warnings are gone, and the 41 on
  pages over the limit with Brotli too remain.
- **`perf-font-loading`** counted each `unicode-range` file of a font as a font. The files of
  one family, weight and style now count once; `fontFileCount` has the number of files.
  64 pages with three fonts in 15 files no longer warn.
- **`perf-minify-js`** joined a page's scripts before it looked for comments, so `/*` in a
  string of one script could pair with `*/` in a later one, and code was called a comment.
  Each script is now read by itself. All 65 findings on the four sites were this.
- **`perf-video-for-animations`** missed a GIF behind an image service
  (`/_next/image?url=…`), on 32 pages. The message says that such a GIF is likely
  animated, not certainly.
- **`perf-lazy-above-fold`** took a cover shown as a small picture in a list for the first
  large image. An image of no written width whose class says `thumb` is no longer
  one (four pages).
- **`security-external-links`** gave the HTML inside a `<noscript>` as a link's text, on 1,201
  pages. It gives the text a visitor sees, or the alt text of the link's image.
- The fix text of **`security-mixed-content`** suggested protocol-relative URLs, which
  `security-protocol-relative` asks to remove. It asks for `https://`.
- **A web page served at `/sitemap.xml` is no sitemap, and all sitemap rules say so.** An
  app that sends every address to its sign-in page passed `technical-sitemap-exists`,
  while `technical-sitemap-valid` called the page broken XML, `crawl-sitemap-domain` an
  empty sitemap, and the two limit rules an index. Now `technical-sitemap-exists` fails and
  names the web page, and the others leave it to that rule. When robots.txt names a web page and
  there is another sitemap, `technical-sitemap-valid` still fails the named one. On four live sites
  this changed 63 pages of two hosts.
- **`crawl-sitemap-non-200` reads a sitemap that lists `http://` addresses of an https
  site.** It said that none of the URLs was one the crawl requests. It now reads each at its `https://`
  address and says so (`readUnderCrawlScheme`). On one live site it judged 455 listed pages
  in place of none, and found the one that answers 404.
- **`technical-4xx-non-404` tells the site's own 403 from the page of a bot protection
  service.** It told the owner to check server permissions for an answer only this audit
  was given. That answer is now not measured (`could-not-verify`), and the text says to check that
  search engine crawlers are let through. On four live sites this was the case on 20 of the 20
  pages that answered 403.
- **`crawl-isolated-url` fails a page that only links to itself.** It was not measured, with
  the text that the crawl's records disagree. On four live sites that is 30 pages.
- **`crawl-blocked-resources` no longer takes a rule for one named file
  (`Disallow: /assets/chat*.js`) for a rule about all JS files.** In a folder that usually holds
  scripts it is still listed, off the score. On one live site this took 141 pages off the
  score of the rule.
- **`technical-robots-txt-valid` passes an empty robots.txt, and one with only comments.** It
  failed them for having no User-agent line, which RFC 9309 does not ask for. The text says that the
  file is empty, in case it should not be. On one live site this was 2 pages.
- **`technical-404-page` says where a missing page is sent.** When it redirects to a
  sign-in page that answers 200, the text names that page, and the advice is to answer 404,
  not only to design a custom page.
- **`technical-consent-mode` takes no code sample for a Google tag.** An article that shows a
  `gtag(` call, repeated in the data the framework ships with the page, was asked for a consent
  update. A call counts only in a script that runs; tag addresses and IDs count anywhere, as before.
  On one live site 2 of 3 warnings were such articles.
- **A reply in a forum topic is no page of a list.** `/t/topic/107/2` with the canonical
  `/t/topic/107` was read as page 2 by every rule that asks. When the path before the
  number ends in a number too, only a next/prev tag or a page parameter makes it a page of a series.
  On one live site this ended 2 warnings in each of `crawl-pagination-canonical` and
  `crawl-pagination-orphaned`.
- **The advice of `crawl-pagination-orphaned` is about its finding**, the missing
  `rel="next"` and `rel="prev"` tags. It asked for links from the list page, and did not say
  that Google no longer uses the tags.
- **`crawl-hreflang-reciprocity` does not ask for return tags to a copy of a page.** An
  address with a parameter (`/a?ref=1`) whose canonical is `/a` was told that the other
  languages should annotate it. When they annotate its canonical, it is not compared
  (`not-compared`); a target that annotates neither address still warns. On four live
  sites all 883 warnings were such copies.
- `crawl-hreflang-to-noindex` says when every annotation points to the page itself. It said
  that the other targets were not crawled, and there were none.

- **`eeat-physical-address` and `eeat-terms-of-service` tell a shop by the parts of its page,
  not by an icon.** An icon of a cart or a store, a chart and a colour class with "store" in
  its name made documentation and app pages shops that lack an address or terms. On four live
  sites 2,586 address warnings and 9 warnings about terms are gone.
- `eeat-physical-address` reads an address on a "Trail". One page was warned about the address
  it shows, 376 more were not measured, and 765 passed with "No physical address found".
- **`eeat-author-expertise` looks at every author element for the bio**, not at the first
  alone, which is often a name at the top of the post. On an article, the author's own page
  on the site, named in the author markup or linked with `rel="author"`, counts as a sign too.
  On four live sites 830 of 832 warnings are gone.
- **`eeat-citations` no longer counts buttons as sources**: those that hand the page to a chat
  assistant, share it on WhatsApp or LinkedIn, or add the site to the reader's preferred
  sources. On two live sites 289 articles were warned about external links they do not have,
  and the count was too high on 249 more. Links to the European Union (`europa.eu`) and to WIPO
  count as authoritative, which ends 6 more warnings.
- **`eeat-about-page`, `eeat-contact-page`, `eeat-privacy-policy` and `eeat-terms-of-service`
  are not measured on an empty shell**: a page a script fills, without one link in its HTML,
  audited without a browser. They said that the link was missing. This concerns 43 pages of two
  live sites. A page the server wrote keeps its warning.
- `eeat-contact-page` no longer accepts the contact page of another site, such as that of an
  app's maker in an app listing: 69 pages of a live site that passed are warned. Other hosts of
  the same domain, and hosts the crawl covers, still count. It knows the Italian "Contattaci".
- `eeat-editorial-policy` no longer takes a date ("Last update: ...") or a QR code's "Error
  correction: ..." for a corrections policy. 59 articles on four live sites passed by them.
- `eeat-privacy-policy` no longer accepts an article on how to add a privacy policy, a
  document that names a privacy law, or another site's policy linked from the text; one hosted
  elsewhere and linked from the footer still counts. 8 pages on two live sites are now warned.
- `eeat-author-byline`, `eeat-author-expertise` and `eeat-content-dates` know the names of
  legal pages in seven more languages, and ask no author or date of them.
- `eeat-disclaimers` and `eeat-ymyl-detection`: "verdict" and "insurance" need another term
  of the same field beside them. An API field, a component and a delivery term made pages legal
  or financial advice. 4 warnings on three live sites are gone.
- **What a script may add is no longer called missing.** A page whose HTML is an empty shell
  that a script fills was failed for having no H1, no `<main>`, no headings, no landmarks and
  no social profiles, on top of `js-ssr-check`, which reports the shell itself. Without a
  render these five rules now say `not-measured`, with the reason `needs-render`. A page of
  which the server sends any link, heading or `<main>` is judged as before, and so is the
  `<head>` of a shell.
- **A documentation theme's menu inside `<main>` is no longer the page's text.** A list of
  15 or more links that stands before the box of the H1 is left out, as one beside `<main>`
  already was; a list after the title stays, so an index page keeps what it is about. The
  menu filled the 500 words `content-duplicate-near` compares: on four live sites it called
  135 different help articles "100% similar", and now none. `content-article-links` no
  longer counts the menu's links (33 articles were "too dense"), `content-heading-hierarchy`
  no longer starts the page at the menu's headings, or at one that is neither drawn nor read
  out (114 findings gone), and `content-word-count` finds 56 short help pages it had passed.
- **The content of a `<template>` is not counted as text**, unless it is a declarative
  shadow root. API pages read as 2,600 to 8,300 words longer than they are. A page whose
  markup says `APIReference` beside `TechArticle` is no article: `content-article-links`
  no longer asks 59 such pages for more links, and the rules about authors and dates leave
  them alone. `content-word-count` now sees 6 that hold only "Page not found".
- **`content-duplicate-near` no longer calls two endpoints of a reference alike for the code
  samples they share**: the text without `<pre>` has to be as similar too. On four live
  sites 43 such findings are gone. Pages with the same text beside their code are
  still found, and no page is found that was not before.
- **`content-duplicate-near` no longer tells pages linked with hreflang to link them with
  hreflang**, nor that they compete. The finding stays: the text was not translated, and it
  says so (about 1,630 findings on four live sites).
- **`content-duplicate-h1` lets pages that name each other in hreflang share an H1**, as
  `content-duplicate-description` does. A person or a product has one name in every
  language; 290 of 569 findings on four live sites were such pairs. An H1 of invisible
  characters is not measured, as an empty one is.
- **`content-word-count` and `content-thin-vs-site` leave the forms for a lost password and
  an activation mail alone** (40 pages on four live sites were told to grow to 300 words).
  Links to them count as links to a visitor's own pages in the other rules too.
- **The empty shell of an application is not measured without a render**, where it was
  "0 words": an empty root element, a script and no text. `content-word-count`,
  `content-thin-vs-site`, `content-duplicate-near` and `geo-content-structure` say so.
- **`content-thin-vs-site` compares a page with the pages of its own host** in a crawl of
  several. A help article was held to the median of the blog, 3,060 words where the help
  articles have 280. Short pages that another host's median hid are found now. An address
  under `/docs/` no longer makes a page an article or a product.
- `core-h1-present` and `a11y-empty-heading` do not call a heading empty that its page marks as
  loading (`aria-busy="true"`), and `content-thin-vs-site` holds no page to a median under 100 words.
- **Timings from the render are not called a slow server when a second measurement says
  otherwise.** On four live sites 49 of 65 `cwv-ttfb` failures were pages whose first byte
  took over 1.8 s in the render and 0.8 s or less in the audit's own request. `cwv-ttfb` is
  then not measured and gives both numbers; so are `cwv-fcp`, `cwv-lcp` and
  `perf-lcp-subparts` where the value would be good without that wait (48, 41 and 41 pages).
  A page slow in both keeps its finding, and no threshold changed.
- `a11y-axe-*`: a violation only WCAG Level AAA asks for warns; it failed when axe called it
  serious. On four live sites 1,012 failures of `a11y-axe-other` are 71, the others warnings.
- `a11y-touch-targets`, at a phone's width, exempts a link in a sentence whose words are split
  over several elements, and measures a checkbox or radio button with its label. A menu of
  links is not taken for a sentence.
- `js-failed-requests` counts a request the page called off apart when the same address
  loaded afterwards or its frame was replaced, or it was a video the player had enough of; a
  script that never came still fails. `ping`
  requests, addresses that are not http(s), Cloudflare's `/cdn-cgi/rum` and the checks of a
  Turnstile challenge are counted apart too. A font host's stylesheet and an error-tracking
  host warn, as a font and an analytics host do, and so does Google Analytics' `/g/collect`
  sent through the site's own address.
- `js-rendered-title`, `js-rendered-description`, `js-rendered-h1` and `js-rendered-canonical`
  leave an element the HTML never had to the `core-*-present` rule that already reports it,
  and a noindex page is not asked for a canonical. On four live sites 44 failures were such copies.
- `perf-asset-compression` knows the two encodings that use a shared dictionary (`dcb` and
  `dcz`); a file sent that way was listed as not compressed.
- `images-loaded-not-shown` counts a file once, and not when another image that loads with
  the page shows it. The logo of a menu shown twice was called downloaded for nothing.
- `legal-cookie-consent` said a page had no cookie banner when the render was read before the
  banner came. Now a script of the page that names one leaves the page not measured, with the
  name and the file; so do scripts that could not be read. Without a render, a page whose
  scripts may add a banner is not measured whether or not its HTML loads a tracker. On one
  live site 478 of 696 warnings were such pages, and the 218 pages without a banner keep theirs.
- `perf-response-time`, `cwv-ttfb` and `technical-timeout` judged a page by what the line was
  like while the crawl ran. A page that came out slow is now requested once more when the crawl
  is over, alone and at the crawl's pace: at most 100 pages and two minutes. When it answers in
  good time then, it is not measured and the message gives both numbers. When it does not, the
  second reading decides, and both are given. `cwv-lcp`, `cwv-fcp` and `perf-lcp-subparts` read
  it too, where only that wait made the paint slow.
- `links-external-valid` called links broken that every visitor can open. The checks of links
  asked for the language `*`, which no browser does and some servers answer with a 500, so
  asking again did not help; they now ask for the language a page request does. A 5xx that
  stays on somebody else's site is listed as could not verify. It is still broken on a host of
  the audited domain, and 404, 410 and a domain that does not resolve are broken as before.
- A sitemap that lists `example.com` for a site on `www.example.com`, or the other way round,
  still lists its pages. `crawl-sitemap-orphan-urls` and `crawl-indexable-not-in-sitemap` called
  every one of them missing: on one live site 108 "orphans" were 7, and 98 pages were told to
  join a sitemap they are in. What is wrong there is said once: `crawl-sitemap-domain` warns
  that the sitemap lists a host that redirects to the site's, which no rule said before. The
  other checks that hold the sitemap against the crawl read the two hosts as one as well.
- `url-repetitive-path` failed `/2026/12/12/`, the twelfth of December, and told the site to
  remove a segment. The month and day after a year are no repetition; `/blog/blog/` and
  `/12/12/` fail as before.
- `url-slug-keywords` asked one version of a language homepage (`/en/6.1/`) for keywords, 28
  pages of one live site. It passes like the homepage it is; a number without a dot does not.
- `url-non-ascii` advised to replace the letters of a published address with ASCII ones, against
  Google's own advice to use words in the audience's language. It still warns, and now says to
  keep the address and write it percent-encoded.
- `url-parameters` called `type[]=a&type[]=b` malformed, which works. It says that the URL
  repeats a parameter, of which a search engine may read only one value; "malformed" is kept for
  a second `?`. The verdict is the same.
- Six rules read `noindex` with a pattern of their own: `core-canonical-to-noindex`,
  `crawl-noindex-in-sitemap`, `crawl-pagination-noindex`, `crawl-schema-noindex-conflict`,
  `crawl-indexability-conflict` and `i18n-hreflang-to-noindex`. They missed `content="none"` and
  a second robots tag, and took `X-Robots-Tag: otherbot: noindex` for Google's. All of them, and
  `core-nosnippet`, now read the directives the way the crawl does.
- `crawl-hreflang-incoming-conflict` failed a page the others call `de` and `de-AT`, which
  Google allows and `i18n-hreflang-conflicting` passes. Both ask the same question now: only
  codes of different languages are a conflict.
- `technical-sitemap-valid` called a sitemap with an unescaped `&` valid XML, which no parser
  reads. It warns of that, of a `<url>` that is not closed and of one without a `<loc>`.
- `links-onclick` failed a card whose click opens an address the page also links, in the card's
  own title for one. It passes when every address in the handler is written out in full and
  linked on the page; one put together with a variable still fails.
- `links-redirect-chains` listed a checkout link that sent the crawler, whose basket is empty,
  to the basket. A temporary redirect to a page of the visitor's own is left out like the one
  to a sign-in form; a permanent one is reported, whatever it leads to.
- `links-inbound-anchor-text` called "Notes" generic text when the fault was that one page gives
  it to several others. It says so, and names some of them; the verdict is the same.
- `links-external-count` counted a site's own language hosts as external links. Links to another
  host of the same registered domain are counted apart, in `ownDomainLinks`.
- `links-invalid` reported the last step of a breadcrumb, a `#` link that carries the page's own
  H1. That link says "you are here"; every other `#` link is listed as before.
- `links-nofollow-appropriate` knew paid links by English labels alone. It reads "Sponsorlu
  bağlantı", "Reklam:", "Anzeige:", "Gesponsert", "Sponsorisé", "Patrocinado" and "Sponsorizzato"
  as well.
- `perf-font-loading` asked for `font-display` on a font embedded in the CSS as a `data:` URI,
  which no text waits for: 68 of 68 pages of one live shop. It counts such fonts apart; a face
  that names a file too, or a real font beside it, is judged as before.
- `perf-page-weight` estimated the compressed size of a page whose response said it. It takes
  the `Content-Length` of a compressed response first, and says that it is no estimate; 21 of 68
  pages of one site were warned of for the 7-11% the estimate was over. The limits are the same.
- `perf-lazy-above-fold` named the placeholder of a lazy loader ("loading.gif"). It names the
  image that is shown.
- `security-obfuscated-script` called readable loaders obfuscated, 68 of 68 pages of one live
  shop: entropy does not tell hidden code from minified code. It now also asks for a sign: a
  long base64 or hex string, whole or in pieces, letters written as `\x` escapes, `_0x` names, a
  packed `eval` or a list of character codes, and names it. `Function("return this")` no longer
  counts as an eval.
- `security-x-content-type-options` failed `nosniff, nosniff`, a header sent twice. A browser
  reads the first value, so it passes; `foo, nosniff` fails.
- `security-csp-xss` said that a policy with `data:` in `script-src` restricts scripts. It fails
  like `https:` and `*`: `<script src="data:...">` runs whatever is written in it. Not beside
  `'strict-dynamic'`, which makes browsers ignore it.
- `security-brand-impersonation` warned of a site's own sign-in host, of a known sign-in service
  and of an article called "How to sign in with Google". It asks for the button itself, and
  passes the site's registered domain and eight such services.
- `security-form-https` read the `action` of a form and not the `formaction` of its button,
  which replaces it. Both are checked, and `formmethod` with them.
- `security-mixed-content` missed images in a `srcset` or `<picture>`, which browsers block, and
  what a `<style>` imports or loads; and it failed pages whose Content-Security-Policy has the
  browser load everything over HTTPS (`upgrade-insecure-requests`). Those pass, with the list.
- An address with its scheme in capitals (`HTTP://`) went unseen in `security-mixed-content` and
  `redirect-resource`, and `url-http-https-duplicate` compared it as another scheme.
- `redirect-javascript` finds `<body onload="location='/new'">`, and a function that such an
  `onload` calls.
- `redirect-resource-loop` counted every step a browser took around a loop, 18 "page resources"
  for one script. Requests that share an address are one loop.
- `cwv-inp` asked for `--simulate-interaction` on a run that had it. A page that is never idle
  gave no value, because the metric waits for a quiet moment: the slowest interaction is now read
  directly, and when the browser reports none at all the message says so. INP is still not scored.
- `url-http-https-duplicate` and `core-canonical-http-mismatch` no longer advise changing an
  `https://` canonical to `http://` on a page still served over `http://`: they say to serve the
  page over HTTPS and redirect the `http://` address there.
- `legal-cookie-consent` names the tracking scripts it found, by host or address without the query
  string, in its message and in `details.trackers`. It also says that it did not check whether they
  set cookies, since some analytics work without any. When it warns is unchanged.
- `js-failed-requests`: **a file of the site's own that is missing on most of its pages is a
  fault of the whole site.** A crawl called a font that answered 404 on every page a
  "non-critical" warning. A stylesheet, script, image or font of the site that answers 404 or
  410 on more than half of the pages a crawl rendered (five at least) now fails, and the
  message names the file and counts the pages. Other sites' files, cancelled requests and a
  file missing on a few pages stay as they were. Of four live sites it changed one: 86 of 88
  pages went from a warning to a failure, JavaScript Rendering from 97 to 94, and the overall
  score, 96, did not move.
- `perf-asset-cache-policy` **judges a file named by a hash of its content.** Sent with
  `no-cache` or `must-revalidate`, such a file (`app-Bbl3T5xM.js`) was left out as a choice
  made on purpose, although it can never change under its name. It is now listed when it
  cannot be reused for 30 days, with a year and `immutable` as the advice. Files without a
  hash, and files sent with `no-store` or `private`, are left alone as before. On the 28,661
  file names found in the pages of fourteen live sites no word, date, version or size was
  taken for a hash.
- `js-failed-requests`: **"nobody is signed in" is an answer, not a failure.** A script that
  asks its own site who is visiting (`/api/me`, `/auth/session`) is told 401 in every audit,
  and the page failed for it. Such an answer is now counted apart. A 403, and a 401 for any
  other address, still fail: content behind a sign-in is missing for a crawler too.
- `js-failed-requests`: a measuring tag of another site that the page's own
  Content-Security-Policy refused is a warning, no longer an indexing-critical failure. It
  takes both, the refusal and a host named for analytics, metrics or telemetry; any other
  script the policy refuses still fails.
- `js-failed-requests` says what each kind of failure costs the page. The impact named a
  missing script and stylesheet whichever had failed, and said nothing of a refusal by the
  page's own policy.
- `images-oversized-delivery` **says how many images it did not judge.** Lazy images the
  render never scrolled to have not loaded, and a page with 7 of 24 images loaded passed as
  if all had been checked. A single-page audit now reads the size of the first 20 such files
  from the start of each, one request a file at most, and judges them; a crawl makes no
  request and counts them. When no image had loaded the rule is not measured.
- `images-oversized-delivery` no longer counts an image among those "served at about the size"
  when it has more pixels than the page needs and the server gave no `Content-Length`. The
  message says so, and with no other image to judge the rule is not measured.
- `schema-required-fields`: an app with only its rating and review missing was reported as
  missing a required field. The message now says that its required fields are there and that
  it is not eligible for Google's rich result without a real rating or review.
- `geo-llms-txt` names the one address it asked for, `/llms.txt` at the root, and what that
  answered, where it said that the site has no llms.txt.
- `geo-ai-bot-access` takes ClaudeBot and Amazonbot for training crawlers, as their operators
  document them. A site that kept them out was told an AI answer engine was blocked, while the
  crawlers that do answer users were let in. Claude-SearchBot and Claude-User stay answer engines,
  and Amzn-SearchBot and Amzn-User are new among them. On two live sites 167 pages no longer warn.
- The E-E-A-T rules know more ways a page names its own pages: an about page by the site's name
  ("About Example") or on another host of the domain, Kurdish about and contact links, Dutch
  privacy and terms links, and a footer page "Legal and Privacy". On three live sites 129 warnings
  of a missing link were wrong, and 24 are now not measured.
- `eeat-about-page` and `eeat-contact-page` say that this page has no such link, and to link the
  page if the site has one. They asked for a new page where only the link was missing.
- An author or a publisher that JSON-LD gives by `@id` alone is read from the node that declares
  it. `eeat-author-expertise`, `eeat-author-byline` and `social-profiles` missed names, author
  pages and social accounts that were in the page: 148 wrong warnings on three live sites.
- `eeat-author-expertise` and `eeat-author-byline` no longer take customers who wrote product
  reviews, or a `<link rel="author">` to `humans.txt`, for the author, and `eeat-author-byline`
  reads a "Posted on ... by ..." line under the title.
- `eeat-terms-of-service` no longer takes a comment in highlighted code, a comment icon, a post's
  subject classes or "Sign Up" in a headline for a sign of user accounts or user content.
- `eeat-content-dates` reads a visible date with the day before the month, and month names in any
  script ("31 May 2022", "31 Mayıs 2022"). Only "May 31, 2022" was read.
- `eeat-physical-address` reads the footer of a page that names it in a class or an id only. A shop
  with its address there was told on all 68 pages that it had none.
- `eeat-affiliate-disclosure` no longer reads `utm_source=partnerships` as an affiliate link. One
  sponsor's banner had caused 95 warnings.
- `eeat-citations` counts the external links inside `<main>` where the page has one, not a survey
  beside it, and knows four medical journals.
- `eeat-disclaimers` asks no legal or financial disclaimer of a page marked NewsArticle, and its
  advice now starts with "If this page gives legal advice".
- `eeat-nap-consistency` and `schema-entity-conflict` compare names, addresses and phone numbers
  whatever their accents, case, script or punctuation. "Öz" and "Üz" were one firm, a name in
  Cyrillic was never compared, and one number in two spellings was a conflict.
- `schema-faq` accepts a single Question or Answer without a list around it, which JSON-LD treats
  as the same thing.
- `schema-review` warns when a rating is outside its scale (1 to 5 unless the markup says
  otherwise) or has a decimal comma. It called 9 of 5 properly configured.
- `schema-article-missing` leaves an article whose JSON-LD does not parse to `schema-valid`, and
  no longer asks for a second block of markup.
- `schema-organization` says which nested Organization has no name.
- `social-og-url-canonical` resolves a relative `og:url` as it does a relative canonical; two equal
  addresses were called different.
- `geo-pay-per-crawl` accepts the `Payment-Required` header of an x402 answer as payment terms.
- **The page's own text leaves out what is closed when the page opens**: a closed `<dialog>`,
  a `popover`, a hidden window, banner or form, a cookie notice, a template under `v-cloak`
  that no script has drawn, and the menu before the title of a page without `<main>`. They
  were counted as content, and their headings as the page's. On 14 recorded sites 91 pages
  are no longer told their headings repeat, 62 that a heading level is skipped, 97 that a
  template shows and 97 that text is hidden. `content-word-count` now warns on 31 pages and
  fails 361 that such text had lifted over its limits; 348 of those are lists on one site
  whose closed filter window held 66 to 68 words. `a11y-form-labels` still counts these
  fields in its total and asks no label of them (19 failures are warnings).
- `content-title-pixel-width` and `content-description-pixel-width` measure Arabic and Hebrew
  by the width of their own letters, which are narrower than the average they were given.
  On an Arabic site 34 titles and 18 descriptions were reported as too long, or as worse than
  they are.
- `a11y-table-headers` and `a11y-table-caption` leave out a table that lays out navigation
  (previous, up, next). It was asked for headers and a caption on 22 recorded pages.
- `a11y-axe-frames` and `a11y-axe-media` report two frames with one title, and audio that
  plays by itself with no way to stop it. axe-core files both under "needs review", which was
  never read, so the two groups passed such pages. They warn, and never fail for it.
- `<style media="screen,print">` and an `@media` list are read as the screen's rules. They were
  taken for a condition that may not hold, so sizes and `display: none` in them were not seen.
  `mobile-horizontal-scroll` leaves out an element the page does not draw on a phone (2
  recorded pages), and `images-dimensions` the fallback image inside a `<video>`, `<audio>` or
  `<object>`.
- Seven accessibility rules read more of what the page says. `a11y-aria-hidden-focusable`
  leaves a window that a dialog script opens (`data-a11y-dialog-hide`, `data-micromodal-close`)
  to a render (68 false failures). `a11y-skip-link` accepts a link to an `<h1>` in the header,
  past the menu (9 pages). `a11y-label-name-mismatch` does not take a counter in its own element
  for part of the label (100 pages). `a11y-color-contrast` knows WordPress's background classes
  (23 pages). `a11y-aria-valid` knows the roles `comment`, `mark` and `suggestion` (3 pages).
  `a11y-svg-img-alt` asks no name of a drawing inside an `aria-hidden` box, and
  `a11y-presentation-role-conflict` now sees elements that take focus without a `tabindex`.
- `content-meta-in-body` warns, and says to delete the copies, when every tag it finds in
  `<body>` repeats one `<head>` has. It failed and asked to move them there (102 pages of one
  recorded site). A tag only `<body>` has still fails.
- `content-mojibake` finds broken text in more languages: `Ä°letiÅŸim`, `Ã–ffnungszeiten`, and
  Cyrillic. It knew the small letters of Western Europe only.
- `content-broken-html` does not say an image has no source when a script binds one (`:src`,
  `v-bind:src`, `[src]`, `ng-src`). On 100 recorded pages one wrong item leaves the list.
- `content-article-links` advises adding links or removing them, whichever the page needs.
- `images-background-seo` counts files: one loading picture behind thirty products is one
  background image (`elementCount` has the number of elements).
- `images-filename-quality` accepts a screenshot whose name says what it shows
  (`screenshot-editor.png`) and does not judge an address that ends without a file name (11
  recorded pages). The names a phone or a Mac gives a screenshot are still reported.
- `htmlval-base-url` accepts a `<base>` that sets only a `target`, as HTML does.
- `i18n-hreflang-lang-mismatch` takes `no` for the language of `nb` and `nn`.
- `js-document-write` reads scripts that run, not JSON, templates or comments, and
  `js-description-modified` does not call a change of spaces a change.
- `a11y-touch-targets`, `mobile-font-size` and `mobile-horizontal-scroll` measured a crawled page
  (`--phone-layout`) two frames after it was made narrower, while a desktop menu was still sliding
  away over the content. They now wait until the transitions that starts are over, one second at
  most; a page without any takes no longer. On one live site 70 of 76 pages had failed for targets
  that lay under such a menu.
- `a11y-touch-targets` leaves out what a closed `<details>`, or an accordion item folded to no
  height, holds: nobody can tap it (3 pages of one live site).
- `mobile-horizontal-scroll` names an absolutely positioned element that escapes the box meant to
  scroll it, and that box, and advises `position: relative`. It gave no element, and advised the
  `overflow-x: auto` that was already there.
- `js-failed-requests` tells whose request failed. A file that another site's embedded frame asked
  for is reported as a warning with the frame's origin; it failed the page. When the site's own
  address answers a script with a 5xx, the message says that a form or feature using it may not
  work, before anything else (on one live site two form pages were without their form this way).
- `js-console-errors` says what the page's own Content-Security-Policy stopped, by host and kind,
  each once and frames first, in place of "fix the JavaScript error". On 203 pages of a live site
  all errors were such refusals, and a blocked video stood behind an analytics script. A long
  address in a console message is shortened, so the reason after it is kept.
- The accessibility rules no longer judge what a `<template>` holds, which is on the page only
  once a script puts it there: lists, headings, names of buttons and links, ARIA roles and
  duplicate labels (3 pages of one live site had up to 38 list problems that way).
- `a11y-aria-required` leaves out widgets the markup keeps off the page, such as the empty result
  list of a closed search `<dialog>` (74 recorded pages without a render), and `a11y-button-name`
  accepts the name a `<label>` gives a `<button>` (17 pages).
- `a11y-redundant-alt` also sees an alt that repeats the link beside the image in one list item (55
  recorded pages with 37 images each), and leaves out a link or button that its `aria-label` names.
  The `a11y-axe-*` rules said that the HTML checks cover such a finding even where they had passed;
  they now say that they look for it too.
- `a11y-skip-link` counts every stop of the Tab key before the content, not links alone: 196 pages
  with some 30 menu buttons and links had passed as simple. For a skip link that is there and
  skips nothing, the advice is to correct it, not to add one.
- `images-responsive` leaves out an image whose file is known to be under 8 KB, the saving below
  which Lighthouse says nothing of an image. A logo of 7 KB was the only finding on 124 and 81
  pages of two live sites. Where the size is not known nothing changes.
- Eight findings give advice that fits the page. `a11y-landmark-regions` leaves the content's own
  `<header>` in place and names the bar that needs one. `a11y-identical-links-purpose` names the
  address that leaves the page's language. `security-csp` asks to add to a policy that is sent, not
  to send one. `perf-asset-cache-policy` says which files the CDN or another domain serves.
  `perf-render-blocking` has a word on a small script that must run first, `perf-preconnect-unused`
  speaks of one load, `htmlval-body-structure` tells a `<body>` named in a text from a second one,
  and the general advice of these rules says the same.

- **What counts as an article is the same for a page and its translation, and documentation is
  none.** API guides under `/docs/` were asked for a byline, a date and Article markup, and a
  category page in Turkish for all three while its English version was not. `eeat-author-byline`,
  `eeat-content-dates` and `schema-article-missing` now also read the English address a page
  names in `hreflang`, and leave out documentation. On 3,268 recorded pages 17 false warnings go
  and 13 customer stories in Turkish get the `schema-article-missing` warning their English
  versions had. `content-thin-vs-site` no longer compares a blog's list of posts with its posts.
- `schema-breadcrumb` does not count the language folder as a level when the page declares that
  language: `/es/plan` stands right under the front page like `/plan` (95 false warnings).
- `eeat-citations` says what it checked: none of the links leads to a site on its list of
  authorities. It said "none to authoritative sources" of links to a product's own documentation;
  whether that is an authority it now leaves open, as it does for `.org` sites (73 warnings are
  no longer measured). It also reads `citation` in JSON-LD, does not count the author's own
  profiles (`rel="me"`), and takes no "Resources" heading of a footer for a list of sources.
- `eeat-author-expertise` does not take a list of posts in a box named after the author for an
  author (2 false warnings and 5 passes that rested on it).
- `eeat-contact-page` does not count an example phone number in documentation as a way to reach
  the site; a `tel:` link there still counts (3 pages said they had one).
- `eeat-terms-of-service` does not take "Create Account" in a table of contents for a sign-up.
- `eeat-editorial-policy` knows the link in German, French, Spanish, Italian, Dutch, Portuguese
  and Turkish (74 false warnings on one recorded site).
- `core-preview-directives` says nothing of `max-image-preview:none` on a `noindex` page, which
  has no result to show an image in, unless `indexifembedded` is there too (198 pages).
- `content-duplicate-near` and the other rules that compare the text of pages leave out the
  choices of a form. A list of all authors or time zones made different pages 90% alike (14 false
  findings go; one page that a longer such list had set apart is now a failure).
- `content-keyword-stuffing` counts a hidden explanation that a glossary repeats beside each use
  of a term once. Other hidden text still counts.
- `content-broken-html` reports an address whose closing quote is missing: a browser takes the
  markup up to the next quote for part of it. One recorded page lost its footer that way and
  passed.
- `links-external-redirect` does not offer the target of a `303` as the new address: that answer
  says "see this other page", not "moved". The link cache keeps the first status for it; a
  redirect cached before this release is still listed until it is checked again.
- `geo-llms-txt` and `geo-well-known` accept a file that the page's own `Link` header names
  (`rel="llms-txt"`, `rel="agent-card"`), wherever it is. `geo-well-known` does not fetch it, and no
  other address is tried. `geo-well-known` says that it looked at the root of the site.
- Three rules gave advice that did not fit. `content-reading-level` answered "too simplistic" with
  "simplify"; it now says to leave a page that is meant to be easy. `links-chrome-inbound` says
  that a list of related pages in a `<nav>` counts as navigation. `crawl-sitemap-orphan-urls` says
  that no page the start page leads to links to the address; it said no page did.
- `perf-asset-compression` calls no file uncompressed that took fewer bytes to receive than it holds,
  counts an address once however often the page asks for it, and says how many of the files come
  from another domain. On one recorded page 8 "files" were 3, none of them the site's own.
- The rules that read a page's downloads leave out parts of the browser. A page with a PDF in it
  was told to compress five files of Chrome's own PDF viewer. The stored list of flagged files no
  longer calls `blob:` addresses uncompressed either.
- `perf-font-loading` advises on the number of fonts when that is all it found. It asked for
  `font-display` and a preload on 55 recorded pages that had both.
- `perf-preconnect` asks no hint for a host that only serves icons, or images below the first
  screen. A 24-pixel logo in a footer made its host critical.
- `perf-video-for-animations` counts a GIF once and says in how many places the page names it. One
  file was "22 GIF images" (44 recorded pages).
- `js-document-write` does not say that a library's fallback copy blocks the parser. A call such as
  `window.jQuery || document.write(...)` after the script it stands in for runs only when that
  script did not arrive (58 false warnings on one recorded site). It is counted apart, and still
  warns when the render saw the script fail, or when no script before it holds the same library.
- `js-failed-requests` knows `/customer/profile`, and the same for a user, an account or a member,
  as a question whether the visitor is signed in, and does not fail a page for its 401 (50 pages of
  one recorded site).
- `security-csp-xss` says that a report-only policy stops no script. It said such a policy
  "restricts scripts" (58 pages of one recorded site). The grade is unchanged.
- `mobile-interstitials` reported windows that are closed when the page opens. It read a window from
  the served HTML and did not see that `x-show`, `v-show` or `ng-show` keeps it closed until its state
  changes, nor that the rendered page had it at `display: none`. A window whose state starts closed is
  left out, also when only a cloak says so, and with a render a window closed there is not reported.
  One whose state starts open, or that the render shows open, is still reported. On one live site
  9 pages failed for 61 closed windows; none does now.
- `content-hidden-text` reported text that the page shows: a list under `x-show`, `v-show` or
  `ng-show` that a button brings up, and the boxes of which a script shows the one that fits the
  visitor, such as a download for each system. The first is left out when another control names the
  same state, the second when boxes of the same build stand side by side and one of about the same
  length is in view. A condition nothing changes, a single hidden block and hidden text much longer
  than the one in view are still reported. The advice no longer says to remove text that a script
  shows. On 23 stored crawls 3 of 38 findings went, all three wrong.
- `images-loaded-not-shown` advised `loading="lazy"` for images that have it. The render now counts
  how many of the listed images are lazy already (`alreadyLazy`), and the recommendation for them is
  the other half: add them to the page when they are shown, since a script hid them after they loaded.
- `a11y-autocomplete` took every `type="tel"` box for a telephone number. The type is also used for
  its number keys, on the one-digit boxes of a code sent by message and on card numbers, and the rule
  asked for `autocomplete="tel"` there. A box is left out when its token says what else it takes
  (`one-time-code`, `cc-number`, also a part of a number such as `tel-national`), when it holds one
  digit, or when its name says code or card. On one live site 17 boxes on 3 pages are no longer
  reported; 2 telephone boxes and 1 email box there still are.
- The advice of `a11y-axe-lists` spoke of `dl`, `dt` and `dd` alone, while the rule also reports what
  stands directly inside a `ul` or `ol`, such as a list in a list. It now covers both.
- `a11y-touch-targets` measured the first 400 tap targets of a page and then said that all of them
  were large enough. On a page with a long menu it never reached the footer. It now measures 5,000,
  and past that the message says how many links and controls were not looked at. The sizes it asks for
  are the same. In Chromium 2,800 targets take about 20 ms instead of 4. Pages with more than 400
  targets can now fail, and the counts of others rise.
- `a11y-empty-heading` and `a11y-aria-labels` skipped the content a page streams in. React's server
  rendering sends it last, in a `<div hidden id="S:0">` that an inline script moves into place, and
  the rules took it for hidden. They now read it where the script puts it, instead of the loading
  markup there; a part no script places stays hidden. On one live site 3 pages whose render had failed
  have an empty heading that was missed, and 1 page has 11 links without a name. On the 15 other
  pages with an empty heading the count is the one axe-core gave for the rendered page.

### Security

- **A browser render can be held to the private-address check, and over MCP it
  is.** The check covered every request the audit made, but a render's browser
  loaded a page's scripts, frames and sockets by itself, so a page on a public
  site could send it to a loopback, private or link-local address. A render can
  now connect through a guard on this machine that resolves each name once,
  checks it and opens the connection to the address it checked: for the page,
  its redirects, frames, workers, service workers, `fetch`, XHR, EventSource,
  preconnects and WebSockets, with WebRTC kept from sending UDP around it.
  `seomator mcp` uses it for every render, so `render: true` no longer needs
  `--allow-private` and the error code `render-unavailable` is gone. Everywhere
  else it is on with `SEOMATOR_RENDER_GUARD=1` and off without: the guard is a
  proxy, HTTP/3 does not pass one, and a site that offers HTTP/3 would read one
  round trip slower (TTFB 278 ms against 199 ms on a site 72 ms away; no change
  over HTTP/2 or HTTP/1.1). A request the guard refused is listed as not made
  (`blockedRequests` in the render's diagnostics, and in `js-failed-requests`),
  not as a failed request or a console error of the page. [What it covers and
  what it costs](docs/configuration.md#browser-renders-and-private-addresses).
- **The certificate is read through a SOCKS proxy too**, with the user name and
  password of the proxy's address when it has them.
- **One hostile page can no longer end an audit or a crawl.** 25 KB of nested
  `<div>` elements overflowed the HTML parser's libraries, and the whole crawl
  stopped with exit 2. Pages are now read at most 512 levels deep, as in Chrome;
  `perf-dom-size` still reports the depth as written. A page with 200,000 elements
  side by side takes 2.8 seconds instead of 36, and half a surrogate pair in a
  rendered page no longer stops the run. `content-reading-level` and
  `content-keyword-stuffing` read such a page once, not once per paragraph: 20,000
  paragraphs took over a minute.
- **Dependencies updated.** The advisories that have a fixed release are cleared,
  `cross-spawn` (critical, Windows) among them. Nine remain in the packages under
  cheerio, which has no release without them; the item above covers the ones a
  page could reach. `zod` is now version 4.

### Fixed

- **An install no longer fails where the SQLite module cannot be compiled**, as on
  Node.js 20 without Python and a C++ compiler. Audits run and print their report;
  `self doctor` says why they are not stored and what to do.
- **`seomator mcp --allow-host` takes an IPv6 host.** `--allow-host [::1]:3000`
  never matched, with or without the brackets, so such a site needed
  `--allow-private`. Every spelling of one address is now the same entry, and
  an entry that is not a host and a port stops the server when it starts
  instead of allowing nothing.
- **The MCP `crawl-too-slow` error says both durations to the second.** Rounded
  to minutes, an estimate of 59 s against a limit of 6 s read "may take up to 1
  min, past the 1 min limit". It now reads "59 s, past the 6 s limit", and a
  longer one "49 min 50 s".
- **An MCP server left running no longer holds every run's result.** Each
  finished run kept its whole result, page records and session until the server
  exited. It now keeps what `audit_status` answers with, the summary and the
  audit id, for the last 200 runs; the result is in `audits.db` as before. One
  run's memory of response bodies (sitemaps, a page's other form) stops at 64
  MB: past it the oldest body is forgotten and requested again if asked for.
- **Two audits of one minute can be told apart.** Compare read "Before Dec 27, 10:15 AM →
  After Dec 27, 10:15 AM". Where audits named together share a minute, each shows its
  seconds: Compare and its menus, the page's Changes, Source and History, Issue history,
  the audit list, and `compare` and `compare --trend` in the terminal. The date column of
  `report --list` is wide enough for the seconds it cut off. All other dates
  read as before, and so does every JSON answer.
- **A page that never closes its tags no longer holds an audit up.** 1 MB of open
  `<div>` was read for minutes, during which no time limit applied; it now takes about
  a second, and so do other tags. 200 KB of `<p><b id=...>` with changing ids ran the
  process out of memory: a page now gets at most 500,000 formatting elements
  opened again. Every other page gives the same result, and `perf-dom-size` still
  reports the depth and the element count as the page was written.
- **A link that redirects is asked once.** Its status check followed the redirect, and
  the redirect rules then asked the same URL again for where it leads. They read the
  first answer from the check now, so the site gets fewer requests; the findings are
  the same.
- **A crawl with very many uncrawled links needs less memory.** Their checks are
  started 200 at a time: 40,000 links peak at 30 MB of heap instead of 121 MB.
- **`--max-duration` says what it limits.** It stops page requests; the link checks and
  the scoring come after it, and can take longer than the limit. The help, the
  docs and the run form ("Time limit, hours", for pages) now say so.
- **The link cache no longer answers for an address the run may not reach.** A strict
  MCP run could read the status an earlier run had stored for a private URL. The
  network policy is checked first now, and such a link reads "private address".
- **A run says what it is doing from the start.** A single-page audit showed nothing
  for its first seconds, and a run with `-o <file>` nothing at all while it checked
  links. A terminal now shows a spinner (fetching the page, checking the links and
  images, ...), and a log one line on stderr for each part. A report on stdout keeps
  stderr as quiet as before.
- **A crawl that was slowed down speeds up again.** The delay a host's rate limits
  added stayed for the rest of the run. It is now halved each time the host
  answers 10 pages in a row, until only the configured delays and `Crawl-delay`
  are left. A 429 after that raises it at once, and each step down then takes twice
  as many answers.
- **A request that failed says why in plain words.** A page whose gzip body was
  broken and one whose connection closed half way were both stored as "terminated".
  They now read "The compressed answer could not be unpacked: ..." and "The connection
  closed before the whole answer arrived: 19 of 9,999 bytes arrived". A refused
  connection, a reset, a name without a DNS record, a certificate problem and an answer
  that is not HTTP each have a sentence too, in place of "fetch failed", in the page
  list, the page panel, the link list, the reports and the command line. Node's code
  stays in brackets. The error codes (`dns`, `unreachable`, `tls`, `timeout`) are
  the same; a script that matches the text of `message` needs the new one.
- **A linked file is not judged as a page.** A crawl scored a link to JSON, a
  feed or a text file like a page, with failures for a missing title, H1, doctype
  and viewport. Such a URL is now listed with its status, type, size and the pages that
  link to it (page list state "File, not a page", `coverage.notHtml` and
  `notHtmlSample` in JSON and MCP, a "Files:" clause in the coverage line). It is
  not scored, not counted as a page and not read for links, and its body is no longer
  kept as page HTML. HTML sent with a wrong `Content-Type` is
  still scored and still fails `technical-bad-content-type`: the body is read as
  well as the header. `analyze` treats the files in a stored crawl the same way.
  A start URL that is a file still ends the run with `non-html`.
- **One page that is down no longer slows the whole crawl.** A page that
  answered 503 to each of its 4 tries added 5 s to every later request of the
  run: a crawl of 100 pages took 17 minutes instead of 30 seconds. A 503 now
  counts toward a host's delay once per URL. Different URLs that answer 503 in
  a row still slow the host down, as does every 429; the retries, their waits,
  `Retry-After` and the limit of 10 failed pages in a row are unchanged.
- **An error page is not judged as content.** Pages of a crawl that answer 4xx or 5xx
  no longer collect "missing H1" or "thin content": the seven rules about the answer
  itself judge them (`technical-4xx-non-404`, `technical-server-error`,
  `technical-timeout`, `redirect-broken`, `redirect-loop`, `redirect-type`,
  `geo-pay-per-crawl`), and link checks report the links that lead to them. The
  coverage counts them in `errorPages`. On a six-page site with three error pages the
  findings on those pages went from 146 to 2 and the score from 86 to 88. `compare`
  does not call their old findings resolved when the page starts working, nor new
  when it stops: they are marked `onErrorPages`, and the page `was-error`.
- **The link cache keeps where a link ends.** It kept only the status, so a run that
  read it could not say whether a link redirects. `links-external-redirect` and the link
  list now give the same answer from the cache as from the site. A `link-cache.db` of an
  earlier version gets the new column when it is opened; its rows stay, and each link
  is asked again the first time a run needs it, once. Later runs ask external sites no more than before.
- **The site's own links are never answered from the link cache**, also under its `www.`
  form or bare name, which 8.1 took for another site. So `links-broken-internal` finds a
  page that broke since the last audit, and does not report one that was fixed.
  Where a site answers from another domain altogether, `links-redirect-chains` reads
  the address the cache kept, and `crawl-pdf-size` asks for the size the cache lacks.
- **Lazy-loaded images are seen.** An image with a placeholder in `src` and its file in
  `data-src`, `data-lazy-src`, `data-original`, `data-srcset`, a `<picture>` source or a
  `<noscript>` copy was left out: a page of them said "No images found on page" and
  passed. Alt, size, format, dimension and broken-image checks now read the real file.
  An image described in its `<noscript>` copy, as Next.js writes it, is read with that
  copy's `srcset`, `sizes`, alt, width and height, and counts once.
- **Pages that are not UTF-8 are read right.** The encoding comes from the byte order
  mark, the `Content-Type` header, then `<meta charset>`, as in browsers. Titles in
  windows-1254 were stored with broken letters and a UTF-16 page had "no title".
  An encoding name no browser knows is read as UTF-8, and `content-mime-type` warns.
- **`Crawl-delay` holds for the whole run.** The sitemap, link, image and rule requests
  after the pages ignored it, on every host of a crawl. They now wait for the same
  turns as the pages, and so does a `per_host_delay_ms` above its default. A site
  without either takes as long as before (450 pages: 95 s and 94 s); 20 pages under
  `Crawl-delay: 1` take 86 s instead of 22. Under `--max-duration`, what follows
  the pages may take as long again; what is left is reported as not verified.
- **`seomator diff` says when a page redirects or answers an error** in one of the two
  audits, instead of showing an empty or bare diff.
- **Export has every finding.** JSON exported from a stored audit had one entry per
  check and did not say so. The Export menu now offers "JSON, every finding" and "JSON
  summary, one entry per check", whose `contents` field says what it is. In a
  terminal: `seomator report <id> --format json --all-findings`.
- **The desktop app's Edit menu has Substitutions and Speech again** on macOS.
- **A crawl of several subdomains is no longer judged as one host.**
  `crawl-canonical-form-drift` warned on every page because `help.example.com`
  and `example.com` name their own host; it compares the pages of each host now.
  `links-depth` counts a page of another host from that host's home page when that
  is nearer than the start page, and keeps the depth from the start in `depth`.
- **The marks beside a page's source are level with the rows they stand for.** They were placed by line number, folded lines included, from the top of the date row.
- **The number of changes in a page's panel agrees with what is under it.**
  Compared with an audit of an older version, the menu said "Changes 23" and the
  section opened with "Nothing on the page itself changed". It opens with the
  same number now, and says how many of them are in the page itself, in its
  issues and in its numbers.
- **"before" and "after" over a page's source are no longer cut off** in a narrow
  window: they stand over the dates there.
- **An unknown category in `POST /api/runs` is refused** with `400
  invalid-option` and the list of categories. It was dropped without a word, so a
  request for one mistyped category audited all twenty.
- **Comparing the first audit of a site is not an error.** The screen says so
  under a heading of its own, and no longer interrupts a screen reader with an
  alert.
- **The dashboard and the desktop app keep your place.** Back returned to the top
  of the screen with every filter, opened row and search gone. It now returns to
  what you were looking at, where it was in the window, the open rows and the
  control you left; what a report
  shows is in its address; and a new screen starts at its top, with keyboard
  focus on its heading. Every screen has a title of its own.
- **The page list fits the window.** Its last columns were cut off at the right and
  long URLs took several lines. It is as wide as the window, a URL is one line,
  and a view that would show every page is left out.
- **Addresses can be read, and told apart.** `/%C3%A7anta` is shown as `/çanta`
  in every list of the dashboard and the desktop app. A long address is cut where it
  is like its neighbours, is whole on hover and on focus, and is copied whole
  and unchanged. Searches of pages, links, changed pages and duplicate groups find it
  by either spelling.
- **Rules about the address read the address, not its percent-encoding.** `/türkçe` is
  requested as `/t%C3%BCrk%C3%A7e`, and `url-uppercase` and `technical-url-structure`
  found the uppercase letters C, B and A and the special character % in it, so every
  Turkish, German or Russian address failed. They now decode it first, find uppercase
  letters of any script (`/Ürün` has one), and leave letters outside ASCII to
  `url-non-ascii`. The same mistake is gone from `url-length` and the metric
  `url_length` (`ü` counted as six characters; the details keep `encodedLength`),
  `url-stop-words` ("a" in `%C3%AA`), `url-slug-keywords` (a Russian slug had no
  words; `/ürün-12345` was not seen as an id), `url-repetitive-path`,
  `redirect-case-normalization` (`%c3` beside `%C3` is not a difference, Ü beside ü
  is) and `links-avoidable-redirect`. `url-spaces` finds a space beside bytes that are
  not UTF-8. Messages quote the decoded address.
- **Soft 404s are found in seven more languages.** `technical-soft-404` knew English
  phrases only, so "Bulunamadı / 404 sayfa bulunamadı" answered with status 200 passed.
  It now knows German, Spanish, French, Italian, Dutch, Portuguese and Turkish ones,
  whatever their capitals and accents, and holds them to the same places as the English
  ones. A short article about the error passes. Tried on the stored HTML
  of 1,270 ikas.com pages as if each had answered 200, it recognises two more error
  pages, one German and one French, and takes no other page for one.
- **Reports leave out details that say nothing.** The LLM report printed
  `mostCommonDate=undefined` beside a sitemap finding. It leaves out undefined, null
  and empty fields, also inside a list or an object, which makes room for the others;
  0 and false stay. The Markdown and console reports leave out undefined and null. JSON
  is unchanged.
- **A gzip sitemap is judged by what is in it.** With `Sitemap: …/sitemap.xml.gz` in
  robots.txt, `technical-sitemap-valid` said "invalid XML structure" on every page: it
  read the compressed bytes. It now judges the document the crawl unpacked, without a
  request of its own. A gzip file that cannot be unpacked still fails, and the message
  says so. A sitemap that gave no readable answer is no longer called missing.
  `crawl-noindex-in-sitemap` finds a noindex page listed in a gzip sitemap, which it
  missed, and `crawl-sitemap-domain` says when one cannot be unpacked.
- **An audit stopped before its first page has no score.** The dashboard called it
  "0, Poor" with nothing left to fix. It says that no pages were audited, and has
  a dash in the history, the trend and a comparison. `compare --allow-partial` gives
  its score as `null` and no category changes from 0, and `pages`, `folders`,
  `duplicates`, `links` and `compare` say that no page was audited where they
  blamed the version that stored it or a crawl of one page.
- **The terminal report and the banner name a site with its port**, and the
  commands `compare` suggests use the audited URL, not `https://` for every site.
- **A page that is new since the audit before says so**, in place of a count of
  changes against nothing. "Links in" is the number of links everywhere in the page's
  panel, with the pages they come from beside it.
- **On a phone** a page's links show their status, and points no longer run
  under the arrow in the fix queue. The toolbar of the desktop app stays whole
  in a small window that is zoomed in.
- **Something that does not exist is not offered a Retry**, and every screen of
  an audit, a comparison too, has the same bar to the others.
- **A running audit looks like one.** The toolbar counts it on every screen
  ("Running 23 / 60") and leads to it; the history and the audit's own page keep
  up with it; a crawl is measured against its page limit, so its bar never moves
  back; and the page of an unfinished audit no longer shows an empty fix queue, or
  a comparison of its first pages with a whole crawl.
- **The compare page answers a click, and puts what got worse first.** Clicking an
  issue goes to its pages, each saying what became of the issue there. Issues and
  changed checks come before the page list. New and not-crawled URLs, when there are
  more than 20, are at its end, and **Leave them out** hides them. Both lists export as CSV
  (`GET /api/audits/:id/compare/csv`), and `compare/pages` takes `not=<kinds>`
  and `last=<kinds>`. A site's first audit no longer offers "Compare with previous".
- **A fix's pages say what was found on each.** A crawl showed one page's words
  ("Page is 6 clicks from the entry point") as if they were of all 4,274. They are
  now marked as one page's, the first pages are listed with their own, and the
  page list and its CSV have a "What we saw" column when filtered by a check
  (`finding`, also in `seomator pages --columns`).
- **Checks can be searched** by name, id or message, in the fix queue and in All
  checks, whose tabs now count checks instead of page results and have advisory
  findings under a tab of their own.
- **The history lists every audit.** It stopped at the newest 50 without saying
  so. **Show 50 older** adds more, and the Site menu can be searched when there are
  more than ten. A site's trend draws one-page audits and crawls as two lines, on a
  scale the changes can be seen on, and each point opens its audit.
- **A read that failed says so, with Retry.** A locked database was reported as an
  audit that "may have been deleted".
- **The desktop app has a menu of its own**: New Audit, Find, Back and Forward,
  and Help that leads to SEOmator's documentation instead of Electron's. Links to
  audited pages open in the browser, not in a second app window.
- **Smaller things in both apps**: the theme follows the system until you pick
  one; deleting an audit asks with focus on **Keep**, and Escape keeps it; the run
  form shows its time limit in hours and how many pages it will really read at
  once; fields and checkboxes have a border that can be seen; long tables keep
  their header in view.

- **A page is judged once, not again on every URL that redirects to it.** A crawl
  follows redirects, so a URL answering 301 was scored as the page it leads to:
  each finding of that page counted again, in the issue counts, the folders, the
  number of pages a check ran on and the score. When the crawl has the page under
  its own address, only `redirect-broken`, `redirect-loop` and `redirect-type` run
  on the URL that redirects now. Its row stays in the page list, the exports and
  the JSON, with its status, where it leads, its depth and the pages that link to
  it; the title, text, numbers and links of the page are on the page. Its state is
  `redirect`, and `coverage.redirectedPages` names such URLs.
  - Nothing goes unreported: a page the crawl has no other address of (past
    `max_pages`, excluded, not linked) is judged in full on one URL that leads to
    it. A crawl whose start URL redirects, and a single-page audit of a URL that
    does, are unchanged.
  - On stored crawls of ikas.com, worked out from their results: 29 of 1,270 URLs
    were such repeats, with 989 of the warnings and fails. Two categories lose a
    point (`a11y` 82 to 81, `content` 96 to 95), as good pages were counted twice
    too, and the overall score stays 95. The scoring model stays 11.
  - Compared with an audit from before, a URL that redirected in both has not
    changed, and none of its old findings reads as resolved.
  - A finding about the site (the sitemap, robots.txt) is not on such a URL either,
    so a comparison names one page fewer for each that it is stored on.
  - **Known limit:** `analyze` cannot tell, as a crawl file does not keep
    redirects: after `seomator crawl` it still judges every URL that redirects as
    the page it leads to.
- **A comparison no longer says that a redirect broke.** "On a page that broke" and
  "Page is gone" say what the address does now: that it redirects, and where to,
  that it answers 404, or that it answers a server error. So do the page panel, the
  list of changed pages, `seomator compare` and the column names of the issues CSV.
  The values in the JSON (`broken-page`, `onBrokenPages`, `gone`) are the same.
- **A URL that only redirects is no longer reported as a duplicate of the page it
  leads to.** A crawl keeps the title and text of the final page for a URL that
  redirects, and the checks that compare pages took that for a second page: a
  redirect, which is the fix for a duplicate, was charged as one, on both URLs.
  Now a page is compared once, whatever URLs lead to it; the redirecting URL is not
  measured (`not-compared`, "redirects to …"). On a stored crawl of 5,000 URLs:
  `content-duplicate-exact` 513 pages to 27, `content-duplicate-near` 1,067 to 581,
  `core-title-unique` 899 to 442, `content-duplicate-description` 1,266 to 774,
  `content-duplicate-h1` 910 to 463, and the advisory `social-duplicate-og` 1,241
  to 866. Every page that repeats another page is still reported. The redirects
  themselves, and the links to them, are reported by the redirect and link rules
  as before.
  - `content-title-pattern` and `content-thin-vs-site` count a page once in the
    site's pattern and median, and `crawl-indexable-not-in-sitemap` no longer
    asks for old URLs in the sitemap.
  - `links-orphan-pages` and `links-weak-inbound` count a link to a redirecting URL
    for the page it leads to, and a linking page once. The second can warn on
    pages that passed: on the same crawl, 209 pages with one linking page had
    passed because the crawl had read that page under two URLs.
  - `crawl-hreflang-incoming-conflict` and `i18n-hreflang-incoming-invalid` no
    longer read a page's own annotations, met again through a redirect, as
    another page's.
  - Scores of sites with many redirects rise. The scoring model stays 11: no
    version with that number was published before this change.
  - `seomator duplicates` still says how many redirecting URLs the checks of an
    older audit counted; for a new audit there are none.
- **A URL that answers 4xx or 5xx is no longer told to get more links.** Among the
  rules an error page no longer meets are those that ask to improve a page's links or
  hold it to the rest of the site: `links-orphan-pages`, `links-weak-inbound`,
  `links-chrome-inbound`, `links-depth`, `links-inbound-*`, `crawl-isolated-url`,
  `crawl-pagination-isolated`, `content-title-pattern` and `content-thin-vs-site`.
  On the stored crawl of 5,000 URLs that is 58 of 610 warnings of
  `links-weak-inbound` and 27 failures of `links-depth`. Error pages no longer
  count in the site's title pattern and median length either: 12 more pages there
  are under half the median. `crawl-sitemap-orphan-urls` leaves out sitemap URLs
  that answered an error, which `crawl-sitemap-non-200` reports.
- **Every category of "Where the points went" can be picked from a 24px target.**
  The narrowest columns were 11 to 22px across. A column that is too narrow keeps
  its width and its click, and its category is a named button under the strip.
- **A damaged settings file is not written over.** `seomator config <key> <value>`
  read a `settings.json` it could not parse as empty and replaced it, losing every
  setting in it. It now exits 2 (`config-syntax`), names the file and says how to
  fix it; `--force` starts a new file and keeps the old one as `settings.json.bak`.
  Commands that read configuration warn that the file is not used.
- **The run form offers the sitemap check, and the desktop app exports a run that
  was not saved.** "Check the URLs in the sitemap" was only a flag
  (`--no-check-sitemap-urls`) and a configuration key; the form of the dashboard
  and of the desktop app now has it, next to auditing the pages only the sitemap
  lists. **Export HTML** of a run not in the history works in the desktop app too,
  from the result it still holds.
- **The desktop app's render records what the CLI's does.** Script errors,
  console messages, failed requests, the files a page loads with their headers,
  sizes, protocol and redirects, and unused code were not collected there. So
  `js-console-errors`, `js-failed-requests`, `perf-asset-cache-policy`,
  `perf-asset-compression`, `perf-image-encoding` and the three
  `redirect-resource-*` rules told a reader who had rendered the page to run with
  `--cwv`, `perf-unused-*`, `perf-download-weight`, `perf-private-static-cache` and
  `perf-preconnect-unused` were not measured, and `perf-http2` read a header. On
  six test pages all 416 rules now give the desktop app and `audit --render` the
  same verdict, so a rendered audit in the app can score lower or higher than
  one an earlier version stored.
- **A crawl of several hosts names the host of every page.** The console and the
  HTML report shortened a page to its path, so the Link Score list of a crawl
  with subdomains read `/`, `/`, `/`. Their page lists, page filter and tables,
  and the dashboard's check cards and progress line, now read
  `docs.example.com/`. An audit of one host reads as before.
- **A syntax error in `seomator.toml` names its line and column** in every
  command, with exit 2 and the code `config-syntax`. `crawl` and `config` printed
  a stack trace and exited 1; `audit` exited 2 with the code `unknown`.
- **`seomator config <key> <value>` refuses a key that does not exist** and
  names the nearest one. It wrote the typo and said it was set. An unknown key
  already in a config file still loads, and now brings a warning on stderr, in
  `config validate` and in the JSON's `warnings`.
- **`config validate` says that `project.domains` has no effect.** No version
  read it. The key is still accepted.
- **`seomator crawl` names an expired certificate as `audit` does**, with its
  date and issuer, instead of `CERT_HAS_EXPIRED`. A failed dashboard, desktop or
  MCP run carries the same `details.certificate` as the JSON of `audit`.
- **Ordinary mistakes no longer end in a stack trace.** A file or folder that
  cannot be written (`config`, `init`, `db html -o`), a data directory that is
  damaged or not a folder, and `report --since` with something that is no date
  print one line and exit 2. `audit -o` to such a path has the code
  `write-failed` instead of `unknown`.
- **A number flag with something after the number is refused.** `-m 50x` ran as
  50. It now exits 2 and names the range, as the other whole-number flags do.
- **A large crawl's JSON report is written in pieces.** `--format json`, to a
  file with `-o` or to stdout, built the whole report as one string. A crawl
  of about 2,700 heavy pages makes a report past the longest string Node can
  hold (about 512 MB), so the run ended in `RangeError: Invalid string length`
  after the crawl had finished. The text is unchanged. A report written with
  `-o` goes to a temporary file first and is renamed into place, so a run that
  fails part way leaves no cut-off report. A path that is not a plain file,
  such as `/dev/stdout` or a symbolic link, is written in place as before.
- **Crawls of thousands of pages hold less memory.** A crawl keeps each page's
  lists of links, images and inline SVGs compressed until its rules need them,
  and compressed data no longer keeps a 64 KB block for a few KB.
- **A crawl of pages with very many links stops in time instead of running out
  of memory.** The memory guard set room aside per page and not per link, so
  2,000 pages of 1,200 links crashed a 512 MB heap after the last page was in.
  It now counts the links, and such a crawl is reported with what it measured.
- **The console report of a large crawl is ready sooner**: 0.5 s instead of 3 s
  for 5,000 pages. The text is the same.
- **A stored crawl with thousands of redirects keeps its coverage notes.** The
  list of redirected pages could fill the 1 MB kept for the coverage section,
  and the whole section was dropped.
- **`seomator config update.check false --global` sends no update request**, not
  even when it is the first command run. `self update` says when it rejected the
  update server's answer (a bad signature, say) instead of "Couldn't reach".
- **`--render` without a browser says so.** Every render check read "The browser
  render failed for this page", with nothing about why. It now names what to
  install, and the run warns once (on stderr and in the JSON's `warnings`).
- **A missing or outdated SQLite module says what to do.** After a Node.js
  upgrade, or an install where npm skipped install scripts, `report`, `compare`
  and the other history commands ended in a stack trace, and `self doctor` passed
  every check. They now exit 2 with the reinstall command (`database-module` in
  JSON), and `self doctor` checks the module.
- **Every report of one audit gives the same numbers.** The HTML report of a
  stored crawl said "1 page" for a problem on every page, and `report <id>` and
  the exported LLM report named one page. The Markdown summary added passes
  counted per page to findings counted once. The HTML header counted advisory
  rules as failures, and a rule with two messages twice. Counts are now per rule
  per page in every category, and the HTML header counts rules.
- **Advisory findings say so** in the console, Markdown and LLM reports
  (`advisory="true"`): they do not count in the score.
- **A category has one name everywhere.** The dashboard and the desktop app said
  "Core SEO", "JS Rendering", "AI/GEO" and "Legal" where the reports said "Core",
  "JavaScript Rendering", "AI/GEO Readiness" and "Legal Compliance".
- **An audit refused because of an expired certificate says so, with the
  date.** The error named only `CERT_HAS_EXPIRED`. It now gives the host, the
  issuer and the day the certificate expired, or the day it becomes valid, and
  the JSON error adds them as `details.certificate`. The page is still never
  fetched over a connection that does not verify.
- **A Turkish dotted capital I no longer shifts source positions**, which
  made `htmlval-invalid-head` report elements that were not in `<head>`.
- **A page that never lets its render finish no longer holds the audit.** A
  render had a time limit for opening the page and none after it, so one page
  whose script never yields, or whose tab crashed while it was being read,
  stopped a whole crawl for good. Each page's render now has one limit for
  all of its steps, `[crawler] render_timeout_ms` (default 60 s, and never
  less than `timeout_ms` plus 10 s). A page over it has its tab closed and
  is scored from its HTML; its render checks are not measured
  (`could-not-verify`) and say which step was cut off. The crawl goes on. A
  browser whose tab will not close is replaced once the other pages in it are
  done. The coverage line names the pages whose render did not finish, for
  this or any other reason (`Render: 2 pages not measured, 1 stopped at the
  time limit (...)`), and the JSON, the stored audit and MCP carry them as
  `coverage.notRendered`, `renderTimeLimited` and `notRenderedSample`.
- **A large crawl no longer runs out of memory holding every page.** A crawl
  kept each page's parsed document until scoring ended, about 7 MB for a
  400 KB page, so 1,800 such pages needed 14 GB. Once the crawl has read a
  page's links, the page is kept as gzipped HTML (about 0.2 MB) and parsed
  again while its rules run, a few pages at a time; `analyze` does the same
  as it reads a stored crawl. The parser is the same, so no verdict changes.
- **The site's own link checks no longer wait behind external ones.** They
  shared the external-link pool and its two slots per host. Requests to the
  audited host now have a pool of their own, sized like the crawl's
  per-host limit, and the status of every internal link target the crawl
  did not already know is asked once before scoring, beside the external
  checks. The requests are the same.
- **`db migrate` imports a stored crawl whole or not at all.** A crawl file
  with a damaged line left the pages before it in the project database,
  marked running, and the next run skipped it as migrated. Each crawl now
  goes in as one transaction, and only a completed import counts as
  migrated; one left part-way is imported again.
- **`[external_links] enabled = false` stops every external request.** It
  used to apply only when `links-external-valid` ran: with that rule
  disabled, or the links category left out, the share image and mobile or
  AMP page checks still fetched URLs on other sites, and
  `links-external-redirect` checked each link itself. Those rules now report
  not measured, as `links-external-valid` does. With checking on,
  `links-external-redirect` reads the run's one check of each target even
  when `links-external-valid` is disabled, within that rule's `max_urls` and
  `max_seconds`.
- **An audit with a not-measured reason the build does not know opens.** The
  dashboard and desktop app audit page threw on such a reason; it now shows
  it as "not measured (<reason>)". Audits a later release writes into the
  same history stay readable.
- **`eeat-physical-address` no longer takes minutes on a page with a long footer.**
  Its address patterns put open-ended text and whitespace parts side by side,
  so a long run of words or spaces was split every possible way at every number
  in the footer. The rule now collapses whitespace before searching, and each
  part of a pattern is bounded and cannot overlap its neighbour (street and town
  text up to 80 characters each). A footer is searched up to 100,000
  characters. Real addresses match as before, including ones split across
  lines, and a street word may now end in a period ("Blvd.", "St."), which
  stopped the US and generic patterns before.
- **The HTML report says how much of the site its score covers.** It carried
  no word on coverage, so a crawl that fetched 10 of 81 pages before its time
  limit read like a finished crawl of ten pages. Under the score's counts it
  now has the sentence the console, markdown and LLM reports have, for example
  `Measured 10 of 81 pages · 71 not fetched`, and nothing when every page was
  measured and nothing was left out.
- **A render could hang at shutdown when the system browser left helper
  processes running.** While a Chrome update is pending, its crash handler and
  updater helper can keep the browser's output pipes open after the browser
  exits, and closing the browser waited for those pipes, so a `--render` audit
  could stop before its report and never return to the shell. Closing now
  waits at most five seconds, then ends the browser and releases its pipes; the
  audit finishes and exits as usual. The desktop app renders in its own window
  and was not affected.
- **Desktop audits record the engine version.** The desktop app's main
  process runs from `dist-electron/main/`, where the version lookup found no
  `package.json`, so every desktop audit was stored, compared and shown as
  engine 0.0.0. The version is now stamped into that bundle at build time;
  the CLI still reads `package.json`.
- **The History trend chart fills its panel and its labels stay readable on a
  narrow window.** It drew in a fixed 600px space, so on a wide window it sat
  in the middle of its panel, and at phone width its labels shrank to about
  5px. It now draws at the width it is shown.
- **The compare page says when there is nothing to compare.** For the only
  audit of a site, "Compare with previous" opened a page that said
  "Comparing…" for as long as it stayed open, in the dashboard and the
  desktop app. It now says "Nothing to compare yet"; in the desktop app, an
  audit to compare against that is no longer stored says to choose another.
- **`seomator analyze` judges a stored crawl's copyright year and cookie
  lifetimes against the time it was crawled.** `content-stale-copyright` and
  `security-cookie-lifetime` read today's date, unlike the other date checks,
  so analysing an old crawl warned about a footer year that was current when
  the page was fetched, and measured a cookie's `Expires` date from today.
  They read the run's clock now; an audit judges every page against the time
  it started.
- **The dashboard and the desktop app say what became of a run.** A stopped or
  failed crawl names the pages it kept and opens them. A run that was not
  stored, by choice or because the write failed, can be stored from the form in
  both; the desktop app could not do that.
- **History in the dashboard and the desktop app lists interrupted and running
  audits**, marked as such.
- **"Run again" carries every option the audit was run with.** The form also
  refuses an address with another scheme, such as `ftp://`, by name instead of
  putting `https://` in front of it.
- **The desktop app measures the phone layout of crawled pages**, with the same
  checks as `--phone-layout`.

#### Command line and configuration

- **`-o /dev/stdout` works on Linux when another program started SEOmator** and reads
  its output, as Node's `spawn` does. It ended with `ENXIO`.
- **`-o /dev/stdout` into a pipe writes the whole report.** Past 64 KB it stopped
  with "EAGAIN" and exit 2 whenever the reader was slower than the audit. The same
  holds for a named pipe, and for `pages`, `links`, `folders`, `duplicates` and
  `db html`.
- **`NO_COLOR` is honoured** in a terminal: tables, reports and progress lines come
  without colour. It had no effect. `FORCE_COLOR` still wins over it.
- **The presets' PDF patterns match.** `init --preset blog` and `ecommerce` wrote
  `*.pdf`, which matches no path; they write `**/*.pdf`. A pattern that can match
  nothing is now named, with a likely fix, by `config validate` and by each run.
- **`init --preset ci` leaves no gap between requests.** It wrote `delay_ms = 0`,
  and `per_host_delay_ms` still held them 200 ms apart; it now writes both.
- **`config <key> <value>` says when another file sets the same key**, and which of the
  two wins: `--global` was silent when `seomator.toml` made the value have no effect.
- **`db migrate` exits 2 when a file could not be imported**, and says how many.
  It exited 0. The others are still imported.
- **`db stats` counts only the files that are still to import**, and names the
  directory it looked in: `.seomator/` of the current one. `db migrate` prints
  the real destination too, not `~/.seomator` when `SEOMATOR_HOME` is set.
- `analyze` says "Analyzing N stored pages", not "Crawling and auditing".
- `crawl` says "1 page stayed rate-limited after its retries".
- **`--max-duration`, `--min-coverage` and `--ignore-crawl-delay` without
  `--crawl` say that they do nothing**, and the notice that `--save` is deprecated
  is printed with `--format json` too. Both go to stderr.
- **A port Node refuses to request (`:1`, `:6000`) is `unreachable`** with a hint to
  use another port, not `unknown`.
- **Ctrl-C while the browser is open writes the `aborted` document**, as at any
  other moment: the process ended before it with nothing on stdout. A crawl
  cancelled then is stored as interrupted too. A second Ctrl-C ends the process at once.
- **The console names a value that says nothing alone**: `linkCount: 31`, not `31`.
- **The console and HTML reports count the custom-check pages and values they do not
  print**; they cut the list without a word.
- **`social-og-image-reachable` says that a missing share image is missing.** Some
  servers answer a request for part of a file with 206 and their "not found" page, and
  the finding said "is not an image (served as text/html)". The whole file is then asked
  for once, and the finding says "cannot be loaded (HTTP 404)". On one live site 235
  pages had such an answer, 234 of them for one missing image.
- **`social-og-image-reachable` says what a small image does.** It said "the minimum is
  600×315". Facebook shows an image under that size as a small picture instead of the
  large card, and takes none under 200×200. The verdict is unchanged; on four live sites
  205 findings are about images between the two sizes.
- `social-meta-multiple` and `social-twitter-attribute` say "in `<head>`" where they said
  that the page has no share tags: two pages had them in `<body>`.
- **Sitemap pages listed with `http://` are crawled when the site is read on https.** The
  crawl never asked for them, and the coverage did not say so: on one live site 27 pages
  nothing links to were missing from a crawl that called itself complete. They are now
  asked for once, at the `https://` address, like any other sitemap page;
  `crawl-sitemap-domain` still reports the `http://` listing.
- **The coverage says which pages bot protection answered.** They counted as measured
  without a word. The coverage line, the dashboard, the desktop app, `audit_status` and JSON
  (`coverage.botProtected`, `botProtectedSample`) now say how many, and that what the site
  serves there was not measured.

- **The fix for `htmlval-size-limit` names the limit the rule measures**, 2 MB. It said 5 MB.
- **The coverage line says when a redirect is judged as a page**: `44 redirected to a page (13
  of them judged as that page, which the crawl has under no other address)`. The checks showed
  more pages than the line did. JSON has the number as `coverage.redirectsJudged`.
- The audit list and the score chart say that their page count is of every URL asked for,
  redirects and errors included.
- **The audit's own requests are not the page's failures.** axe-core asked again for every
  stylesheet of another host, and for one without CORS headers the refusal was reported by
  `js-failed-requests` and `js-console-errors`. It no longer asks, and finds the same
  violations. With the change to `js-failed-requests` above, its failures on four live sites
  fall from 471 pages to 155.
- `js-console-errors` leaves out the message with no words that Cloudflare's Turnstile writes
  to detect developer tools (`%c` and a style). Its real messages are reported.
- **A render that ran out of time names what it waited for**: "still waiting for script
  https://example.com/a.js", up to three requests and the number of the others.
- `perf-lcp-hints` advised `fetchpriority="high"` on a CSS background or a video, which take
  no such attribute. It now advises the preload that does (44 pages on four live sites).
- `perf-lcp-subparts` calls time to first byte the connection and the server, not the server
  alone, and `cwv-lcp` says when it was read: an element drawn later is not seen.
- `images-oversized-delivery` works out the size an image with `object-fit: cover` needs from
  the box it fills; it counted the part that is cut off as waste.
- **The report of an interrupted crawl read like that of a finished one.** The HTML and Markdown
  reports said "Audit passed" for a crawl of which 83 of 418 checks never ran, the agent report
  said nothing of it, and the terminal said so in one line after a thousand others. All of them,
  the dashboard and the desktop app now say it beside the score, "Interrupted after 90 pages: 83
  of 418 checks did not run (broken links, sitemap, duplicates ...)", and list the checks. The
  score is still shown, marked as partial. The JSON has it in `interrupted`.
- The Markdown report said "Found 4 failing checks" above a summary with "Failures: 0", because the
  list has findings of advisory rules and the totals do not. Both numbers stay, and every report says
  how many of the listed findings are advisory: Markdown, the terminal's total and last line, the HTML
  report's tabs and cards, and the LLM report (`advisoryWarnings` and `advisoryFailures` on `<summary>`,
  `advisory` on `<issues>`).
- **"Most important first" opened with findings that are worth no points.** The Markdown and agent
  reports and the terminal ranked by failure or warning, then by impact, and never asked whether the
  rule is advisory: up to five of the first ten entries on nine recorded crawls were. A failure still
  comes before a warning, and among failures, and again among warnings, what the score counts now
  comes before what advisory rules found. Scores, severities and counts are as they were. The HTML report and the dashboard already ranked by score points.
- **One problem was many entries when each page named something else**: an address, an ID, a
  selector, a title. One crawl of 358 pages had 553 failures and warnings in its Markdown report,
  236 of them one cache setting, and the agent report's 150 places went to repeats while 403 were
  left out. Pages with the same problem are now one finding (553 entries become 116; 3,429 become
  1,071 on nine recorded crawls). It shows what was said on the most pages, and lists every other
  page with its own message and details below: folded in Markdown, a line each in the terminal, and
  in `<others>` in the agent report as far as its 150 places go. Two problems of one rule stay two
  findings. The names are left out of the comparison only: messages, stored audits and Compare
  are unchanged.
- The agent report names the rules its limit of 150 findings cut, in `<also-found>`; it gave their
  number alone.
- The terminal ranked a finding on one page like one on every page, and put a failure and a warning
  with the same words in one entry under the first one's label. It now ranks by the share of pages
  checked, as the other reports do, and keeps the two apart.

- `max-image-preview: none`, written with a space, was read as `none`, which is `noindex`. Every
  rule that asks whether a page may be indexed took such a page for a hidden one.

### Measured on recorded sites, step by step

The verdict changes were made in six steps, and each step was measured on
recorded sites against the code before it. Each part names the scoring model it
started from and the one it led to. "Before" and "after" mean that step, and a
later step can have moved the same rule again (the certificate rules, for
example), so read these for the size and direction of a change, not as the
difference between 8.1.0 and 9.0. Afterwards the rules were compared with the
live pages of four sites, 100 pages each. The scores of those pages rose by 4 to 5
points, from about 91 to about 95 or 96, mostly because false alarms went.

#### Scoring model 5 to 6: verdicts that flagged correct pages

**Measured on 27 recorded sites, 270 pages.** The sites were WordPress,
Shopify, Next.js and documentation sites, plus Arabic, Japanese and Russian
sites. Each was crawled to 10 pages and replayed with no network, twice
through the code before these changes and twice through this step. No
result differed between the two runs of one build. These verdicts moved:

| Rule | Pages worse | Pages better | Other change |
|---|---:|---:|---:|
| `security-sri` | 0 | 158 | 0 |
| `a11y-button-name` | 0 | 52 | 0 |
| `core-nosnippet` | 0 | 30 | 0 |
| `links-anchor-text` | 0 | 28 | 0 |
| `links-orphan-pages` | 0 | 14 | 0 |
| `eeat-physical-address` | 1 | 0 | 0 |
| `a11y-aria-valid` | 0 | 10 | 0 |
| `redirect-broken` | 0 | 5 | 0 |
| `crawl-canonical-redirect` | 0 | 1 | 27 |
| `links-localhost` | 0 | 1 | 0 |
| `links-weak-inbound` | 3 | 0 | 0 |
| `core-canonical-header` | 0 | 0 | 270 |
| `core-canonical-loop` | 0 | 0 | 270 |
| `perf-http2` | 0 | 0 | 270 |

"Other change" means the result changed kind, not direction:
- `core-canonical-header` and `core-canonical-loop` are now advisory notes
  with their old verdict;
- `perf-http2` is not measured without `--render`;
- `crawl-canonical-redirect` reports a page with no canonical as not
  applicable.

Notes on the rows:
- The 3 pages where `links-weak-inbound` now warns are 3 of the 14 where
  `links-orphan-pages` stopped warning. Each has one linking page.
- `eeat-physical-address` now warns on one page of a WordPress site, which
  had passed on a person's name read as a street ("st" inside a longer
  word). Every page of a Shopify shop had passed the same way on "st" in
  "request" and passes now on the street address its footer prints
  ("Blvd.", read since this step).
- `a11y-aria-valid` now passes on 10 pages of one Next.js site. Each had
  failed only for `role="graphics-symbol"` on SVG icons.

No other rule moved. `social-tags-in-body` passed on 253 pages and was not
measured on the other 17, which have no share tags.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on the 39
changed rules that the previous code also has. One site's exit code
changed, from 1 to 0: its 10 `a11y-aria-valid` failures were all
`graphics-symbol` roles. No other exit code changed. Four `fail_ci` rules
failed on fewer pages:
- `a11y-aria-valid`: 27 pages on three sites, now 17 on two;
- `redirect-broken`: 8 pages on one site, now 3;
- `crawl-canonical-redirect`: 1 page, now 0;
- `links-localhost`: 1 page, now 0.

Nothing newly failed a gate. Every site now lists `perf-http2` in
`gate.skipped`. No score crossed `fail_under`. `fail_ci` on
`social-tags-in-body` changed no gate.

**Scores.** The overall score rose by 1 on 4 sites and was unchanged on
23. Category scores moved both ways:
- `security` rose on 16 sites;
- `core` fell by 1 or 2 on 12 sites, with no core verdict getting worse,
  because the two canonical notes passed on most pages and no longer count;
- `perf` fell by 1 on the 8 sites where `perf-http2` used to pass.

#### Scoring model 6 to 7: how a crawl reads a site

**Measured on 27 recorded sites, 270 pages.** The sites were WordPress,
Shopify, Next.js and documentation sites, plus Arabic, Japanese and Russian
sites. Each was crawled to 10 pages and replayed with no network, twice
through the code before these changes and twice through this step. No
result differed between the two runs of one build. These verdicts moved:

| Rule | Pages worse | Pages better | Other change |
|---|---:|---:|---:|
| `crawl-sitemap-non-200` | 69 | 0 | 0 |
| `crawl-sitemap-disallowed` | 30 | 0 | 10 |
| `i18n-hreflang-return-links` | 0 | 29 | 0 |
| `links-redirect-chains` | 22 | 8 | 0 |
| `i18n-hreflang` | 0 | 23 | 0 |
| `crawl-canonical-to-disallowed` | 0 | 0 | 13 |
| `crawl-blocked-images` | 0 | 0 | 10 |
| `crawl-hreflang-to-disallowed` | 0 | 0 | 10 |
| `links-broken-internal` | 1 | 9 | 0 |
| `redirect-type` | 0 | 10 | 0 |
| `url-tracking-params` | 6 | 0 | 0 |
| `core-canonical-loop` | 0 | 5 | 0 |
| `crawl-canonical-chain` | 0 | 0 | 5 |
| `crawl-canonical-loop` | 0 | 0 | 5 |
| `crawl-canonical-to-noindex` | 0 | 0 | 5 |
| `geo-markdown-page` | 1 | 0 | 1 |
| `security-hsts` | 2 | 0 | 0 |
| `security-https` | 0 | 2 | 0 |
| `security-ssl-expiry` | 0 | 2 | 0 |
| `url-parameters` | 2 | 0 | 0 |
| `i18n-hreflang-to-non-canonical` | 0 | 1 | 0 |
| `links-chrome-inbound` | 0 | 1 | 0 |
| `links-https-downgrade` | 1 | 0 | 0 |
| `links-inbound-low-quality` | 0 | 1 | 0 |
| `schema-website-search` | 0 | 1 | 0 |
| `security-https-redirect` | 0 | 1 | 0 |
| `social-duplicate-og` | 0 | 1 | 0 |
| `url-slug-keywords` | 0 | 1 | 0 |

"Other change" means a result went from not measured to measured, or the
reverse:
- targets the crawl never fetched are now judged against robots.txt
  (`crawl-canonical-to-disallowed`, `crawl-hreflang-to-disallowed`);
- a robots.txt that answers 404 now means everything is allowed, where it
  used to mean "not fetched" (`crawl-sitemap-disallowed`,
  `crawl-blocked-images`);
- a page served after a redirect is compared with the URL that served it,
  so its canonical chain is measured (`crawl-canonical-chain`, `-loop`,
  `-to-noindex`).

Notes on the rows:
- `crawl-sitemap-non-200` and `crawl-sitemap-disallowed` now read sitemap
  URLs no page linked. A site-wide finding is reported on every page of the
  crawl: one 404, a few 3xx (most of them listed URLs that redirect), and
  listed URLs that robots.txt disallows.
- The hreflang and canonical rows that moved better are pages served after a
  redirect, mostly a trailing slash added. Their self-reference matches the
  URL that served them.
- `redirect-type` and `security-https-redirect` stopped flagging slash
  redirects the crawl caused by requesting `/a` when pages link `/a/`.
- `links-broken-internal` and `links-redirect-chains` moved better where
  relative links used to resolve against a slash-less URL that redirected.
- `links-redirect-chains` moved worse in two ways:
  - on 4 pages that link their own other form;
  - on 18 pages of two sites whose login links redirect 4 or 5 times. Each
    hop that refuses HEAD is now asked again with GET.
- The `security-*` rows are `http://` links whose pages are served over
  `https://`.
- `url-tracking-params` and `url-parameters` now read the page's links as
  written.
- `links-chrome-inbound` and `links-inbound-low-quality` (one page) moved
  with the same relative-link fix.
- `social-duplicate-og` (one page) moved because the page that shared its
  title is no longer crawled: robots.txt is now matched against the form a
  page is linked in.
- `url-slug-keywords` reads the URL requested, which is now the linked form.
- On a start URL that redirects to a locale page, `schema-website-search`,
  `geo-markdown-page` and `i18n-hreflang-to-non-canonical` judge the locale
  URL.

A few more results moved on one site only because its recorded pages
changed between two recording dates, not because of this step. They are
left out of the table.

No other rule moved. `url-parameter-order` passed on all 270 pages.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on the 141 rules
this step changes that the previous code also has. No exit code changed:
every site exited 1 on both builds, and no score crossed `fail_under`.
- Newly failing:
  - `crawl-sitemap-disallowed`: 0 pages, now 30 on three sites;
  - `crawl-sitemap-non-200`: 0 pages, now 10 on one site;
  - `links-redirect-chains`: 5 pages on one site, now 24 on three;
  - `security-hsts`: 38 pages, now 40.
- Fewer failures:
  - `links-broken-internal`: 55 pages on 11 sites, now 44 on 9;
  - `security-https`: 2 pages, now 0;
  - `security-ssl-expiry`: 2 pages, now 0.
- `links-excessive` and `perf-lazy-above-fold` each fail on one more page,
  which only the new build crawled.
- `fail_ci` on `url-parameter-order` changed no gate.

**Scores.** The overall score fell by 1 on 4 sites, rose by 1 on one and was
unchanged on 22. Category scores moved both ways:
- `crawl` fell by 1 to 4 on 8 sites, through the sitemap checks, and rose by
  1 on one;
- `i18n` rose on 6 sites;
- `security` and `redirect` rose on one site each;
- on one documentation site, a different set of crawled pages lowered
  `legal`, `mobile`, `perf`, `images` and `geo` and raised `links` and `url`.

#### Scoring model 7 to 8: LCP and the phone layout (render runs)

**Measured on 8 recorded sites with renders, 80 pages.** The sites were
WordPress, Shopify, Next.js and documentation sites, plus Arabic, Japanese
and Russian sites. Each was crawled to 10 pages with `--render` once, then
replayed with no network, twice through the code before these changes and
twice through this step. A replayed render has no real timing, so the
timing rules (`cwv-*`, `perf-response-time` and the two new rules) are not
in the table. These verdicts moved:

| Rule | Pages worse | Pages better | Other change |
|---|---:|---:|---:|
| `a11y-axe-names` | 33 | 0 | 0 |
| `perf-lcp-hints` | 8 | 29 | 0 |
| `perf-lazy-above-fold` | 3 | 24 | 0 |
| `a11y-axe-frames` | 18 | 0 | 0 |
| `a11y-axe-lists` | 13 | 0 | 0 |
| `a11y-axe-aria` | 5 | 0 | 0 |

Notes on the rows:
- `perf-lcp-hints` moved better on 25 pages whose LCP element is text, where
  the old check had guessed an image from the markup, and on 4 pages whose
  LCP image is in the HTML with `fetchpriority="high"`. It moved worse on 5
  pages whose LCP image is lazy (fail) and on 3 pages whose LCP image has no
  `fetchpriority` where the old check found no candidate (warn).
- `perf-lazy-above-fold` moved better on 24 pages where the lazy first
  images are not the LCP element: they warn instead of failing. It moved
  worse on 3 pages whose LCP element is a lazy image.
- The `a11y-axe-*` rows are pages where a violation an HTML check also
  covers now shows, as a warning: missing or redundant image alt text,
  link names, accessible names that differ from the visible label, frames
  without a title, list markup, and ARIA required children. These
  rules are advisory, so no score moved with them, and no group failed where
  it did not before.
- `mobile-font-size`, `mobile-horizontal-scroll` and `a11y-touch-targets`
  did not move: crawls keep their source checks, and the phone-layout
  readings apply to single-page `--mobile` audits.

One of the 18 frames pages warns on an ad frame without a title that loads
in some renders and not others; it loaded in both runs of this step. One
console error from a third-party script came and went between the two runs
of the code before these changes on one site, and is left out of the table.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on the 17 rules
this step changes that the previous code also has (`perf-lcp-hints`,
`perf-lazy-above-fold`, `cwv-lcp`, `cwv-cls`, the three phone-layout rules
and the ten `a11y-axe-*` groups). One site's exit code changed from 0 to 1:
two of its pages have a lazy LCP image, so `perf-lazy-above-fold` and
`perf-lcp-hints` fail there. Across the sites:
- `perf-lazy-above-fold` failed on 27 pages of 4 sites, now on 6 pages of 4
  sites;
- `perf-lcp-hints` failed on 8 pages of 1 site, now on 6 pages of 4 sites;
- the other gated rules failed on the same pages as before.

`fail_ci` on `perf-lcp-subparts` and `perf-cls-unsized-image` changed no
gate: they warn at most.

**Scores.** The overall score fell by 1 on 1 site, rose by 1 on 1 and was
unchanged on 6. `perf` rose on 4 sites (by 2 to 4) and fell by 1 on 2,
through `perf-lcp-hints` and `perf-lazy-above-fold`; on one site it also
differed by 1 between the two runs of the code before these changes,
through the timing rules. `a11y` did not move.

#### Scoring model 8 to 9: what a render downloaded (render runs)

**Measured on 8 recorded sites with renders, 80 pages.** The sites were
WordPress, Shopify, Next.js and documentation sites, plus Arabic, Japanese
and Russian sites. Each was crawled to 10 pages with `--render` once, then
replayed with no network, twice through the previous code and twice through
this step. A replayed render cannot judge the protocol, transfer sizes,
`content-length`, file redirects or failed requests (the recording answers
every request itself), so those rules were compared on live runs instead:
2 of the 8 sites and a local test site, one run per build, minutes apart.

On the recorded pages, no verdict of a rule both builds have moved. The two
new rules that playback can judge:

| Rule | Pages that warn | Pages that pass |
|---|---:|---:|
| `perf-private-static-cache` | 0 | 80 |
| `perf-preconnect-unused` | 31 (4 sites) | 49 |

Every file these pages load with `Cache-Control: private` comes from
another site (tag managers, ad and analytics services), which
`perf-private-static-cache` leaves out, so it passes on all 80. On the live
runs it warns on the 2 test pages whose own files are sent `private`.

On the live runs (31 pages):

| Rule | Pages that moved | How |
|---|---:|---|
| `perf-http2` | 21 | warn to pass: the files arrived over HTTP/2 (10 pages), or over HTTP/1.1 from a local host (11); the old check warned for want of an `alt-svc` header |
| `perf-minify-css` | 20 | not measured to pass: the old check could not size files sent without `content-length`; the one stylesheet with removable text arrives compressed, so minifying it would save under 2 KiB of the bytes downloaded |
| `perf-minify-js` | 6 | not measured to pass, the same way |
| `perf-asset-compression` | 1 | not measured to pass: files sent without `content-length` are sized now |
| `perf-download-weight` (new) | | warns on 2 pages: one downloads 4,447 KiB, the test page 5,633 KiB with a 3 MB script |

`perf-asset-cache-policy`, `perf-image-encoding`,
`images-oversized-delivery` and the three `redirect-resource-*` rules did
not move on either set of runs. `js-failed-requests` did not move on the
recorded pages; on one live site it failed on one page more with this
step, for a prefetch request the page aborted, which comes and goes
between runs.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on the 9 rules this
step changes that the previous code also has. No exit code changed, on
the recorded sites or the live ones. On the recorded sites no rule failed
on a different page; on one live site `js-failed-requests` failed on 10
pages instead of 9, the aborted request above. On both live sites
`perf-minify-css` left the gate's "not evaluated" list: the old code could
not measure it there. `fail_ci` on the three new rules changed no gate:
they warn at most.

**Scores.** The overall score was unchanged on all 8 recorded sites. On the
live runs `perf` rose by 2 on one site and by 1 on the other, as
`perf-http2` passes and files the old code could not size are measured; the
overall score rose by 1 on the second, and was unchanged on the first and
on the test site.

#### Scoring model 9 to 10: thresholds and severities

**Measured on 27 recorded sites, 270 pages.** The sites were
WordPress, Shopify, Next.js and documentation sites, plus Arabic, Japanese
and Russian sites. Each was crawled to 10 pages and replayed with no network,
twice through the code before these changes and twice through this step,
without a render. No result differed between the two runs of one build, and
both builds made the same requests. These verdicts moved:

| Rule | Pages worse | Pages better | Other change |
|---|---:|---:|---:|
| `core-title-length` | 0 | 110 | 160 |
| `core-description-length` | 0 | 68 | 202 |
| `content-duplicate-description` | 0 | 13 | 0 |
| `perf-response-time` | 0 | 60 | 0 |
| `perf-css-file-size` | 0 | 2 | 0 |
| `perf-js-file-size` | 0 | 0 | 270 |
| `security-x-content-type-options` | 0 | 0 | 270 |
| `security-x-frame-options` | 10 | 0 | 260 |
| `security-external-links` | 0 | 0 | 270 |
| `social-og-description` | 0 | 52 | 17 |
| `social-og-image` | 0 | 0 | 17 |
| `social-og-url` | 0 | 0 | 17 |
| `social-og-url-canonical` | 0 | 0 | 84 |

"Other change" means a result kept its verdict and became advisory, or went
from measured to not measured. Notes on the rows:

- `core-title-length`: titles under 30 characters with three or more words
  now pass; 4 missing titles are not measured.
- `core-description-length`: descriptions of 7 to 118 characters now pass;
  88 missing descriptions are not measured.
- `content-duplicate-description`: 13 unique descriptions of 7 to 47
  characters now pass, as the rule no longer judges length.
- `perf-response-time`: 47 pages between 500 and 800 ms now pass, and 13
  between 1000 and 1800 ms warn instead of failing.
- `perf-css-file-size`: 2 pages failed or warned only on their inline CSS.
  The new advisory `perf-inline-css-size` passed 237 pages, warned on 31 and
  failed 2, where the old inline half fired.
- `security-x-frame-options`: all 10 worse pages are one shop whose only
  framing header is `frame-ancestors *`.
- The Open Graph rows: 17 pages without Open Graph tags now fail
  `social-og-title` alone; 52 pages with a block but no `og:description`
  warn; `social-og-url-canonical` is not measured on 84 pages that lack
  `og:url` (57), a canonical (16) or both (11).

Not exercised by these pages: `security-hsts` (no page was served over HTTP),
`links-onclick`, `redirect-meta-refresh` and `redirect-http-refresh` (no
page has a meta refresh or a `Refresh` header), a wildcard host in
`frame-ancestors`, and the changes that need a render (`cwv-ttfb`,
`perf-asset-cache-policy`, the accessibility rules that take axe-core's
verdict). The render changes were checked on local test pages, and every
other rule moved nowhere.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on 46 rules, 44 of
them rules this step changes that the previous code also has. No exit
code changed: every site exited 1 on both builds, and no score crossed
`fail_under`.
- Newly failing: `security-x-frame-options`, 87 pages, now 97 (the shop with
  `frame-ancestors *`).
- Fewer failures:
  - `social-og-description`: 77 pages on 15 sites, now 8 on 2 (empty tags);
  - `social-og-url-canonical`: 68 pages, now 11 (real mismatches);
  - `social-og-url`: 68 pages, now 51; `social-og-image`: 44, now 27;
  - `perf-response-time`: 19 pages, now 6 (all over 1800 ms);
  - `core-title-length`: 4 pages, now 0;
  - `perf-css-file-size`: 99 pages, now 98.
- `security-x-content-type-options` and `perf-js-file-size` fail on the same
  pages as before: advisory rules still trip a gate when they fail.
- The other two changed rules fail on the same pages on both builds:
  `content-duplicate-description` on 88 (each without a description), and
  `redirect-http-refresh` on none.
- `fail_ci` on `perf-inline-css-size` changed no exit code.

**Scores.** The overall score rose by 1 on 15 sites, fell by 1 on one (the
shop with `frame-ancestors *`, whose framing pass no longer counts), and was
unchanged on 11. `social` rose on 16 sites, by 1 to 13. `security` rose on
14 sites and fell by 1 or 2 on 11, as two header checks left the average.
`perf` rose on 11 sites and fell by 1 on 7, `core` rose by 1 on 4, and
`content` by 1 on 3.

#### Scoring model 10 to 11: large crawls

**Measured on 27 recorded sites.** The sites were WordPress,
Shopify, Next.js and documentation sites, plus Arabic, Japanese and Russian
sites. Each was crawled to 10 pages and replayed with no network, twice
through the code before and twice through this step, without a render. No result
differed between the two runs of one build, and parking pages moved
nothing: no result changed on the 269 pages both builds scored.

One URL changed. On a shop, a link to the customer login redirects to the
shop's account subdomain. The code before scored the login page as the shop's (no
title, no description); this step records it in `coverage.offHost` and
scores the other 9 pages. That shop's overall score stayed 88. Its
category scores moved as the login page's results left the averages:
`core` +5, `geo` +4, `social` +3, `js` +2, `technical`, `schema` and `eeat`
+1; `perf` and `images` -2, `links`, `security`, `a11y` and `mobile` -1.

**Gates.** The runs used `fail_under = 70` and `fail_ci` on the 56 rules
that read the crawl's site graph or its link checks. That shop now exits
0 instead of 1: its only failures were `core-title-unique` and
`content-duplicate-description` on the login page. The other 26 sites exit
as before, and no score crossed `fail_under`.

**Requests.** This step made no request the code before did not. It made 9 fewer
(30,696 distinct against 30,705), all asked by rules on the login page.
The four parts of `extras.crawl.phases` add up to every request started,
32,270 in one run of each site; 1,574 of them repeat an earlier request,
most often an internal link target that the redirect rules ask again
while scoring.

**Memory**, on a local site of 392 KB pages written in four languages:
at 200 pages the heap held after the crawl fell from 1,481 MiB to 38 MiB in
every run. Peak RSS depends on when V8 collects garbage and varied from run
to run: 1,963 to 3,234 MiB for the code before, and 531 to 1,362 MiB for this step
(typically 550 to 750 MiB). Scores were the same, and wall time 30 to 34 s
on both. At 1,000 pages the code before ran out of Node's default 4 GiB heap after
about 540 pages in each run; this step finished with 86 MiB held after
the crawl, about 410 MiB of heap at most while scoring, and a peak RSS of
892 to 2,011 MiB. It also finished 6,000 pages without a stop: 378 MiB
held after the crawl, 1,558 MiB of heap at most while scoring, and a peak
RSS of 3,992 MiB.

The false-alarm fixes, the certificate rules and the image checks came after this
last measurement, still under model 11. So did three more: error pages judged by their
answer alone, lazy-loaded images read by their real file, and pages read in their own
encoding. On the local sites made for them the first moved a score from 86 to 88; the
other two cancelled out at 87, with `images` lower and the garbled titles right.

## [8.1.0] - 2026-12-10

### Added

- **The Mac desktop app is a download now.**
  `https://downloads.seomator.com/desktop/SEOmator-mac.dmg` always serves the
  newest version, signed and notarized by Apple, for macOS 12 or later on Apple
  Silicon and Intel. It does not update itself yet: download it again to update.
- **`seomator self update`** updates a global npm install to the latest
  version, then updates every copy of the seo-audit skill it installed.
  Installed another way (npx, pnpm, yarn, Volta, Bun, a project dependency, a
  source checkout, or on Windows), it prints the exact command instead.
  `--check` only reports: exit 0 when current, 1 when an update exists, 2 when
  it could not tell. `--json` prints one document with a stable error code.
- **`seomator skill install` and `seomator skill update`** install the skill
  that matches the running CLI, from downloads.seomator.com, checked against a
  signed manifest before anything is written. A copy the CLI did not install
  (a git clone from `npx skills add`, say) or one with local edits is left
  alone; `skill install --dir <path> --replace` replaces it and keeps a backup
  in `~/.seomator/skill-backups/`.
- **A once-a-day update check.** In the background, never delaying a command,
  the CLI asks `https://downloads.seomator.com/latest.json` whether a newer
  version exists, and prints one line on the terminal at most once a day when
  one does. The request carries the CLI version, the OS and the install kind.
  It never runs in CI. Turn it off with
  `seomator config update.check false --global`, `SEOMATOR_NO_UPDATE_CHECK=1`,
  `NO_UPDATE_NOTIFIER=1` or `DO_NOT_TRACK=1`.
- **`seomator self doctor`** shows the version against the latest one, and
  each installed skill copy with its version.
- **`npm run release:assets -- desktop`** (maintainers) publishes the notarized
  Mac app at `downloads.seomator.com/desktop/SEOmator-mac.dmg`, always the newest,
  and adds it to the downloads page. It refuses an app that is not notarized.
- **`npm run release:assets`** (maintainers) publishes a release to
  downloads.seomator.com; see `docs/RELEASING.md`.

### Fixed

- **Desktop audits with Core Web Vitals on no longer close the app.** The
  window that renders a page set its viewport before it had loaded anything;
  it now loads a blank page first.
- **The Mac app's window controls are round again** on macOS 26 and later.
  The app no longer moves them to a fixed position, which assumed the smaller
  controls of earlier macOS and drew them out of round. The mounted disk image
  is now named "SEOmator <version>" instead of "SEOmator <version>-universal".
- **Words in any language count as words** (#17). The word splitter kept only
  ASCII letters, so Cyrillic text disappeared and accented words were cut in
  two: a Russian page with ~400 words of body text was "Extremely thin content:
  18 words". It now keeps letters, combining marks and digits in every script,
  which corrects word count, thin content against the site, the page-level
  score caps, mobile parity and article link density for non-English pages.
  English text splits exactly as before.
- **Reading level and keyword density are English-only, and now say so.** On a
  page that declares another language, or whose words are mostly not ASCII,
  `content-reading-level` and `content-keyword-stuffing` report not measured
  instead of "very easy" reading or stuffing flagged on everyday words.

### Changed

- **The New audit form fits a window.** Core Web Vitals and Crawl linked pages
  sit under the URL and show their own settings once ticked; Categories and
  More settings (staging, checking external links again, saving to history,
  page timeout) are closed rows that show their current values. With every
  option in the open the form was 1,411px tall; in a 1190×770 window it is now
  446px, so nothing scrolls. The desktop app, which cannot run mobile parity or
  simulated interaction, says so in one line instead of two disabled options.
  The same form serves the desktop app and the `seomator serve` dashboard.
- **Seven rule names are reworded**, for example `crawl-canonical-loop` is now
  "Circular Canonical Chain" and `core-canonical-multiple` "Canonical Declared
  More Than Once". Rule IDs, checks and scoring are unchanged, so configs and
  CI gates keep working; only the names shown in reports differ.
- **The crawler's User-Agent** now links to the npm page:
  `SEOmatorBot/3.0 (+https://www.npmjs.com/package/@seomator/seo-audit)`.
  A firewall rule matching the old GitHub URL needs updating.
- **Links to the GitHub repository** in the docs, the skill and `package.json`
  `homepage` now point at the npm page or downloads.seomator.com. `serve`'s
  error messages link to the README's new "Dashboard troubleshooting" section.

## [8.0.1] - 2026-11-19

### Changed

- **Rule text is now written in our own words throughout.** 42 rule
  descriptions, a set of fix and impact messages, and the opening, examples
  and troubleshooting sections of `SKILL.md` had matched wording from another
  audit tool's public docs and agent skill, taken in January 2026. All of it
  is rewritten, and a re-scan finds no shared sentence left. Rule IDs, checks
  and scoring are unchanged; only the wording you read differs.
- The error for a non-http(s) URL in `seomator mcp` and the dashboard now
  reads "Cannot audit a file: URL: only http and https are supported".

## [8.0.0] - 2026-11-19

Upgrading from 7.x: see [docs/upgrading-to-8.md](docs/upgrading-to-8.md) for
what can break a script or CI job, why scores move, and what to change.

### Added

- **The report opens on its score, then goes straight to what to fix.** In
  the dashboard, the desktop app and the HTML report, the score leads and one
  fix queue follows from 01, with no fix featured above the rest. Each fix is
  written as an instruction ("Reduce DOM size") with what the check saw, the
  score points it returns, and a brief to copy for a developer. The SEOmator
  agent introduces the queue with one sentence the numbers support ("The
  first five return 2.4 of the 8.8 points this page is missing"); while a
  score cap holds, the score names it and the fix that lifts it.
- **Score points per fix.** Every failing or warning check carries `points`:
  what the score gains if it passes, from the same weights that make the score
  (`src/rules/points.ts`). All of an audit's points add up to what its score is
  missing, on a single page or a crawl; a crawl counts the pages that failed
  and the pages that warned separately (`failedPages`). The dashboard API and
  the desktop app send them on every rule summary, with `categoryWeights` on
  the audit detail.
- **Where the points went:** a strip with one column per category, as wide as
  its weight, whose empty top is what the category costs the score. Pick a
  column to filter the fix queue; the same numbers are one click away as a
  table.
- **The agent in the product.** The emblem appears as a character: crawling
  while a run is live (the only animation that loops), focused over the fix
  queue, and reacting once when a run hands over to its report. Reduced motion
  shows still poses.
- `DESIGN.md`: the design system ("The Fix Brief") the three surfaces follow.
- **CI gates you control.** `--fail-under <n>` on `audit` and `analyze`, and
  `[ci] fail_under` in `seomator.toml`, replace the fixed threshold of 70 (the
  flag wins; `0` never fails on score).
- **`[rules.override]`** re-ranks findings and gates CI on them without
  touching the score. `priority = "high" | "normal" | "low" | "ignore"` moves a
  finding in the "what to fix first" order; `ignore` takes it out of every
  findings list and shows it in a collapsed "Ignored by config" section, and
  JSON keeps it marked `overridden`. `fail_ci = true` exits 1 when the rule
  fails on any page, at any score. A gated rule that ran but took no reading
  also exits 1, so a gate that could not be evaluated never passes silently.
- JSON output carries the CI verdict in `gate`:
  `{ failUnder, score, failedCiRules, unevaluated, exitCode }`. When a run
  exits 1, the last line on stderr says why, for example
  `Exit 1: core-canonical-present failed (fail_ci); score 85 passed fail-under 70`.
- `seomator config validate --config <path> --json` checks a config file the
  way `audit` will, rule ids included, and prints the result as JSON.
- `seomator analyze --config <path>`.
- **`rule_options` reaches the rules.** Rules declare the options they read,
  starting with `technical-soft-404` (`min_words`, `min_words_body`,
  `extra_title_phrases`, `extra_body_phrases`) and `core-description-length`
  (`min_length`, `max_length`). An undeclared key, a wrong type or an
  out-of-range value stops the run with exit 2 and lists the keys the rule
  reads; an unknown rule id is a warning at run start. Values that differ from
  the defaults are stored with the audit, and `compare` treats a change as a
  different measurement. `seomator explain` lists every option.
- **Advisory rules.** A rule can be reported in full, with its findings
  ranked, while not counting toward the score yet. Results carry
  `advisory: true` and each category counts them in `advisoryCount`, outside
  pass/warn/fail.
- **Why a check was not measured.** A `not-measured` result now carries
  `reason`: `not-applicable`, `not-compared`, `needs-render`, `needs-crawl`,
  `could-not-verify`, `probe-failed`, `disabled`, `unsupported` or
  `rule-error`. A `fail_ci` gate reads it: "nothing to find on this page"
  satisfies the gate, "could not look" on any page exits 1. A cross-page check
  (duplicates, orphans, canonical chains) on a single-page run is "could not
  look": it needs a crawl.
- **`seomator mcp`, an MCP server for AI agents.** Registered as
  `seomator-audit`, it serves `audit_url`, `audit_status`, `cancel_run`,
  `list_audits`, `get_audit`, `get_findings`, `compare_audits`, `list_rules`
  and `explain_rule` over stdio. `audit_url` returns a `runId` at once
  (`waitS` up to 25 waits for short runs), one run at a time. Every failure is
  `isError` with `{ code, message, hint }`; an unexpected one carries a
  correlation id and logs its stack to `$SEOMATOR_HOME/mcp.log`. Private,
  loopback and link-local destinations are refused for every request unless
  the server runs with `--allow-private` or `--allow-host <host:port>`, and
  browser renders need `--allow-private` for now. `seomator.toml` (or
  `--config`) is read again at the start of every run. stdout carries
  protocol frames only.
- **`seomator explain <rule-id>`** says what a rule checks, its weight, how to
  fix what it finds, and the `[rules.override]` lines to re-rank it or gate CI
  on it. `--list [category]` prints every rule id, `--json` is for scripts. An
  unknown id exits 2 and names the closest ids.
- **Crawls back off when a site asks them to.** A 429 or 503 is retried up to
  3 times, waiting for the `Retry-After` (cut to `crawler.max_retry_after_ms`,
  default 120 s) or 5 s doubling when there is none, and a host that keeps
  asking gets a longer delay for the rest of the run. A page that never clears
  is reported as rate-limited: it is not scored, and no rule calls it broken.
  After 10 pages in a row fail on one host, the crawl stops asking it and
  lists the rest as not fetched. A start page that stays rate-limited stops
  the run with error code `rate-limited`.
- **Crawls honour robots.txt `Crawl-delay`**, capped at 10 s, and print how
  long the crawl may take before it starts. `--ignore-crawl-delay` or
  `crawler.respect_crawl_delay = false` turns it off.
- **`--max-duration <s>`** (`crawler.max_duration_s`) stops a crawl requesting
  pages after that many seconds and scores what it fetched.
- **Coverage in every report, and a gate on it.** Console, markdown and LLM
  reports say how many pages were measured, for example `Measured 3 of 4
  pages · 1 rate-limited`. JSON carries the counts in `coverage` and sets
  `completionState` to `completed-with-gaps` when pages were skipped.
  `--min-coverage <pct>` or `[ci] min_coverage` exits 1 below the threshold.
- **External links are checked once per run, all of them.** A footer link on
  500 pages is one request, not 500, and a single page checks every external
  link instead of the first 20 (within 30 seconds). A crawl checks up to
  2,000 unique targets within 300 seconds, most-linked first; the
  `links-external-valid` options `max_urls` and `max_seconds` change that.
  Every report lists each broken target once, with the pages that link to it
  (`extras.externalLinks` in JSON).
- **`[external_links]` works.** `enabled`, `timeout_ms` and `concurrency` are
  read, and `cache_ttl_days` keeps settled answers in
  `$SEOMATOR_HOME/link-cache.db` for later runs. `audit --refresh` (now in
  `--help`) checks every link again.
- **New advisory rules** (reported in every format, not counted in the score
  until their verdicts are checked on real sites):
  - `core-unavailable-after`: a past `unavailable_after` date in a robots meta
    tag or X-Robots-Tag removes the page from Google's results, as noindex
    does. Fails a past date, warns one within 30 days or one it cannot read.
  - `core-obsolete-robots-directives`: `noodp` and `noydir` do nothing any
    more.
  - `core-canonical-fragment`: a canonical with `#`, a hash-bang included,
    points at the bare URL.
  - `social-og-image-reachable`: fetches the share image (64 KB, once per run
    however many pages use it) and fails one that does not load, is not an
    image, is over 5 MB or is under 600x315; warns under 1200x630 or off
    1.91:1. A `summary` Twitter card is judged as a square. Sizes are read
    from PNG, JPEG, GIF and WebP headers.
  - `social-meta-multiple`: an `og:*` or `twitter:*` property declared twice
    with different values.
  - `social-twitter-attribute`: `twitter:*` written with `property=`.
  - `social-duplicate-og`: in a crawl, `og:title` or `og:description` shared
    with other indexable pages.
  - `htmlval-body-structure`: reads the raw source for a second `<body>`, a
    `<body>` before `<html>`, or content before `<head>`, which the parser
    repairs out of sight. Markup inside comments, attribute values, scripts,
    textareas and titles does not count.
  - `crawl-indexable-not-in-sitemap`: in a crawl, a page search engines can
    index that the sitemap leaves out. Not measured when the sitemap was read
    only in part.
  - `js-ajax-crawling-scheme`: `#!` links or the fragment meta tag, which
    Google stopped supporting in 2018.
  - `mobile-separate-urls` and `technical-amp-pairing`: a declared mobile or
    AMP version that does not load, or does not name this page as its
    canonical.
  - `images-oversized-delivery` (needs `--cwv`): reads each displayed image's
    natural and displayed size in the rendered page and estimates the bytes
    wasted at a 2x pixel ratio. An image wasting over 4 KiB warns; over
    200 KiB in total fails. The top ten are listed.
  - `perf-unused-js` and `perf-unused-css` (need `--cwv`): the browser's code
    coverage during load, per file. A file wasting 20 KiB warns, 250 KiB in
    total fails, and the top ten are listed as first- or third-party.
    Coverage is collected in the same page load: measured on a fixture, it
    does not change Core Web Vitals. The desktop app cannot collect it yet
    and reports these as not measured.
  - **Accessibility with axe-core** (need `--cwv`): axe-core runs in the
    rendered page, on the CLI, the web dashboard and the desktop app, with
    every rule except experimental and deprecated ones, violations only. Ten
    `a11y-axe-*` rules group the axe rules no SEOmator rule already covers by
    area (names, landmarks, keyboard and focus, tables, lists, media, frames,
    ARIA, language, other), each naming the axe rule, impact and WCAG tags.
    `disable_axe_rules` in `[rule_options]` leaves out known exceptions.
- **Internal Link Score.** A crawl computes PageRank over the site's own links,
  scaled 0 to 100: redirecting URLs fold into their target, a canonicalised
  page passes everything to its canonical, nofollow links pass nothing. Every
  report lists the ten best-linked pages and the ten weakest indexable ones;
  JSON has every page in `extras.linkScores`, and stored audits keep them in
  a table of their own. A metric: it changes no score.
- **Custom checks in `seomator.toml`.** `[[custom.search]]` tests every page
  for text, HTML, head or body content, or a CSS selector, literally or by
  regular expression, limited by `scope`, expecting it present or absent.
  `[[custom.extract]]` pulls text or an attribute from a selector. They run
  beside the rules and never change the score; results are in JSON
  `extras.custom`. Every selector and pattern is checked before a run (exit
  2, naming the entry), a regular expression gets 50 ms per page, and a
  search with `fail_ci = true` exits 1 when a page fails, no page was checked,
  or the time limit stopped one. Every report has a "Custom checks" section,
  the markdown one with one row per extracted value, and stored audits keep
  every value in a table of their own.
- **The web dashboard and the desktop app show the new results.** The audit
  page's score card names how the run ended ("Completed" or "Completed with
  gaps"), what the crawl measured, a capped score's reason, and how many
  checks a browser render would add, with a link to run again with rendering.
  Advisory findings carry a chip and are counted on their own line, checks
  that did not apply are counted apart from the rest, and a "Not measured"
  tab lists the others, each with its reason and the one thing to do about
  it. A "Site" section shows the crawl's notes, broken external links by
  target and pages by Link Score; a "Custom checks" section comes last.
- "Issues to fix" labels a failure "Fails" instead of "Critical", lists
  advisory findings after the scored ones, and orders by the same priority
  the reports use, `[rules.override]` included.
- `--render` names the browser render (`--cwv` still works), and the run form
  calls it "Render in a browser". "Crawl the whole site" is now "Crawl linked
  pages", with the page cap in its hint. "Run again" keeps the audit's render
  and crawl settings.
- While a run waits or checks links, the dashboard and desktop progress view
  say so: "Checking 312 external links", "Waiting on example.com, 12 s", or
  the time a site's Crawl-delay will add.
- The MCP run summary carries `notMeasuredByReason` and `advisoryCount`, and
  its `topFindings` are scored findings only. `get_audit` takes `maxFindings`
  (default 50).
- `seomator init` appends commented examples of `[ci]`, `[rules.override]`,
  `[rule_options]` and `[[custom.*]]`, each valid once uncommented.
- The README says where SEOmator fits, and `docs/upgrading-to-8.md` covers
  the upgrade from 7.x.
- The MCP `audit_url` tool takes `respectCrawlDelay` and `maxDurationS`, and
  refuses up front with `crawl-too-slow` when the site's `Crawl-delay` means
  the crawl cannot finish in time. Its summary carries `coverage` and
  `completionState`.

- The dashboard's empty history (desktop app and `seomator serve`) shows an
  illustration in the house image style: the SEOmator agent scanning a site,
  with the audit history it will leave below it. It comes as a light and a dark
  twin of the same drawing, and switches with the theme.
- The HTML report has a tab icon: the emblem, inlined, so the file still needs
  no network.

### Changed

- **One fix queue, ranked by points across failures and warnings.** A heavy,
  widespread warning can now come before a narrow failure; the status shape
  still says which is which. The HTML report ranks the same way, and its
  category sections follow the same order.
- **Colour only where it is wrong.** Scores of 80 and above are drawn in ink,
  70 to 79 in amber and under 70 in red; nothing in the grade ladder is orange
  any more (the D grade was `#c2410c`, next to the brand orange). Passing
  checks are quiet; green now means "better than the last run". The terminal
  keeps its own green-for-good palette.
- Status is a shape beside its word everywhere: a filled square fails, a
  half-filled one warns, an open one passes, a dashed one was not measured and
  a circle is advisory.
- The audit page has no category sidebar or score ring: the score is a plain
  number at the top, with what it is missing, what it did not count, and what
  changed since the last run beside it. Export formats sit in one menu and
  Delete in the ⋯ menu.
- **All checks reads like the rest of the report.** Each category is one white
  surface with hairline rows (it was faint grey boxes on the grey page), the
  filters stay pinned under the app bar while you scroll the list, the active
  filter is ink with each status's shape beside it, Expand all / Collapse all
  sits next to them, and choosing Warnings or Not measured opens the
  categories that have them. "Details · 3 items" is a real control, and a
  single-page audit no longer prints a "/" page chip on every check.
- **The score is a measured bar.** Under the number, a meter shows the exact
  score with the missing part hatched and a notch where each grade starts, and
  one line says what the next grade costs in the queue's own terms ("3.5 points
  to Good: the first 3 fixes get you there"). Grades read the rounded score,
  so the gap is to half a point under the threshold. The same meter sits beside
  every category score and in the history table, and the HTML report has it too.
- Interaction details: buttons answer a press (scale 0.97), hover styles only
  apply where there is a hovering pointer, menus grow from their trigger and
  take arrow keys, Home and End, the strip's tooltip appears after a moment and
  then follows the pointer instantly, fix-queue rows show a chevron and open
  on a click anywhere, and the report shows its own shape while it loads.
- **The run form offers every option a run takes.** Core Web Vitals with its
  mobile render and interaction run, crawl with pages, pages at once, a time
  limit and ignoring the site's crawl-delay, staging, the categories to run
  (with each one's weight), the page timeout, checking external links again,
  and saving to history. An option that needs another first, or that this app
  cannot do, stays on the page with the reason instead of disappearing. A
  summary beside the form says what the run will do and gives the same run as
  a `seomator audit` command to copy.
- The dashboard and desktop run API take `staging`, `refresh`,
  `ignoreCrawlDelay` and `maxDuration` (seconds), as the CLI's `--staging`,
  `--refresh`, `--ignore-crawl-delay` and `--max-duration` do.
- The primary button's label is white, as on seomator.com (3.3:1, the brand's
  own call; a test holds it above 3:1).
- The run screen shows the phase as its headline, a 2px progress line, the
  latest results and the run's scope, with Stop beside it.
- History is a ledger: thousands separators, no green or red count columns.
  The row of site cards above it is now a Site menu in the table's header,
  with each site's latest score and change.
- Corners stop at 6px (4px on controls); status colours follow seomator.com
  (fails `#be1212`, improved `#167a34`).
- The HTML report carries Geist and Geist Mono inline (about 70 KB), so it
  reads in brand type offline, including when exported from the desktop app.
- **Breaking: a config that does not mean what it says stops the run.**
  `audit` and `analyze` now run the same checks as `config validate` before
  the first request, and exit 2 with error code `config` on any error: an
  out-of-range value, an unknown rule id or key in `[rules.override]` (with a
  "Did you mean" suggestion), or a `fail_ci` rule that `[rules]` or
  `--categories` leaves out. These configs used to run and ignore the bad
  part. `config validate` now exits 2 on an error (it exited 1) and prints to
  stderr.
- **Breaking: a bad flag or argument exits 2, not 1.** Exit 1 now always means
  a gate failed (score, `fail_ci`), never that the command line was wrong.
- The JSON schema version is 4 (`gate`, `warnings`, `RuleResult.overridden`,
  `reason`, `advisory`, `CategoryResult.advisoryCount`).
- **A check that crashes is not measured, not failed.** It used to score as a
  `fail` at the rule's full weight, blaming the site for the engine's bug. It
  is now `not-measured` with reason `rule-error`, and never moves the score.
- A page's canonical is read from the HTTP `Link` header when the HTML has
  no `<link rel="canonical">`, and its noindex from the `googlebot` meta tag
  and Google-scoped `X-Robots-Tag` (not other engines'). The score caps and
  the crawl's per-page records now share one reader.
- The `reset*Registry` and `get*RegistryStats` helpers of the duplicate rules
  are gone; nothing needs resetting between audits any more.
- The `blog` preset wrote `rule_options` for `meta-tags/description-length`, a
  rule id that does not exist. It now writes `core-description-length`.
- **`crawler.max_pages` defaults to 10** (was 100), the same as `-m`, so a crawl
  with no config covers the same pages whichever way it is started.
- **`crawler.per_host_concurrency` works** (default 2). A crawl stays on one
  host, so it now loads at most 2 pages at once by default, whatever
  `concurrency` says. Raise both to crawl faster.
- **robots.txt groups match the crawler's product token.** A group applied when
  its `User-agent` appeared anywhere in the header, so `User-agent: bot`
  governed `SEOmatorBot/3.0 (+https://...)`. It now applies only when it
  starts a product token (`SEOmator` still matches), the longest match wins,
  and `*` is the fallback. A crawl can reach pages a broad group blocked
  before.
- **Checks that need a browser render say so the same way.** Without
  `--render`, the 42 render-only checks (rendered DOM, Core Web Vitals,
  assets, mobile parity, image sizing, unused code and accessibility with
  axe-core) are reported not measured with reason `needs-render`, and the
  console report adds one line: "42 checks need a browser render: rerun with
  --render". A render that ran and failed reports them as could not verify.
  `seomator explain` says when a rule needs a render.
- **Dates are judged against the run's clock.** Every page of a run shares
  one start time, and `seomator analyze` judges a stored crawl's dates
  (sitemap `lastmod`, `unavailable_after`) against the time it was crawled,
  not the time it is replayed.
- **`a11y-color-contrast` and `a11y-touch-targets` use axe-core's verdict when
  the page was rendered** (`--cwv`): measured colours and laid-out target
  sizes instead of guesses from the source, and a serious violation now
  fails. Without a render they keep their heuristics. This moves the
  accessibility score of `--cwv` runs.
- New dependency: `axe-core` (MPL-2.0, used unmodified). It is loaded only
  when a page is rendered.
- **A crawl scores four pages at a time, and a category's rules run
  together.** Rules that make requests no longer wait on each other, and the
  run's request limits still apply. Results are merged in page order, so they
  do not depend on which page finished first.
- **Site-wide questions are asked once per run.** robots.txt, the sitemap,
  the made-up URL that tests the 404 page, the GEO well-known files, PDF sizes,
  redirect hops and internal link statuses were requested by every page's
  rules: a 20-page crawl tested the 404 page 20 times. Every request that is
  not a page now goes through one service per run, which asks each distinct
  question once and limits requests per host.
- **An external link counts as broken only when its target is gone**: 404,
  410, another 5xx, or a domain that does not resolve. A 401, 403, 429, 999 or
  a timeout used to warn; now it is listed as "could not verify" and never
  changes the status. This is part of scoring model 5.
- **`social-og-image-size` checks the declared size against the real one.** It
  used to grade the declared `og:image:width` and `og:image:height` alone,
  warning when they were missing. It now fetches the image and warns only when
  the declaration is wrong; whether the image is big enough is
  `social-og-image-reachable`'s check. Pages without declared dimensions are
  not measured. Part of scoring model 5.
- **Breaking: a page that answers 503 is retried before the run gives up.** A
  single-page `audit` of a start page that stays 503 now fails with error code
  `rate-limited` (still exit 2) instead of `http-error`, and the message says
  the site may be down.
- Web, desktop and MCP runs stop requesting pages after one hour, unless they ask
  for up to a day, and score what they fetched. The CLI has no limit unless you set one.
- Requires Node.js 20.18.1 or later (was 20.3.0). The HTML parser already
  needed it; `package.json` now says so.
- **The new SEOmator brand, from seomator.com.** The logo is the orange emblem
  and the new wordmark, drawn from the designer's files byte for byte, in the
  desktop app and dashboard header, the HTML report, the favicon and the app
  icon (which now sits on Apple's 824px icon grid). The interface drops slate
  and zinc for neutral greys with no colour cast, selection, focus and links
  are ink, and the brand orange `#FE5000` is kept for the agent at work (the
  progress bar) and the one primary action on a screen (Run audit, Run again),
  with ink text on it for AA contrast. The CLI banner and the crawl progress
  bar are orange too. Text is set in the brand's Geist, with Geist Mono for
  readouts, URLs and numbers; both faces ship inside the dashboard and the
  desktop app, so nothing is fetched at runtime. The single-file HTML report
  falls back to the system font.

- **Breaking: the browser render is opt-in. Add `--cwv` to get it.** `seomator
  audit` used to start headless Chrome on every run to measure Core Web Vitals
  and capture the rendered DOM. That one step was most of the runtime: a small
  local page took 8.6s with a cold browser and 1.3s warm, against 0.4s without
  it, and example.com took 7.6s against 4.3s. Under `--crawl` it ran once per
  page. `audit` and `serve --audit` now skip it unless you pass `--cwv`, and a
  dashboard API request that leaves out `measureCwv` skips it too. The run form
  shared by the dashboard and the desktop app already started with it off, so
  every surface now has the same default. Without the render, the Core Web
  Vitals, JavaScript-rendering and rendered-asset rules report "not measured".
  They carry no weight, so they do not cost points. `--no-cwv` still parses, so
  existing scripts keep working, but it now does what the default does. Your
  next default audit of a site you used to audit with the render will show
  `compare` a different run profile. `compare` reports that as a measurement
  change, not a regression, and `--fail-on-regression` does not fail on it.
  Pass `--cwv` to keep comparing like for like. `--mobile` and
  `--simulate-interaction` still turn the render on by themselves, as before,
  unless `--no-cwv` is also given.
- The `--no-cwv` hints in rule messages now read "run with `--cwv`", and the
  mobile-parity hint reads "run with `--cwv --mobile`".

### Security

- **Text from the audited site cannot inject into reports.** The markdown
  report escapes `<`, `>` and `&` and collapses line breaks in everything it
  prints from a page, so a title or an extracted value cannot render as HTML
  in a markdown viewer or break a table. The console report drops control
  characters from everything it prints, so a page cannot send escape
  sequences to the terminal through a title, a URL or an attribute a rule
  quotes.

- **`seomator analyze` checks links under the same network policy as
  `audit`.** Replaying a stored crawl ran its link checks with no policy, so a
  stored page of a public site linking to a private or cloud-metadata address
  made this machine request it.

- **A public site can no longer point an audit at your network.** Every
  request the engine makes, from `audit`, `crawl`, `analyze`, the dashboard,
  the desktop app and MCP, now goes through one network module. When the site
  you audit is public, a link, image, redirect or sitemap entry on it that
  resolves to a loopback, private, link-local (cloud metadata), shared or
  unique-local address is refused instead of requested. The address is checked
  when the connection opens, after DNS, so a hostname that changes its answer
  between check and connect cannot get through, and every spelling of those
  addresses (IPv4-mapped IPv6, decimal, NAT64) is covered. Auditing a site on
  `localhost` or an intranet still works: that host, and any private host its
  start page redirects to, is let through, held to the addresses it resolved
  to when the run started, so a DNS answer that changes mid-run cannot open
  the guard. Other private hosts its pages link to are refused, and read
  "could not verify". A refused request reports error code `private-address`.
  Browser renders are not covered yet: the browser loads a page's own
  resources without the check, so MCP refuses a render unless the server runs
  with `--allow-private`.
- Response bodies are read with a cap: 10 MB for a page or robots.txt, and
  50 MB for a sitemap, decompressed. A huge or endless response, or a small
  gzip that expands without limit, can no longer exhaust memory.

### Fixed

- The web dashboard never loaded its build facts: it asked only the desktop
  app's bridge, so it had no rule count, no capabilities and no category list.
  It reads them from `/api/info` now.
- "Run again" on a stored audit dropped the audit's crawl and render options.
  A stored audit keeps them on the audit row, which the page now reads.
- The HTML report's fix queue listed a rule twice when a crawl found it
  failing on some pages and warning on others, and each row printed the
  rule's whole points: a 40-page crawl showed "Add async/defer to scripts" at
  03 and 04, +0.5 each, and counted 115 fixes where the dashboard counted 105.
  The queue holds one entry per scored rule now, at its worst status and with
  every page it was found on, and advisory findings, which score nothing yet,
  are no longer counted as fixes.
- **Valid language tags were reported as invalid** (#14).
  `i18n-lang-attribute` warned on `<html lang="es-419">`, `EN-US` and
  `de-CH-1996` and passed the malformed `es419`; `i18n-hreflang` and
  `i18n-hreflang-incoming-invalid` failed hreflang codes with a script
  subtag (`zh-Hant`, `zh-Hans-US`) or a lowercase region (`en-gb`). The three
  rules share one check now (`src/rules/i18n/language-tag.ts`): `<html lang>`
  takes any well-formed BCP 47 tag in any case, and hreflang takes a language
  with an optional script and region, in any case, as Google reads it.
  Numeric regions and variants stay invalid in hreflang, which Google does not
  document. A two-letter language must exist, so a country code in its place
  (`hreflang="GB"`) still fails, and `en-GB` beside `en-gb` is reported as
  the duplicate it is.
- **Rule overrides now reach every fix queue.** The dashboard, desktop app and
  HTML report leave `priority = "ignore"` findings out of the queue while
  keeping their points in the score maths, and apply `high` and `low` to the
  queue order without changing the points a fix prints.
- Dashboard and desktop crawls use the CLI's default limit of two requests at
  once per host. The run form now says that its Pages at once setting is a
  cross-host limit.
- A domain's first audit returns an empty comparison instead of two console
  404s. `web:dev` proxies its API with the local server's per-launch token, and
  the web header and points strip no longer overflow a 375px screen.
- **The dashboard showed checks that took no reading as warnings.** A stored
  rule that was not measured on any page came back as a warning-shaped row,
  so it took a warning icon and could be listed under "Issues to fix". It now
  comes back as not measured, live and from the database alike.
- Link Score's "weakest pages" no longer repeats the best-linked list on a
  small or evenly linked site.

- **A page the site kept rate-limiting is not a sitemap error or a broken
  hreflang target.** `crawl-sitemap-non-200` and `i18n-hreflang-to-broken`
  read its 429 or 503 as an error; they now count it with the pages that could
  not be fetched.
- **Sitemap orphans are not cleared on a partial sitemap.** The sitemap loader
  dropped, without a word, sitemaps it could not fetch or parse, URLs past
  50,000 and sitemaps past its limits. It now records each, and
  `crawl-sitemap-orphan-urls` reports not measured, instead of passing, when
  part of the sitemap was not read. Orphans it does find are still reported.

- **Sitemap orphans no longer depend on the order pages were audited.**
  `crawl-sitemap-orphan-urls` grew its list of linked URLs page by page, so
  the first page of a crawl compared the sitemap against its own links only
  and reported almost every sitemap URL as an orphan. It now compares against
  every URL the whole crawl reached, and every page reports the same answer.
- `links-broken-internal` no longer calls a link broken because its host kept
  answering 429 or 503 after the retries; it is counted as not checked.

- **A stored audit keeps its score cap.** The `audits` table kept the run
  options but not the cap, so history, `seomator report` and the dashboard
  showed a capped score with no reason, which is the confusion the cap was
  added to prevent. The cap, the caps a staging audit waived, and the
  `[rules.override]` marks are now stored in a new `extras_json` column and
  come back with the audit. Each result also keeps its not-measured `reason`
  and `advisory` flag, and a crawl keeps its completion state and the counts
  of pages it could not measure, so a stored crawl with gaps still reads
  "Completed with gaps" and prints its "Measured 2 of 3 pages" line. A stored value that cannot be read loads as empty, with
  a line on stderr naming the audit, and the rest of the audit is intact.
- **`audit` reads `[crawler] max_pages`, `concurrency` and `timeout_ms` from
  `seomator.toml`.** It passed the defaults of `-m`, `--concurrency` and
  `--timeout` to the config loader as overrides, so the file's values never
  reached it. A flag now wins only when you type it. The console banner's
  `Config:` line names the file in use, found or given.
- **Duplicate checks compare the whole crawl, so the first page of a group is
  flagged too.** `core-title-unique`, `content-duplicate-description`,
  `content-duplicate-exact` and `content-duplicate-near` kept their own
  registries as pages were scored, so the first page of a duplicate group
  passed, only later pages were flagged, and the answer depended on scoring
  order. They now read the finished crawl: every page in a group is flagged,
  and shuffling the scoring order changes nothing. Only pages a search engine
  would index are compared: status 200, not noindex or robots-blocked,
  self-canonical (or no canonical), and not a later page of a series, so a
  paginated archive or a `?color=red` variant canonicalised to its product no
  longer counts as a duplicate. A page outside that set is `not-measured`
  with reason `not-compared` and says why. `content-duplicate-h1` uses the
  same set. Each check declares `include_paginated` and
  `include_non_indexable` options to widen it.
- **Near-duplicate detection reads every language and scales.** The
  tokenizer dropped everything outside ASCII, so a Turkish or Greek page
  looked empty. It now keeps Unicode letters and digits. Pages are compared
  through MinHash candidate pairs confirmed by exact similarity, so a 10,000
  page crawl is compared in seconds instead of 50 million set intersections,
  and `fail_threshold` / `warn_threshold` (0.8 / 0.6) are rule options. A
  crawl so template-heavy that it yields more than five million candidate
  pairs reports `could-not-verify` instead of running without bound.
- **Soft-404 detection stops failing real pages.** It matched "error", "404"
  and "not found" anywhere in the title or H1, so long pages titled "Error
  Handling in Rust", "Terrorism Studies MA" or "Book Room 404" failed. It now
  takes two signals. The first is a title or H1 that *is* an error message:
  any segment (split at `|`, `·`, `–`, `—`, ` - ` and `: `) equals "404",
  "page not found", "not found", "error 404", "404 not found", "this page
  could not be found" or "oops! that page can't be found"; or text that says
  so ("no longer available", "does not exist" and similar, on word
  boundaries). The second is a thin page: under 500 words with the title or
  H1 signal, under 100 with the text signal alone. Common CMS defaults such as
  "404 - Page Not Found | Shop" are now caught. This is part of scoring model
  5: `compare` reads audits from before it as a different model, not a
  regression.
- **Crawls now use the concurrency you set.** A crawl worker that found the
  queue empty waited 100 ms and then quit for good. The start page almost
  always takes longer than that, so every other worker left before the first
  links were queued, and crawls ran one request at a time whatever
  `--concurrency` or `crawler.concurrency` said. Idle workers now wait for a
  running page to finish, and stop only when the queue is empty and nothing
  is in flight. Crawls with `concurrency` above 1 are faster, and may reach
  pages in a different order.
- **The CLI no longer hangs in a terminal that reports 0 columns.** Some
  embedded terminals and CI shells report a width of 0. The category spinner
  divided by it and tried to erase an endless number of lines, so `audit`
  never finished. It now prints plain lines there.
- **A crawl whose start page cannot be reached exits 2.** The crawler recorded
  the failure as one more broken page, so a dead site, a typo in the host or a
  refused connection did not stop the run: `audit --crawl` scored zero pages
  and exited 1, and `seomator crawl` printed "Crawl complete!" and exited 0.
  Both now stop with the same message and hint as a single-page audit.
- **The LLM report counts every page a rule was measured on.** In a live
  crawl, `pages="N" of="M"` counted M from the failing pages only, so it
  always read "3 of 3" even when the rule passed on a fourth page. It now
  counts every page with a reading, as stored audits already did.

## [7.0.0] - 2026-10-15

### Added

- **`--staging`, for auditing a site kept out of search on purpose.** On `audit`
  it waives the noindex and robots.txt caps, and a crawl ignores robots.txt, so a
  staging site behind `Disallow: /` can be crawled past its first page. The
  content caps still apply. What it waived is listed under the score as the
  launch checklist (`waivedCaps` in JSON, `<waived-caps>` for `--format llm`).
  `analyze --staging` waives the noindex cap on a replayed crawl. A staging
  audit is recorded on its run, and `compare` reports it as not like-for-like
  against a production audit.

### Changed

- **Breaking: a crawl is capped when its start page cannot be indexed.** 6.0.0
  capped single-page audits only, so the same site scored 20 in a single-page
  audit and 92 in a crawl when every page was noindex, and 93 behind
  `Disallow: /`, from the one page robots.txt let the crawler fetch. Those are
  the two common launch accidents, staging settings shipped to production, and
  the mode meant to check a whole site missed both. A crawl now takes the
  noindex (20) and robots.txt (20) caps of its start page. A noindex page deeper
  in the site, usually deliberate, caps nothing: content caps stay per-page.
  `analyze` applies the noindex cap to a replayed crawl, robots.txt not being
  stored with one. A crawl of a staging site now exits `1` unless run with
  `--staging`. `SCORING_VERSION` is 4.
- **The guides in `docs/` are rewritten and checked against the code.** Each
  page now does one job, following [Diataxis](https://diataxis.fr/): a tutorial
  (the quickstart), how-to guides (AI agents, the local dashboard, the desktop
  app), references (rules, configuration, storage) and explanations (the
  introduction and the architecture). `docs/README.md` indexes them by type and
  by task, and every guide keeps its file path. The rules reference now matches
  the registry, which corrected 182 rule names, 88 severities and 123
  descriptions. Claims the code contradicted are gone, such as `--refresh`,
  `--resume` and a global `config.toml`. `npm run check:docs` now checks five
  more pages, the per-category rule counts in the rules reference, and the
  version the guides show.

### Removed

- **The four PRDs in `docs/`.** They recorded plans as they stood when written
  and were not kept current. Git history keeps them; read one with, for example,
  `git show v6.0.0:docs/PRD-local-web-dashboard.md`.

### Fixed

- **`compare` reads a 5.x → 6.0.0 upgrade as a model change again.** 6.0.0
  raised the scoring version so that `compare` would not count an upgrade as a
  regression. But only `analyze` stored the scoring version; `seomator audit`, the
  dashboard and the desktop app did not. So after upgrading,
  `compare --fail-on-regression` exited 1 on any page whose score dropped, such
  as a noindex staging page going from 90 to its cap of 20. Every surface now
  stores the scoring version and rule filters the engine recorded.

  Audits saved before this fix have no recorded scoring version, so `compare`
  treats the first comparison against one of them as a model change
  ("scoring model: not recorded → 4"). That is the correct reading, and it
  happens once per site after upgrading. `compare` also now shows an empty
  disabled-rules list as "none" instead of "all".
- **`schema-present` no longer treats Open Graph tags as structured data.** It
  counted any `property=` attribute as RDFa. A page with ordinary
  `<meta property="og:*">` tags and no structured data was told "Structured data
  found (RDFa)" and got a warn instead of a fail.
- **`crawl-indexability-conflict` reads Googlebot's robots.txt group**, as the
  score cap does. It used to merge the Disallow lines of every group, so it
  could warn "blocked by robots.txt" about a page Googlebot is allowed to crawl.
  It also no longer downloads robots.txt a second time.
- **A refused connection now has its own error code.** `seomator audit`
  reported `{"code":"unknown","message":"fetch failed"}` for a URL nothing listens
  on. Refused, reset and unroutable connections are now `unreachable`, and
  rejected TLS certificates are `tls`. Each comes with a hint.
- **The skill documents the new not-measured checks and the error codes.**
  `SKILL.md` lists the cross-page checks that are not measured on a single page,
  and the checks that report not measured when there is nothing to grade.
- **`compare --json` output stays parseable.** With `--fail-on-regression`, a
  pair of audits measured differently printed the JSON document and then a
  plain-text "Not failing on regression" line, so piping it to `jq` failed. The
  note now goes to stderr; the document already says `"comparable": false`.
  `compare --trend --json` with no stored audits printed plain text and exited
  `1`, the below-threshold code. It now prints the structured `no-audits` error
  and exits `2`. The no-audits hint names a command that runs,
  `seomator audit https://<domain>`, instead of a bare domain with `--save`.
- **The skill's instructions match the CLI.** `SKILL.md` showed a JSON error
  object for `--format llm`, which prints XML. It said every command shares the
  same three exit codes, but a command line the parser rejects exits `1` with
  nothing on stdout, which an agent would read as a low score. It told agents to
  create a config with `seomator init`, which writes nothing without a terminal
  (`init -y` does), and recommended Node 18 when the package requires 20.3. It
  now also lists `--staging` and says what `--fail-on-regression` counts as a
  regression.

## [6.0.0] - 2026-10-15

### Added

- **8 rules** that finish the coverage expansion. The registry is now **373 rules**.
  Category weights are unchanged, so each new rule dilutes its category average.
  These eight are not in the published `@seomator/seo-audit@5.1.0` package.

  - Content: a page far shorter than the median page of the same kind, and a
    title that drops the suffix most of the site uses. Both need a crawl of
    at least four pages.
  - Crawl: a linked PDF whose `Content-Length` is over 10 MB. A missing length
    is skipped, and a page with no PDF links passes.
  - Schema: one organization or person name published under two absolute `@id`s.
  - E-E-A-T: one organization name with more than one phone number or address.
    Different names are treated as different places.
  - GEO: a Markdown representation of each URL other than `/`, and an HTTP 402
    that names payment terms. The root URL stays on `geo-markdown-response`.
  - Accessibility: an explicit ARIA widget role missing its required parent or
    child. A normal list is left to `a11y-list-structure`.

  **Scores move** on sites that fail the new checks, and slightly on sites that
  pass them, because content (25 → 27 rules), crawl (37 → 38), schema
  (18 → 19), eeat (15 → 16), geo (11 → 13), and accessibility (35 → 36) now
  average in more results. On the pinned fixture the overall score stays 91.

### Changed

- **Breaking: a page-level condition can cap the overall score.** The overall
  score is a weighted average of 20 categories, and most of that weight sits in
  checks that read the same on every page of a server, so an average could not
  say "nothing else matters". On one well-configured server, a page Google is
  told not to index scored 94, a page holding the single word "x" scored 85,
  and a page with one four-word sentence scored as high as a full article (95).

  A single-page audit now holds the overall score at the lowest ceiling that
  applies, and every report prints the cap and the category average beneath
  the score:

  | Condition | Ceiling |
  |-----------|---------|
  | `noindex` for Google, in a robots meta tag or `X-Robots-Tag` | 20 |
  | robots.txt disallows the page for Googlebot | 20 |
  | No `<title>` and fewer than 20 words of main content | 30 |
  | Fewer than 20 words of main content | 49 |
  | No `<title>` | 69 |

  Every ceiling is under 70, so these pages now exit `1`. A staging site that is
  noindex on purpose fails CI; its uncapped score is `scoreCap.uncappedScore` in
  the JSON output. Category scores do not change.

  Crawl audits are not capped: a site score aggregates pages, and one noindex
  page among fifty is usually deliberate. A client-rendered app shell audited
  without rendering (`--no-cwv`, or the desktop app's default) gets no content
  cap, because its words were never read. Soft-404 detection is not a cap: it
  keys on words such as "error" in the title.

  `SCORING_VERSION` is 3, so `compare` reports a model change rather than a
  regression. `AuditResult` gains an optional `scoreCap`, and `ScoreCap` is
  exported. Stored audits do not keep `scoreCap` yet, so history views show a
  capped score without its reason.

### Fixed

- **Wrong or misleading verdicts in about 60 rules, found by reverse-checking all
  373 rules against developer.mozilla.org.** Each verdict was compared with the raw page,
  not with the rule's own logic. Every fix carries a regression test.
  - **False failures.** Open Graph tags written as `<meta name="og:*">` were
    reported as missing (6 rules); they are now found, with a warn for the
    deviation from `property=`. Inline SVG `<title>` elements no longer count as
    document titles. RDFa and microdata `<meta>` in `<body>`, buttons named by
    `aria-labelledby`, and RDFa or microdata breadcrumbs now pass. A
    case-normalizing 301 is no longer a "redirect loop".
  - **Link checks.** A check that got no answer (timeout or network error) is
    reported as unchecked, not broken. Every status check confirms a failed HEAD
    with GET, since some servers reject HEAD. Each distinct URL is checked once:
    448 links became 355 requests on MDN.
  - **Page text.** Script and stylesheet source, including CSS inside
    declarative shadow roots, is no longer counted as page text.
    `content-text-html-ratio` had passed MDN at 33.6% (really 6.4%), and
    `content-duplicate-near` flagged 5 of 6 MDN pages as near-duplicates. It now
    compares main content.
  - **Sitemaps.** The URL and size limits apply to each sitemap file behind an
    index instead of the index itself, which reported "0 URLs".
    `crawl-sitemap-domain` checks the page URLs. A URL repeated inside one file
    is no longer reported as listed by two sitemaps.
  - **Not measured instead of a guess.**
    - Five cross-page rules no longer pass a single page they have nothing to
      compare with.
    - The three JSON-LD validators no longer each warn about a missing JSON-LD
      that `schema-present` already reports.
    - `a11y-color-contrast` no longer passes after examining nothing.
    - The entity rules no longer pass a crawl with no structured data.
  - **Smaller corrections.**
    - `i18n-hreflang` no longer claims a "single-language site". It now warns
      when a page links to its own translations without hreflang.
    - `content-mime-type` accepts a `<meta charset>` in the first 1,024 bytes.
    - `security-csp` counts `default-src` and `X-Frame-Options`.
    - `a11y-touch-targets` reads real CSS rules and cites the right success
      criteria.
    - Wrapping labels with nested text count as labels.
    - `eeat-citations` counts only outside sources in the content.
    - `content-article-links` measures links and words on one scope.
    - `technical-trailing-slash` flags only a path linked both ways.
    - `links-redirect-chains` samples distinct pages.
    - The `htmlval` head checks read the source the parser repairs, so they can
      fail at all.
  - **Scores move** on sites these affected. On the pinned fixture: content
    97 → 96, eeat 87 → 90, overall unchanged at 91.
- The README features list and contents link still said 332 rules. The catalog
  weights now match the registry (core 11%, performance 10%, accessibility 7%),
  and the lines for DOM size, response time, page weight, inline JavaScript,
  HTML size, `noscript` in `head`, canonical-plus-noindex, and AI crawler
  access describe what those rules measure.

## [5.1.0] - 2026-09-22

### Added

- **12 rules from the coverage-expansion plan.**
  The registry is now **344 rules** across the same 20 categories. Category
  weights are unchanged, so each new rule dilutes its category average.

  - Content: mojibake, unrendered Markdown, template leftovers, a stale footer
    copyright year, published-date disagreement, and long text hidden with an
    inline style.
  - Links: `rel=nofollow` on a same-host link.
  - Schema: identity entities without an absolute `@id`, and `AggregateRating`
    on a legal or account URL or with a `ratingValue` the reader cannot see.
  - GEO: `Content-Signal` syntax and contradictions in robots.txt (unmeasured
    when robots.txt was not fetched), and a report-only `noai` / `noimageai` check.
  - Security: cross-origin scripts and stylesheets with no `integrity` hash.

  **Scores move** on pages that fail the new checks, and slightly on pages
  that pass them, because content (19 → 25 rules), links (24 → 25), schema
  (13 → 15), geo (5 → 7), and security (23 → 24) now average in more results.

- **21 more rules** from the same plan. The registry is now **365 rules**.
  Category weights are still unchanged.

  - Crawl: canonicals that mix www, scheme, or trailing slash; sitemap
    `lastmod` versus schema `dateModified`.
  - Links: a non-entry page with one dofollow inbound link, and pages whose
    inbound links are all in the nav, header, or footer.
  - Schema: the same absolute `@id` with two logos or phone numbers, a
    referenced `@id` that no page declares, and one `@id` with two `@type`s.
    The crawler keeps a short JSON-LD summary on each crawled page for these.
  - Performance: the same library loaded twice, and a published source map.
  - Technical: a Google tag with no consent update.
  - Accessibility: unnamed buttons, email and telephone autocomplete,
    `lang` versus `xml:lang`, and `aria-hidden` on the document.
  - E-E-A-T: geo meta tags when the page already publishes local-business schema.
  - Security: a long obfuscated inline script, and a brand sign-in link that
    points at neither the brand nor this host.
  - GEO, probed once per origin: `AGENTS.md`, a `.well-known` agent manifest,
    a robots.txt `License:` target, and a Markdown representation of `/`.

  On the pinned fixture the overall score moves from 90 to 91. Perf and
  security rise because the new checks pass there. GEO gains warnings for
  the origin probes that 404.

## [5.0.0] - 2026-09-05

The score means more than it did. Two contract changes, both about a tool being
readable — by a person looking at a number, and by an agent reading an exit code.

### Breaking

- **The core presence checks are weighted like fundamentals.**
  `core-title-present`, `core-viewport-present`, `core-description-present`,
  `core-h1-present` and `core-canonical-present` were all weight **1**, the
  bottom of a scale running to 25, while ten canonical edge-case rules sat at
  6-8 and passed vacuously on a page with no canonical to examine. A page
  missing its title lost a single weight-point, and
  `<html><body><p>x</p></body></html>` scored **84/100**.

  They are now 25, 20, 15, 15 and 10, against the product's own precedent for
  presence checks (`schema-present` 25, `images-alt-present` 20).

  **Scores move.** A well-built site is unaffected or improves, because it has
  the fundamentals and they now count — measured: growthmarketing.ai 94 → 94,
  livechatai.com 87 → 92, and the `core` category on a properly marked-up page
  99. A page missing them falls: that blank document goes from `core` 85 to 47.

  Audits carry `run.scoringVersion`, and `compare` treats a change in it as a
  material run difference. `compare --fail-on-regression` therefore reports a
  model change rather than failing a build over a site that did not change.

- **Errors exit 2 everywhere.** `analyze` and `compare` returned `1` for both a
  failure and a low score, so an agent could not tell "the analysis failed"
  from "the site scored 65". They follow `audit` now: `0` success, `1` the run
  worked but the result is below a threshold, `2` the command failed, `130`
  cancelled. `compare` keeps `1` for `--fail-on-regression`. The exit codes are
  documented in `SKILL.md`.

## [4.1.0] - 2026-09-05

### Added

- **`[rules] enable` / `disable` now filter the audit.** They were documented
  with worked examples and nothing applied them. A category left with no rules
  is dropped from the result rather than scored zero, so a narrower audit does
  not read as a catastrophic one, and the patterns are recorded on the run so
  `compare` reports a filter change as a run difference instead of a
  regression. `analyze` honours the same config.

  One sharp edge, now documented: the five Core Web Vitals rules in `perf` are
  named `cwv-*`, so `disable = ["perf-*"]` leaves them running. Use
  `["perf-*", "cwv-*"]` for the whole category.
- **The `[crawler]` URL filter now applies.** `include`, `exclude`,
  `allow_query_params` and `drop_query_prefixes` never reached the crawler,
  which accepted them all along. `--preset ecommerce` excludes `/cart/**`,
  `/checkout/**` and `/account/**`, and a crawl walked into all three. Default
  behaviour is unchanged.

- **`--config <path>` works.** It was declared on the command and on
  `AuditOptions`, and nothing read it: pointing the CLI at a config file audited
  with defaults and reported nothing unusual. A path that does not exist now
  fails with a `config` error rather than silently falling back to the search.
- **`db migrate --archive`** moves the original JSON files aside. It used to be
  the default; see Changed.

### Changed

- **`[output]` in `seomator.toml` is honoured.** `format` and `path` were
  parsed, validated, printed by `seomator config`, and never consulted, because
  the output format was resolved before the config was read. `init --preset ci`
  writes both, so a CI setup produced a coloured console banner on stdout and no
  file. Precedence is flag > config > default, and the config-only `text`
  format maps onto `console`.

  `format` and `path` resolve together: passing `--format` drops a configured
  path, because inheriting it wrote a markdown report into a file named
  `audit.json` and left stdout empty. Pass `-o` to name a file explicitly.
- **`crawler.delay_ms` and `crawler.per_host_delay_ms` are applied.** Both were
  defaulted, range-validated and written by `--preset ci`, and no crawler code
  read either, so a config asking for a gap between requests crawled at full
  speed. **A crawl is slower now:** the 200ms per-host default applies, taking a
  12-page crawl from 0.8s to 2.8s in local measurement. Set both to `0` to opt
  out. Single-page audits are unaffected, and a `Crawler` or `Auditor`
  constructed directly still defaults both to 0.
- **`db migrate` no longer moves the JSON files aside by default.** `analyze`
  reads `.seomator/crawls/*.json` and `report` reads `.seomator/reports/*.json`;
  nothing reads a crawl back out of `project.db`. So the migration `db stats`
  recommends made every stored crawl unreachable — `analyze <id>` answered
  "Crawl not found" — with nothing pointing at `db restore`. Use `--archive` for
  the old behaviour. `--no-backup` still parses and is now the default.
- **Re-running `db migrate` is a skip, not an error.** An already-migrated crawl
  was reported as `UNIQUE constraint failed: crawls.crawl_id` beneath a green
  "Migration complete!". The `crawls skipped` and `reports skipped` counters
  were printed on every run and never incremented; they work now.

### Fixed

- **`analyze --json` emitted status lines before the payload.** Four
  human-readable lines went to stdout in front of the JSON, so `JSON.parse`
  failed on the first character and every agent calling it got nothing usable.
  Status now goes to stderr, as it already did in `audit`.
- **Machine-mode errors are parseable everywhere.** `analyze --json`,
  `compare --json` and `report --format json` used to leave stdout completely
  empty on a failure, so an agent could not tell a missing crawl from a crash.
  All three now emit the `{"error": true, "code": …}` object `audit` already
  did. `report --format json` with no matches emits `[]` instead of a sentence
  on stdout under a success exit code, and distinguishes "nothing stored" from
  "nothing matched that filter".
- **`compare` closes its database on every path.** Three error paths called
  `process.exit(1)`, which skips the `finally` that calls
  `closeAuditsDatabase()`, so the SQLite handle stayed open and the WAL was
  never checkpointed.
- **An analysed audit records its rule filter**, so `compare` no longer reads a
  filtered analysis as like-for-like against a full audit.
- **The skill no longer tells agents to use `--refresh` and `--resume`.**
  `skill/SKILL.md` documented both with a section, a table row and a worked
  example, and neither does anything. An agent told to resume an interrupted
  crawl restarted it from nothing and reported that it resumed. A test now
  fails if any live doc mentions a flag on the unimplemented list.
- **Lone surrogates are stripped from the LLM report.** One is not a legal XML
  character and does not encode to valid UTF-8, so it would have cost an agent
  the whole audit rather than one field. Hardening: no end-to-end repro found.

- **`--refresh` and `--resume` no longer advertise features that do not exist.**
  There is no cache to refresh — `LinkCache` is never instantiated and no rule
  fetches an external link — and no crawl state to resume, since the `frontier`
  table is created and never written. Both are out of `--help` and warn when
  passed. They still parse, so existing scripts keep working and get exactly
  what they got before: a full fresh crawl.
- **Nine config keys that do nothing now say so.** `crawler.per_host_concurrency`,
  `breadth_first`, `follow_redirects`, `max_prefix_budget`, the four
  `external_links` keys, and `rule_options` are parsed and validated with
  nothing behind them. Their defaults match real behaviour, so a default config
  is unaffected; changing one warns. `crawler.per_host_concurrency = 8` used to
  produce a precise range error for a setting with no implementation.
- **`getRuleCategory()` described a taxonomy this project does not have** —
  `meta-tags`, `core-web-vitals`, `structured-data`, `headings` — and its own
  test asserted that taxonomy, so it passed while being wrong about every rule
  the product ships. It now derives from the real category list, and maps
  `cwv-*` onto `perf`.
- **Config docs corrected:** `max_pages` was documented as 10 (it is 100),
  `drop_query_prefixes` listed three of its five entries, and four `[crawler]`
  keys were missing.

- **A report path may name a directory that does not exist.** `audit <url> -o
  reports/out.json` failed with a bare `ENOENT` — with no config involved, and
  `--preset ci` ships exactly that path. Parent directories are created.
- **A bad `--config` path no longer prints a Node stack trace.** Config loading
  happens before the run starts, outside the command's error handling, so it
  exited 1 with a stack trace where every other error gives a message, a hint
  and exit 2. Machine formats emit `"code": "config"`.
- **`analyze` explains an empty crawl store.** When crawls are sitting in a
  `.bak` directory left by an older `db migrate`, it now reports how many and
  names `seomator db restore`, instead of only "Crawl not found".
- **`[rules] enable` / `disable` say they do nothing.** They are documented with
  worked examples and no code applies them — every rule runs whatever the file
  says. `seomator config validate` and any audit run that loads such a config
  now warn. `--preset ci` no longer writes the block, whose patterns
  (`meta-tags/*`) used the wrong separator against a category that does not
  exist, so they matched zero rules even in principle. Applying the filter is
  tracked in `TODOS.md`: it changes the score, so it has to reach the run
  profile before `compare` can be trusted across it.

## [4.0.0] - 2026-09-04

**npm went from 3.3.0 straight to this.** 3.4.0 and 3.5.0 were tagged in the
repository and never published, so upgrading from the last release on npm brings
all three at once — their sections below are part of this release in practice.

The major is for the three breaking changes here, chiefly `RuleStatus` gaining a
fourth value: a consumer filtering `results.filter(r => r.status === 'warn')`
gets fewer rows than before, and the rows did not disappear, they are
`'not-measured'`. A predicate keyed on `weight === 0` keeps working unchanged.

### Breaking

- **`RuleStatus` gains a fourth value, `not-measured`.** A check that could not
  take a reading used to be encoded as `status: 'warn'` with `weight: 0`, and
  recovered by testing the weight. Consumers that branched on status alone —
  the markdown and LLM reporters among them — reported checks that never ran as
  genuine warnings, and the LLM report filed them under `<passed>`, so a model
  could propose fixes for measurements the audit never took.

  **If you script against the output:** a predicate like
  `results.filter(r => r.status === 'warn')` now returns fewer rows. The rows
  did not disappear; they are `'not-measured'`. `weight === 0` is still set on
  every one of them, so a predicate keyed on weight keeps working unchanged —
  that is deliberate, and it is also what lets an older build read a database
  written by a newer one.

  `AuditResult` now carries `schemaVersion: 2`, and `<seo-audit>` a `schema="2"`
  attribute. A payload with no version is version 1.

- **The score-to-grade scale is one scale.** It was three. A score of 55 printed
  **D** in the terminal and **F** in the report handed to an LLM. The boundary
  settles at **D ≥ 50**, matching the terminal, which is the default output. If
  you gate a deploy on `grade != "F"` from `--format llm`, scores of 50–59 now
  read D where they used to read F — re-run your baseline.

- **70–79 now reads "Fair" where it read "Good".** Letter grades had five
  buckets and word labels had four; unifying them needs a fifth word. This
  changes the label on every dashboard card, HTML report and markdown summary in
  that band.

### Added

- `scoreToVerdict()` in `src/verdict.ts`, exported from the package entry: one
  bucket set returning `{ grade, label, colorToken }`. Colour is part of the
  verdict, so a score cannot be green on one surface and amber on another.
- The LLM report emits `<not-measured>` alongside `<passed>`, so an agent can
  tell "we checked and it is fine" from "we could not check".
- **`rulePriority()` — what to fix first.** An audit produces 332 findings and
  no surface could say which mattered; the HTML report ordered by severity and
  then by registry order, so a weight-1 warning sat above a weight-25 one. No
  new data was needed: the registry already carries a rule weight (13 distinct
  values) and every category a weight, and `rule x category x severity x share
  of pages affected` ranks the lot. On a real 8-page audit that turns 332 rules
  into 46 actionable ones led by render-blocking resources and lazy-loading
  above the fold. Unmeasured and passing rules rank 0, so the top of a report
  is never "we did not check this". The number travels on `RuleSummary`;
  surfaces never compute it, because the weights behind it exist only once the
  whole rule registry has loaded.
- `getResultCounts()` returns a fourth bucket, and the four now sum to the
  total. Bucketing by status alone left `pass + warn + fail` quietly short.
- **Two named count ledgers.** The HTML report said an audit had 332 findings
  and the dashboard said 2,656, for the same audit. Both were right — one
  counted rules, the other counted rule-per-page evaluations of them — and
  neither said which. `countLiveResult()` and `countFromSummaries()` return
  both, named, each with four buckets that sum. `affectedPages` is a distinct
  page count rather than a sum of per-rule counts, which double-counted a page
  that two rules both flagged.

### Fixed

- **`compare` no longer blames the site for a measurement-mode change.** The
  CLI measures Core Web Vitals by default and the desktop app does not, and both
  write to the same history — so comparing a desktop baseline against a CLI run
  showed a score drop, a category down 12 points and 23 "new" rules, none of
  which had anything to do with the site. `--fail-on-regression` failed CI on
  it. The run options were already stored from 3.4.0; nothing read them. Now
  `AuditResult` carries them, `compare` reports any difference, and a difference
  that can move the score on its own suppresses the regression exit code with an
  explanation. A genuine regression on a like-for-like pair still exits 1.

- **An unmeasured check is no longer promoted into the issues table.**
  `generateIssuesFromResults` filed every weight-0 row as a warning-severity
  issue with a priority score.
- **The terminal's issue grouping is no longer quadratic.** It re-normalised
  every candidate message on every comparison — eight regex replaces per step,
  invisible on an 8-page audit and roughly 10⁸ applications on a 1,000-page
  crawl. Keyed through a Map now.
- **"Nothing could be measured" stops grading F.** An audit whose total weight
  is zero scores 0; that now reads "Not scored" rather than reporting the site
  as catastrophic.

- **Score badges render their background again.** `getScoreColor()` returns a
  CSS custom property, so the three call sites that built a tint by appending a
  hex alpha suffix produced `var(--color-pass)15` — not a colour, silently
  dropped. The audit list, the score circle, the category headers and the HTML
  report all drew their badge with no background. `verdictStyle()` now returns
  the foreground and its paired background together.

- **Six surfaces share one palette and one grade scale.** Colours are defined
  once in `src/design/tokens.ts`; the HTML reporter inlines them and the
  dashboard and Electron read a generated stylesheet. The report kept a private
  90/70/50 scale, so a score of 85 drew green everywhere else and amber there.
  Along the way 8 of 13 text/background pairs failed WCAG AA; all 18 pairs now
  clear 4.5:1 in both themes, and a test computes the ratios.

- **The terminal ranks issues too.** It groups by category, which is right for a
  terminal, but inside a category issues were left in the order their rules
  happened to register, so a weight-1 warning could print above a weight-25 one
  — on the surface most people actually read. All four surfaces now answer
  "what first?" the same way. Unmeasured checks sink below real findings and no
  longer draw the yellow warning triangle one line under the label
  "(not measured)".

- **Clicking an issue opens the rule it names.** `CategorySection` initialised
  its expansion with `useState(defaultExpanded)`, and `useState` reads its
  argument on the first render only — so a section already on screen ignored
  every later change to that prop, which is exactly how the issues table asks
  for the category it is jumping to. The category never expanded, the scroll
  found no element, and the drill-down did nothing at all. Expansion is derived
  during render now, so the section is open in the same commit; the reader's own
  collapse still wins until the table asks for that category again. The jump
  also moves keyboard focus to the rule, so Tab continues from there and a
  screen reader announces it, and it honours `prefers-reduced-motion` — an
  explicit `behavior` overrides the CSS that would otherwise handle it.

- **A running audit says how long it has taken and how long is left.** An
  eight-page audit takes about four and a half minutes and the UI said nothing
  about time, so a slow run was indistinguishable from a stuck one. Elapsed is
  always shown. The projection appears only when it is real: measured from the
  first completed page (not the run's start, which folds in the crawl and the
  browser launch), over at least two completions, never during the crawl, and
  computed between completions rather than against the clock — dividing by
  `now` makes the estimate climb while a page is in flight, which on a real
  four-page crawl read 76s, 86, 97, 107, 117, 127 while nothing was wrong. Past
  its own estimate it is withdrawn rather than floored at "0s left".

- **A trend needs three points.** Two audits drew a straight segment between
  them, which reads as a direction while being a single comparison. The chart
  now asks for three, and below that says how many more audits are needed —
  a message that could not previously appear, because the page repeated the
  threshold and hid the whole section.

- **A clean audit reads as a result.** Zero issues rendered as "No issues found"
  in muted grey, indistinguishable from a panel that had failed to load. It is
  now a success state that says every measurable check passed.

- **`--format llm` output is parseable.** The format exists so a program can
  read stdout, and two things prevented that. Progress display was suppressed
  for `--format json` but not for `--format llm`, so every run printed
  "✗ Core …" lines before `<seo-audit>` and the output was not XML at all.
  And a failed audit wrote only to stderr, leaving stdout empty — which a caller
  reads as an audit with nothing to report. Progress now treats both document
  formats alike (including under `--verbose`), and a failure emits a
  `<seo-audit ok="false">` envelope carrying the code, message and hint.

- **The markdown and LLM reports say a thing once.** A crawl produces one rule
  result per rule per page, and both reporters rendered them raw: a forty-page
  site with one render-blocking script got forty identical `### ` sections and
  forty `<issue>` elements. For the LLM report that is forty times the tokens
  for one problem, and a model reading it has every reason to conclude there are
  forty problems. Both now group by rule and message through a shared
  `collectFindings()`, carry page attribution ("affects 3 of 8 pages" and the
  URLs), and order by the same ranking the HTML report uses.

- **The LLM report admits when it is truncated.** It emitted every finding, so a
  large crawl overran the context of the model meant to read it. It now carries
  the fifty highest-impact findings and states `total` and `omitted` on the
  `<issues>` element, because a truncated list with no marker reads as a
  complete one.

- **Solid buttons are readable in dark mode.** The run, cancel, delete and
  filter buttons set a themed background and a hardcoded white foreground. In
  the light theme those backgrounds are a dark blue, amber and red, so white
  read at 7.00:1, 7.09:1 and 6.47:1. In the dark theme they are a bright blue,
  amber and red, and the same white read at 2.50:1, **1.67:1** and 2.77:1 — the
  Cancel button was very nearly invisible. They use `--color-on-accent`, which
  flips with the theme: 7.49:1, 11.22:1 and 6.77:1 in dark, unchanged in light.
  A test now rejects hex literals and fixed white/black utilities anywhere in
  `ui/` outside the token definitions and the brand mark.

- **Deleting an audit asks first, and says so when it fails.** Delete removed a
  stored audit permanently on a single click with no confirmation, and its
  handler had no failure path — a refused delete reset the button and said
  nothing, leaving the audit in place and the user unsure whether it had gone.
  It now confirms inline (not `confirm()`, which blocks the renderer under
  Electron), and a failure names the reason and keeps you on the page. Export
  under Electron gained the same treatment: a save that fails no longer leaves
  the user believing they have a file they do not have.

- **A history row is clickable across its whole width.** Only the date text was
  a link. The URL, the score, the page count, all three result columns and the
  chevron pointing right were dead — eleven-twelfths of a row that looks
  clickable, with an arrow at the end promising navigation it was not wired to.
  The row now navigates anywhere, through a single stretched link, so keyboard
  focus stays one tab stop and cmd-click still opens a new tab.

- **A restarted server no longer strands an open tab on a Retry that cannot
  work.** `seomator serve` mints a per-launch token, so restarting it leaves any
  open tab holding the previous cookie: every API call 401s while the document
  request would set the new one. The dashboard showed "Could not load your
  audits — The server returned 401" with a Retry button that re-ran the same
  fetch with the same stale cookie, failing identically every time. A 401 is now
  its own state — "The dashboard was restarted" — offering the one action that
  resolves it.

- **A failed read no longer looks like an empty database.** `HttpApiError` was
  built with `super(failure.message)` from whatever the response body carried.
  Any body that was not the exact error envelope — a bare string, a proxy's HTML
  502, an empty body — left that undefined, so the error carried the message
  `''`. Every caller tests `if (error)`, an empty string is falsy, and the
  failure walked through every error branch untouched: the dashboard reported
  "No audits yet" and invited the user to run their first audit while the ones
  they had sat unread. An error now always describes itself, `useAsync` never
  stores a falsy one, and a non-JSON body no longer throws a `SyntaxError` past
  the status check. Home shows a read-error state with the reason and a retry.

- **Filtering to a site with no audits says so.** It previously rendered the
  first-run empty state, telling someone with twelve audits of another site to
  run their first one. It now names the site and offers a way back to all of
  them.

- **Reduced motion is honoured.** A `prefers-reduced-motion` block existed in
  the dashboard under a comment claiming "anything that animates does so only
  for people who want it to", and disabled exactly one transition — the skip
  link. Everything else kept moving, and the HTML report had no such rule at
  all. Both surfaces now stop animation and transition globally.

- **The issues table is reachable by keyboard.** Rows carried a click handler
  and nothing else, so the drill-down into a rule existed only for a mouse.
  Each row now leads with a focusable button — one tab stop per row, matching
  the audit list — and the run options show a focus ring, which their
  screen-reader-only checkboxes previously swallowed.

- **A running audit no longer floods a screen reader.** `aria-live` wrapped the
  whole progress panel, so every change to the bar, the current URL or any of
  the twenty category rows re-announced the entire section. It is now a single
  status line that changes only when the phase or the count does.

- **A filter that matches nothing says so.** Each `CategorySection` returns null
  when nothing in it matches — right per category, and with all twenty doing it
  the page was a heading and a row of filter tabs over empty space. It now names
  what matched nothing, and "no failures" reads as the good news it is rather
  than getting the same treatment as "no passing checks".

- **Revealing a finding is one complete action.** Clicking an issue expanded its
  category, scrolled and moved focus — but the summary table lists the top
  findings regardless of the active filter, so clicking a warning while filtered
  to Failures asked the page to reveal a rule the filter had just removed from
  the DOM. The jump found nothing and did nothing, for exactly the reason the
  collapsed category used to. The filter clears as part of the same action, and
  the URL now names the revealed finding, so the view can be shared or reloaded
  straight back to it.

- **Export says it is working.** Clicking Markdown looked like nothing happened,
  because on a fast download nothing visible does. The button reports
  "Preparing…" and its siblings disable while it runs. A browser download gives
  no completion event, so nothing claims success that cannot be known — under
  Electron, where the save is awaited, a real failure is still reported.

- **One finding is listed once, however its message is worded.** Message
  grouping normalised a hand-maintained list of units — `X chars`, `X words`,
  `X images`, `X links`, `Xpx`, `Xms`, `XKB` — which only covers what someone
  thought of. On a real crawl `technical-trailing-slash` printed **five times**,
  because its message counts URLs and a percentage: "16 URLs with slash, 2
  without (11% inconsistency)", then 14, 6, 21 and 8. One finding took five
  entries and five of the agent report's slots. Any number that is not part of a
  word is now treated as a quantity, so `H1` and `H2` stay the distinct findings
  they are while those five collapse to one. The terminal and the shared grouper
  had separate copies of this; there is one now.

- **The agent report stops truncating real audits.** The 50-finding cap was
  chosen when a 1,000-page crawl produced 1.4 MB — but that size came from
  listing each finding once per page, not from the number of findings. With the
  duplication fixed, 50 was simply too low: an eight-page personal blog produced
  77 findings and 27 were dropped. The cap is 150, which is a bound on the
  pathological case rather than a curation — curation is what the ordering is
  for, since an agent can stop reading a ranked list but cannot recover what was
  truncated. That blog's 77 findings now arrive complete, in 60 KB.

- **A 1,000-page crawl is a budget now, not a hope.** Nothing asserted what the
  reporters do at scale, and the 8-page fixture hides all of it, because every
  cost is per-rule-per-page on a live crawl. Measured for the first time, a
  1,000-page HTML report was **69.28 MB**: 48.11 MB of it 340,004 page anchors
  (every affected page linked inside every rule card, all of them inside a
  closed `<details>` nobody opens), and 20.59 MB of it full URL lists repeated
  in `data-urls` on both the table row and the card. The agent report was
  1.44 MB because `<passed>` listed each rule once per page it passed on —
  113,000 entries, the same duplication that was fixed for `<issue>` and left
  here.

  Page lists cap at ten with a count for the rest; the affected-page attribute
  carries indices into a page list emitted once, or `*` when a finding covers
  every page; `<passed>` is a set. **HTML 69.28 MB → 1.11 MB, agent report
  1.44 MB → 0.04 MB.** In a browser that report loads in 113ms with 10,655 DOM
  nodes and a 9.5 MB heap, and the page filter still resolves correctly — eight
  budget assertions cover it, including that ten times the pages must not mean
  ten times the report.

  **If you script against the report's HTML:** `data-urls` is gone, replaced by
  `data-pages` carrying indices rather than URLs.

- **The report stops printing every finding twice.** The summary table and the
  category sections below it rendered the same 46 findings — 3,191px of rows and
  12,217px of cards, 90% of a 17,199px page. The table is a ranked index now
  (top 10 of 46) and the sections hold the detail. Fix advice folds, the rule's
  generic description moves inside it rather than sitting under every finding's
  own message, and the category-score grid moved below the findings: it was
  442px of orientation pushing the first thing to fix to y=976 on a 900px
  screen. **17,199px → 10,046px**, with nine of the top ten findings on the
  first screen where none were before.

- **The HTML report leads with what to fix, and folds away what needs nothing.**
  It rendered all 332 checks expanded, ordered by severity and then by
  registration order, so a weight-1 warning could sit above a weight-25 one and
  the 278 checks that passed took up most of a 54,675-pixel page. Findings are
  now ranked by `rulePriority()` within each severity, and the passed and
  unmeasured checks fold into a per-category disclosure. The page is 17,147
  pixels; nothing was removed, and filtering to Passed opens the fold.

- **The HTML report has category navigation on a phone again.** The sidebar was
  `display: none` below 1024px, which left a report that can run to 17,000
  pixels with no way to reach a category except scrolling. It becomes a
  scrollable strip of category links above the content.

- **The HTML report no longer offers a page filter it cannot honour.** It built
  its page list by scraping `pageUrl` out of rule details. That is exact for a
  live crawl, where every result carries its own page, and wrong for a stored
  audit, which keeps one row per rule with a capped sample of pages. An
  eight-page crawl exported from the dashboard showed "8 pages" in its header,
  offered seven in "Filter by Page", and returned one or two rules for whichever
  page you picked; the page missing from every sample was unreachable.
  `AuditResult` now carries `coverage` — the pages covered and whether the
  results are per-page or aggregated — so the report renders a real filter when
  it has per-page results and lists the audited pages when it does not.

## [3.5.0] - 2026-09-03

### Added

- **Audits run from the browser.** The dashboard starts them, streams progress
  as it happens (a crawl's discovery and the per-page scoring are separate
  phases, because one bar for both sat at 0% and then jumped to done), and
  cancels for real. A tab that opens or reloads mid-run is caught up by the
  snapshot every connection receives, so there is no replay buffer to keep and
  nothing to lose on a reconnect. One audit at a time: a second start is a
  `409` naming the run in progress, not a silent queue.

- **A run that cannot be saved is not lost.** Its result stays available for
  fifteen minutes — the same window for saved and unsaved runs — so it can be
  exported or the save retried. The in-memory result is aggregated by the same
  rules the database read uses, so it renders identically either way.

- **`seomator serve --audit <url>`** starts a run as the server comes up, with
  the audit flags, so a script can hand someone a link to a running audit.

- **`seomator serve` — a local dashboard for the audits you have already run.**
  Until now a finished audit produced a one-shot HTML report and nothing that
  accumulated. The dashboard opens on your history: which sites you audit, how
  each score moved, what changed between two runs, and the full detail of any
  single audit with its per-rule drill-down. It reads the same
  `~/.seomator/audits.db` the CLI writes, binds to `127.0.0.1`, and makes no
  outbound requests.

- **A documented HTTP API** under `/api`, usable from curl or an agent:
  audits with paging, one audit aggregated to a row per rule, per-rule pages,
  compare, export (html/markdown/json/llm), delete, domains and trends.
  `GET /api` returns the route index, derived from the router table so it
  cannot drift. One error shape everywhere, with a code, a hint and structured
  details; out-of-range options are rejected rather than clamped.

- **A per-launch token** guards every `/api` request — sent as the
  `X-SEOmator-Token` header or the `HttpOnly; SameSite=Strict` cookie the page
  response sets — on top of `Host`, `Origin` and `Sec-Fetch-Site` checks, a
  framing refusal and a CSP. Loopback is reachable from sandboxes, forwarded
  ports and host-network containers, so reaching the dashboard is not the same
  as being allowed to use it. The token is written to
  `$SEOMATOR_HOME/serve.json` (0600) for agents and removed on shutdown.

- **`docs/WEB-DASHBOARD.md`**: the API and error reference, the token workflow
  for agents, the security model, and what to do about a port in use or a
  missing build.

### Changed

- **The desktop app and the dashboard are the same React app.** Both are served
  from `ui/`, pick their transport at runtime, and show a stored audit
  identically. The app moved from two tabs to real routes (`/`, `/audits/:id`,
  `/compare/:id`), so a URL in the browser is bookmarkable and the back button
  works.

- **Recharts is gone**, replaced by a hand-drawn SVG trend chart: 350 kB of
  dependency for one chart of at most twenty points. The desktop bundle went
  from 1,369 kB to 712 kB.

- **The UI no longer fetches a webfont from Google.** A dashboard that runs on
  localhost should not need the internet to render text, or ping a third party
  on every open. IBM Plex is still used when it is installed locally; otherwise
  the platform's own UI font.

- **`seomator self doctor`** reports whether the dashboard's assets are present.

- **The dashboard works on a phone.** The category rail becomes a scrolling
  row below 1024px, tables scroll inside their own box rather than widening the
  page, and the score counters and filter pills wrap — four counters do not fit
  across a phone, and "Not measured" was painting outside the viewport.

- **Audited URLs go through a scheme check before reaching an `href`.** Page
  URLs come from the sites being audited; the crawler only queues http(s), but
  that guarantee spanned the crawler, the database and the API rather than the
  component rendering the link. A test fails the build if a raw one is ever
  used, and another asserts the renderer never uses `dangerouslySetInnerHTML`.

## [3.4.0] - 2026-09-03

### Changed

- **Every audit is stored by default.** `--save` defaulted to off, so for
  almost everyone the history database was empty and `seomator compare` had
  nothing to compare — the schema, the comparison engine and the trend queries
  all existed and were never fed. `audit` and `analyze` now write to
  `~/.seomator/audits.db` unless the run passes `--no-save` or the project sets
  `[output] save = false`. `--json-report` writes the old per-project JSON file;
  `--save` still does the same for one more minor and prints a deprecation
  notice (removed in 3.6.0). A storage failure is always reported, with the
  path and a pointer to `seomator self doctor`, and never costs you the report.
  `SEOMATOR_HOME` relocates the data directory.

- **`seomator compare` no longer writes to the database when you read it.**
  Comparing two audits inserted a comparison row every time it ran. The
  computation is now pure and the row is written once, by the save path. It
  also reports rules that appeared or disappeared between runs, and warns when
  the two audits came from different engine versions, so a score change is not
  mistaken for a site change.

- **"The previous audit" now means the audit before this one.** It meant "the
  newest audit that isn't this one", so comparing anything but the latest run
  compared it against a later one. Runs in the same second are ordered
  consistently.

- **A stored audit is now as complete as a live one.** Reading one back capped
  at 1,000 result rows, which silently truncated any crawl past three pages,
  and lost the marker that says a check could not take a reading, so every
  unmeasured check came back as a warning. Audits now record each rule's weight
  and are read back aggregated per rule in SQL: one row per rule with its worst
  page, its counts and sample pages, at the same cost for one page or a
  thousand.

- **Audits record where they came from.** Each stores its source (cli,
  dashboard, desktop, api), the engine version that produced it, and the
  options it ran with. Credentials in an audited URL are stripped before
  storage.

- **The desktop app runs audits through the same code the CLI does.** It never
  stored a result, its cancel button only stopped the UI listening while the
  audit carried on in the background, and its progress list grew by one row per
  category per page. It now uses the shared run controller: results are stored,
  cancel actually cancels, and progress stays bounded. The React renderer moved
  from `electron/renderer/` to `ui/`, since the web dashboard will serve the
  same app.

- **Node.js 20.3 is now the minimum**, up from 20.0, for `AbortSignal.any()`.
  `seomator self doctor` checks for it and also checks that the data directory
  is writable.

- **The finding leads each rule card in the HTML report.** The measured result
  ("LCP is 0.44s") was 13px muted grey below the rule's generic definition, so
  the two loudest lines on every card were text identical on every audit of
  every site. The result now renders first at full contrast; the definition
  drops below it as reference.

### Added

- **Cancelling an audit actually stops it.** Ctrl-C, or Cancel in the desktop
  app, now aborts the page fetches, link and redirect checks, robots.txt and
  sitemap requests, and the browser render, rather than leaving them running to
  completion in the background. The CLI exits 130 and stores nothing partial.

- **A crawl now shows its progress while it crawls.** The bar sat at 0 of N for
  the entire crawl and then filled in a second, because nothing was reported
  until scoring began. Discovery and scoring are now separate, monotonic
  phases.

- **Audit failures say what went wrong and what to do.** Errors carry a code
  (`dns`, `timeout`, `non-html`, `http-error`, `playwright-missing`,
  `no-pages`, `aborted`) and a hint. `--format json` includes both.

- **`seomator report` reads your audit history** rather than only the legacy
  JSON files, and shows a single stored audit with `seomator report <id>`.

- **The programmatic API exposes the new surface**: the typed errors
  (`AuditError`, `AuditAbortedError`, `classifyError`), the watchable
  `AuditSession`, the audits database, and the shared read queries
  (`listAudits`, `getAuditDetail`, `listDomains`, `getTrend`, `compareStored`,
  `diffRules`) with their result types.

- **PRD for the local web dashboard (`seomator serve`).** `docs/PRD-local-web-dashboard.md`
  specifies a loopback HTTP server that lists stored audits, compares them, and
  runs new ones from the browser, reusing the Electron renderer through a typed
  `DashboardAPI` with an HTTP adapter. It was taken through a four-phase
  `/autoplan` review (CEO, design, developer experience, engineering) with two
  outside models; the review found ten defects in the existing storage and
  cancel paths (opt-in persistence, a 1,000-row cap on stored detail, a
  comparison that writes on read, a cosmetic cancel) and sequences their fixes
  as a 3.4.0 foundations release before the dashboard ships in 3.5.0.
  `TODOS.md` was created with the deferred items.

- **The real SEOmator mark ships through the desktop app.** The app icon was a
  generic dark "S" and the in-app header drew a gradient square with the letter
  S beside the product name — placeholders for artwork the project already
  owned. The lockup, its white variant, and the square mark now live in
  `electron/resources/brand/`; `npm run gen:icons` renders the 1024px app icon
  from the mark so the SVG stays the source of truth, and `--check` fails when
  the icon falls behind it. A `Logo` component paints the wordmark in
  `currentColor`, so one component serves both themes. The renderer gained a
  favicon and development runs a Dock icon. A blanket `*.png` in `.gitignore`
  had been excluding `electron/resources/icon.png` since it was created, so the
  icon had never been committed and a clone would package without one.

- **The window toolbar reads as native chrome rather than a web navbar.**
  Frosted material over the scrolling content with a hairline separator and no
  drop shadow; 52px tall, the height of a macOS unified toolbar, with traffic
  lights re-centred and clearance raised from 78px to 92px so the brand mark
  stops crowding them; a segmented control in place of the accent-filled pill
  for Audit/History; and stroked sun/moon glyphs instead of the ☀/☾ text
  characters, which picked up the emoji font and sat on the text baseline.

- **Fix-suggestion coverage is held by a test.** `FIX_SUGGESTIONS` covered all
  332 rules, but nothing enforced it and `getFixSuggestion()` answers an
  unknown id with a generic sentence rather than failing — so a new rule would
  have shipped "Review and fix this issue based on SEO best practices" into the
  HTML and LLM reports silently. The suite now checks both directions: no rule
  without a suggestion, no suggestion for a deleted rule.

- **`npm run sync:docs` derives the counts the docs advertise.** The rule count,
  category count, per-category counts, and the skill manifest's version are now
  rewritten from the live registry and `package.json` rather than typed by hand.
  `npm run check:docs` reports drift without writing and exits non-zero;
  `prepublishOnly` runs it, so a release cannot ship prose that disagrees with
  the code. The registry and category table are exported from the package entry
  so consumers can read the same numbers.

- **SEOmator branding in the HTML report.** The header carries the SEOmator
  wordmark, inlined so the report stays one self-contained file, in a lockup
  with the product name and an "Open Source" tag. The footer credits
  "SEO Audit Open Source" and links to
  [seomator.com/free-seo-audit-tool](https://seomator.com/free-seo-audit-tool).
  The wordmark lettering renders in `currentColor`, so it flips with the theme
  rather than staying black against the dark background.

- **"Not measured" is a real state in the HTML report.** Checks that took no
  reading get their own neutral status, filter tab, and summary counter instead
  of being painted amber next to real findings. They are excluded from the
  issues-to-fix table and no longer carry fix advice.

- **robots.txt compliance.** The crawler now parses and obeys robots.txt per
  RFC 9309: user-agent group selection (most specific group wins), Allow and
  Disallow with longest-match precedence and Allow breaking ties, `*` and `$`
  wildcards, comments, and multi-agent groups. No new dependency. `respect_robots`
  finally does what it has always claimed; set it to `false` to opt out.

### Fixed

- **Four performance rules passed on assets they never sized.** Asset bodies
  are never captured, so `perf-asset-compression`, `perf-minify-css`,
  `perf-minify-js` and `perf-image-encoding` judge size from the
  `content-length` header. Each folded the size test into one `filter()`, so an
  asset without the header dropped out of the offender list exactly like an
  asset under the threshold, and the rule returned `pass()` — a positive claim
  ("All sizable text assets are served with compression") about files it never
  read. Chunked transfer-encoding and HTTP/2 framing omit the header on most
  real sites: 29 of 30 stylesheets and scripts on seomator.com and 89 of 92 on
  vercel.com arrive without one. A shared `asset-size.ts` now distinguishes
  "small" from "unknown", and the rules report `notMeasured()` when an
  unreadable size is all that stands between them and an offender. Partial
  readings survive: sized offenders are still flagged, with the unsized
  remainder disclosed alongside them.

- **`redirect-loop` and `redirect-broken` could never fire.**
  `context.redirectChain` was declared in `types.ts` and read by both rules,
  but written by no code path — `fetchUrlWithRedirects()` is implemented,
  exported and called from nowhere, while `fetchPage()` used
  `redirect: 'follow'`, which discards the hops. Both rules returned
  "redirect chain was not recorded" on every page in every mode: two of the 332
  rules could not report a finding. `fetchPage` now takes an opt-in
  `trackRedirects` that follows the chain by hand and records each hop, off by
  default so the fifteen robots.txt and sitemap call sites keep the existing
  path. A looping URL names its own cycle instead of failing as "empty response
  body". This also activates the crawler's redirect discovery-source tracking,
  written against the same never-populated field.

- **`compare` printed UTC timestamps as though they were local.** `formatDate`
  rendered with `toISOString()` and sliced off the `Z`, so an audit run at
  18:04 on a UTC+3 machine displayed as `15:04` in both the two-run diff and
  `--trend` — three hours before the command that produced it. Every other
  surface (`report --list`, the HTML and Markdown reports) renders local time.
  The storage layer parses these columns correctly; the offset was
  reintroduced at the display boundary.

- **The terminal footer and LLM `<summary>` dropped the not-measured count.**
  The closing line of a 332-rule audit read "217 passed • 34 warnings • 24
  failed", accounting for 275 rules with no hint the other 57 existed — the
  total was already computed a few lines above and simply unused. Both
  summaries now carry all four counts, which add up to the rule total, as the
  HTML report always has.

- **The desktop app advertised 251 rules while the engine had 332.** The
  empty state hardcoded the v3.0.0 count, so the first thing a user saw
  understated the engine by 81 rules; `check:docs` never caught it because
  `sync-docs.mjs` only scans `SKILL.md` and `README.md`. The app now counts
  the registry over a new `app:get-info` IPC channel, the way the CLI banner
  does, so there is no literal left to drift. Its overall-score card also
  gained the not-measured counter, which had the same gap as the terminal
  footer.

- **The HTML report's stat row broke out of its card at 375px.**
  `.score-stats` is a nowrap flex row of five stats measuring 329px inside a
  card whose content box ends at 359, so "332 Total" crossed the right border.
  The mobile query set `justify-content: center`, which does nothing for a row
  that overflows; it now wraps, as `.category-header` already did.

- **Every JavaScript-rendering rule was unmeasured in crawl mode.** All eleven
  rendered-DOM rules (`js-rendered-title`, `-description`, `-h1`, `-canonical`,
  `-content`, `-links`, `js-canonical-mismatch`, `js-noindex-mismatch`,
  `js-title-modified`, `-description-modified`, `-h1-modified`) reported
  "rendered DOM not available — run without `--no-cwv`" on every page of every
  crawl, on runs that had rendered the page: a 30-page crawl measured Core Web
  Vitals and caught failed requests from the same render while discarding the
  DOM those rules read. The renderer always returned the HTML — `auditWithCrawl`
  rebuilt the result as `{ cwv, diagnostics, assets }` and dropped it, and
  `PageRenderResult` never modelled an `html` field, so the crawler could not
  have consumed it either. Single-page audits were unaffected, having wired it
  up separately. Found because unmeasured checks are now labelled as such;
  previously these eleven reported as ordinary warnings and the gap was
  invisible.
- **The HTML report over-counted warnings.** It re-derived its own counts from
  raw rule results instead of reading `CategoryResult`, so the weight-0 results
  produced by `notMeasured()` were counted as warnings: a report advertising 52
  warnings where 28 were real, and a "How to Fix: reduce INP, optimize
  JavaScript" box on a metric no one had measured. `scoring.ts` and the terminal
  reporter had always read this correctly through `isNotMeasured()`; the HTML
  reporter is now the third caller rather than a second implementation.
- **Single-page reports rendered a page link on every rule.** A 316-rule audit
  of one URL emitted 316 identical `/` chips, the only coloured element on each
  card and the one carrying no information. Per-rule page links now appear only
  when the report actually covers more than one URL, and the site root displays
  as "Homepage" rather than `/`.
- **The docs advertised four different rule counts.** The same repository
  claimed 251 rules (the published 3.2.0 `dist`), 261 (a README heading), and
  316 (every other doc) while the registry held 320, and `SKILL.md` still
  declared `version: "3.1"`. Every per-category count was stale too
  (Accessibility said 12 against 31, Crawlability 19 against 33). The code was
  never wrong — `getRuleCount()` and `getVersion()` have been derived since
  3.1.1 — only the prose was, so the prose is now generated.
- **The HTML report scrolled sideways on a phone.** A category header put its
  title and four counters on one row, overflowing the viewport at 390px. Both
  rows now wrap. The `pages` icon in the header meta had also never rendered:
  it was a flex item with no intrinsic size, measuring 0×0.
- **Piped JSON output was truncated at 64KB.** `seomator audit --format json | jq`
  silently lost everything past the pipe buffer (119,040 bytes to a file,
  65,536 through a pipe, `jq: parse error: Unfinished string at EOF`).
  `process.exit()` discards whatever is still buffered on stdout, and writes to
  a pipe are asynchronous where writes to a file are not. Same fix applied to
  `analyze --json` and `compare --json/--trend`. In `compare` those exits sat
  inside a `try/finally`, and `process.exit()` skips `finally`, so the database
  close had never run on the success path.
- **The crawler ignored robots.txt entirely.** `respect_robots` was declared,
  defaulted to true, validated, and read by no code — there was no robots
  parsing in the crawler at all. Crawls fetched disallowed paths while
  reporting they were being polite.
- **Empty and non-HTML responses were scored as pages.** Nothing checked what
  came back before parsing it as HTML, so a zero-byte body scored **84/100**, a
  `text/plain` response 83, and JSON 83. An empty page scored 84 because 195 of
  287 rules pass when the thing they check is absent. The auditor now refuses to
  score a response that is empty, carries a non-HTML content type, or contains
  no markup. Error pages that return real HTML still audit.
- **`redirect-loop` and `redirect-broken` always passed.** Both gate on
  `context.redirectChain`, which no code path has ever populated, so both
  returned "No redirect chain to check" on every page. At weight 15 each they
  are the heaviest rules in the category. They now report as unmeasured, since
  redirects are followed silently and an absent chain means it was never
  recorded, not that none happened.

- **Checks that took no reading were counted as warnings.** `notMeasured()`
  results carry weight 0 so they are excluded from the score, but every
  reporter still counted them as warnings — producing rows like
  `JavaScript Rendering 100 — 13 warnings` and `Mobile 100 — 5 warnings`, a
  score that deliberately excluded the very rules the count advertised. A
  `--no-cwv` run reported 61 warnings, 27 of which were checks that never ran.
  `CategoryResult` gains `notMeasuredCount`, and console, HTML, markdown and
  LLM output now label them distinctly.
- **Stored timestamps came back shifted by the machine's UTC offset.** Every
  `_at` column defaults to SQLite's `datetime('now')`, which writes UTC with no
  timezone designator; `new Date()` parsed that as local time. An audit written
  at 12:43 UTC was reported as 09:43 UTC on a UTC+3 machine. Affected `compare`,
  `compare --json` and the desktop app's audit history. The same mismatch broke
  `since`/`until` range filters, where an ISO bound compared lexically against
  the stored format excluded same-day rows. Storage was always correct, so
  existing databases need no migration.
- **Crawl mode printed a full category breakdown per page.** An 8-page crawl
  emitted 160 unlabelled category rows; 100 pages would emit 2000.
  `ProgressReporter` already carried an `isCrawlMode` flag and a page progress
  bar for this, but the flag was never read. `analyze` now starts that bar too.
- **URL validation was written but never wired up.** `seomator audit
  example.com` printed the whole banner before failing with a parser error, and
  `ftp://` URLs reached the fetch. Now rejected at parse time, with a suggested
  `https://` form when the scheme is simply missing.
- **`--format` and `--preset` accepted any value.** A typo'd `--format josn`
  silently produced console output and exit 0 — indistinguishable from success
  in CI. `--preset bogus` silently wrote a default config. Both now validate
  against the same arrays their types derive from, as does `report --format`.
- **The banner reported `v2.1.0`** on every audit, four minor versions behind
  the published package, and the crawl header advertised `251 SEO checks`
  rather than the current 287. Both now read from the live source.
- **The issue list titleized rule ids** instead of using registered rule names,
  showing `Links Depth` for a rule named "Page Depth" and `Eeat About Page`
  for "About Page".

## [3.3.0] - 2026-09-01

> ### ⚠️ Scores move again in this release — re-baseline before comparing
>
> Forty-five new rules joined the scored set. Each one dilutes its category
> average, so an existing site's category and overall scores may shift
> slightly in either direction with no change on its side. Re-run your
> baseline before treating a movement as a regression.

### Added

- **16 rules closing static audit-coverage gaps (287 → 303).**
  - Canonical checks (`core`): `core-canonical-outside-head` fails on a
    `<link rel="canonical">` placed outside the `<head>` (search engines
    ignore it); `core-canonical-attributes` flags canonical elements carrying
    invalid (`hreflang`, `lang`, `media`, `type`) or superfluous attributes;
    `core-canonical-multiple` detects multiple canonical elements in one
    document, failing when the URLs disagree.
  - `core-robots-directive-mismatch` (`core`) compares robots directives
    between meta tags and the X-Robots-Tag header, failing on index/noindex
    or follow/nofollow conflicts and warning on duplicated declarations.
  - `technical-empty-html` fails on 200 responses with an empty body or no
    meaningful `<head>`/`<body>` content; `technical-form-get-method` warns
    on forms submitted with GET, whose inputs become crawlable, indexable
    query-string URLs; `technical-duplicate-gtm` and `technical-duplicate-ga`
    warn on multiple distinct Google Tag Manager containers or Google
    Analytics properties embedded in one page.
  - `htmlval-title-outside-head` fails on `<title>` elements outside
    `<head>`; `htmlval-base-url` validates the `<base>` element (empty or
    malformed href, more than one per document, conflicting hrefs).
  - `links-non-http-protocol` warns on anchor links using protocols other
    than HTTP(S), tel: or mailto: (ftp:, file:, intent:, …).
  - `content-title-same-as-description` warns when the title tag and meta
    description contain identical text.
  - `i18n-hreflang-relative-url` fails on hreflang annotations using
    relative URLs; `i18n-hreflang-x-default` is an insight-level rule
    reporting when a language annotation targets the same URL as x-default.
  - `mobile-image-maps` warns on `<map>`/`<area>` image maps, whose
    fixed-coordinate tap targets do not adapt to mobile screens;
    `mobile-viewport-content` validates the viewport meta tag's directives
    (width present, initial-scale=1, no minimum-scale).
  - Category totals: core 19 → 23, technical 13 → 17, htmlval 9 → 11,
    links 19 → 20, content 17 → 18, i18n 10 → 12, mobile 10 → 12.

### Added (phase 2 — crawl-mode cross-page checks, 303 → 316)

- **`SiteContext.pages`: per-URL crawl state.** The crawler now records, for
  every URL it fetches, the HTTP status code (`0` on timeout), the resolved
  canonical (`undefined` when undeclared, `null` when unresolvable), the
  noindex/nofollow robots directives, a best-effort robots.txt `disallowed`
  flag, the outgoing hreflang targets, and the page's H1 text — everything a
  cross-page rule needs to cross-reference one page's signals against
  another's state. Sitemap parsing also records per-source membership, so a
  URL's declaring sitemap documents are known (`sitemapUrlSources`).
- **13 new rules, all crawl-mode cross-page checks.** Each needs
  `SiteContext.pages`, so it only measures in a multi-page crawl; in a
  single-page audit it reports as not measured (weight 0) and does not affect
  the score.
  - Sitemap cross-referencing: `crawl-sitemap-non-200` fails on sitemap URLs
    that returned 4xx/5xx during the crawl and warns on 3xx and timed-out
    URLs; `crawl-sitemap-non-canonical` fails on sitemap URLs whose canonical
    resolves elsewhere; `crawl-sitemap-disallowed` fails on sitemap URLs that
    robots.txt disallows; `crawl-sitemap-cross-duplicates` warns on URLs
    declared by more than one sitemap document.
  - Canonical target validation: `crawl-canonical-to-noindex` and
    `crawl-canonical-to-disallowed` fail when the canonical target is itself
    noindex or robots.txt-disallowed; `crawl-canonical-chain` warns when the
    target is itself canonicalized elsewhere; `crawl-canonical-loop` fails
    when following canonical targets loops with no final destination.
  - Hreflang target validation: `crawl-hreflang-to-noindex` and
    `crawl-hreflang-to-disallowed` fail on outgoing annotations whose crawled
    targets are noindex or disallowed; `crawl-hreflang-disallowed-target` is
    the mirror — this page is disallowed while other crawled pages point
    hreflang annotations at it.
  - Pagination isolation: `crawl-pagination-isolated` fails on paginated URLs
    with no incoming internal anchor links.
  - Duplicate H1 across pages: `content-duplicate-h1` warns when a page's H1
    text is identical to another crawled page's.
- **Two i18n rules extended with live crawl checks.** `i18n-hreflang-to-broken`
  now also fails on crawled hreflang targets that returned 4xx/5xx and warns
  on targets whose fetch timed out; `i18n-hreflang-to-redirect` now also warns
  on crawled targets that answered 3xx — both previously heuristic-only
  (malformed URLs, HTTP-on-HTTPS). Targets the crawl never visited are
  skipped.
- Category totals: crawl 19 → 31, content 18 → 19.

### Added (phase 3 — discovery tracking, inbound link quality, per-asset checks, 316 → 331)

- **Per-URL discovery tracking (`SiteContext.discoverySourceByUrl`).** The
  crawler now records how it first learned about every URL: an internal link,
  a canonical tag, a redirect hop, the XML sitemap, or the crawl entry point
  (a URL can carry several). To make `canonical` a real discovery source,
  internal canonical targets are now also queued for crawling — conservatively:
  same-host, filtered through the usual crawl rules, and capped by `maxPages`.
  Sitemap URLs are source-marked but deliberately NOT queued — declaring a URL
  in a sitemap does not make the crawler fetch it.
- **Per-edge inbound link metadata (`SiteContext.inboundEdgesByUrl`).** The
  inbound link graph previously said only WHO links to a URL; each edge now
  also carries its nofollow state and anchor text, so rules can judge link
  equity and anchor quality from the receiving side.
- **Per-subresource render data (`AuditContext.assets`).** The Playwright
  render now records every loaded subresource's final URL, resource type,
  status code, response headers (whitelisted to cache/encoding/length/type
  headers to bound memory), and redirect chain (including loop detection).
  The main document is excluded — it is not an asset. `transferBytes` exists
  in the type but is never populated: Playwright exposes no transfer size
  without re-fetching the body, so rules fall back to the `content-length`
  header.
- **15 new rules.** Six crawl-mode rules need the crawl state and report as
  not measured (weight 0) in a single-page audit; six per-asset rules need the
  rendered page's asset data and report as not measured under `--no-cwv`.
  - Discovery and isolation: `crawl-isolated-url` fails when no internal
    anchor link points to the URL — the crawl found it only via a canonical,
    a redirect or the sitemap — when every linking page is noindex,follow, or
    when every linker is itself isolated.
  - Incoming hreflang validation (crawl mode):
    `crawl-hreflang-incoming-conflict` fails when other crawled pages annotate
    this URL with different hreflang codes; `crawl-hreflang-reciprocity` warns
    when crawled hreflang targets do not annotate this page in return;
    `i18n-hreflang-incoming-invalid` fails when annotations from other pages
    targeting this URL use invalid language/region codes.
  - Canonical insight: `core-canonical-external` is an insight-level rule
    (always passes) reporting when the canonical points to a different host —
    legitimate for syndication, worth confirming.
  - Inbound link quality (crawl mode): `links-inbound-all-nofollow` and
    `links-inbound-mixed-follow` warn when every inbound internal link is
    nofollow, or when followed and nofollowed links are mixed;
    `links-inbound-low-quality` warns when no inbound link passes link equity
    (all nofollow or from canonicalized pages); `links-inbound-anchor-text`
    warns when every followed inbound link uses generic anchor text.
  - Resource redirects (render required): `redirect-resource-broken` fails
    when redirected page resources resolve to 4xx/5xx; `redirect-resource-loop`
    fails on resources caught in a redirect loop; `redirect-resource-chain`
    warns on resources resolving through multi-hop chains.
  - Per-asset performance (render required): `perf-asset-cache-policy` warns
    on static assets with a cache-control max-age under 1 hour;
    `perf-asset-compression` warns on text assets over 2KB served without
    gzip/Brotli; `perf-image-encoding` warns on images transferred over 100KB
    and fails on legacy BMP/TIFF formats.
- **Two minification rules extended.** `perf-minify-js` and `perf-minify-css`
  still check inline code directly, and now — when render asset data is
  available — also flag large external scripts/stylesheets (>2KB by
  content-length) whose URL lacks a `.min.` marker as heuristic suspects
  (warn only; asset bodies are not captured, so external minification cannot
  be verified directly).
- Category totals: crawl 31 → 35, links 20 → 24, redirect 8 → 11,
  perf 23 → 26, core 23 → 24, i18n 12 → 13.
- **Blocked images (`crawl-blocked-images`).** Added after phase 3 closed out:
  same-origin image URLs are matched against robots.txt with the RFC 9309
  matcher, and a disallowed image fails — it cannot be crawled, so it will
  not appear in image search. Not measured when robots.txt was not fetched.

### Changed

- **`htmlval-size-limit`** gains a fail branch above ~2 MB: Googlebot may
  only crawl and index the first part of the HTML, so content and links near
  the end of the document can be missed entirely. The 250 KB warn / 500 KB
  fail thresholds are unchanged.
- **`url-parameters`** now also warns on malformed query strings: the same
  parameter name repeated, or more than one literal `?` in the URL.
- **`i18n-hreflang-conflicting`** now also flags the same URL targeted by
  multiple different hreflang codes, and the current page self-referenced by
  multiple conflicting codes (previously only same-code → multiple-URLs was
  flagged).
- **`js-noindex-mismatch`** is renamed "Noindex/Nofollow Mismatch" and now
  also detects the nofollow directive being added or removed by JavaScript
  rendering, not just noindex.

## [3.2.0] - 2026-09-01

> ### ⚠️ Scores move again in this release — re-baseline before comparing
>
> Four independent changes shift scores, all of them corrections rather than
> regressions: category weights were rebalanced (a11y 4 → 7), 26 new rules
> joined the scored set, Core Web Vitals are now measured with `web-vitals`
> instead of hand-rolled observers, and TTFB was understated by up to 4×.
> A site will score differently on 3.2.0 than on 3.1.1 with no change on its
> side. Re-run your baseline before treating a movement as a regression.

### Added

- **26 Lighthouse-parity rules (261 → 287).** Accessibility gains 19
  (`a11y-aria-valid`, `a11y-duplicate-id`, `a11y-iframe-title`,
  `a11y-main-landmark`, `a11y-table-caption`, `a11y-svg-img-alt`,
  `a11y-tabindex-positive`, `a11y-empty-heading` and others), security 5
  (`security-csp-xss`, `security-coop`, `security-trusted-types`,
  `security-info-disclosure`, `security-paste-blocking`), plus
  `perf-legacy-javascript` and `js-document-write`. Category totals: a11y
  12 → 31, security 18 → 23, perf 22 → 23, js 15 → 16.
- **Page snapshot in the HTML report** — the audited page's title,
  description, canonical, headings and social preview rendered alongside the
  findings, so a reviewer can see what was audited without opening the site.
- **Mobile-first parity (`--mobile`).** An opt-in second render at a mobile
  viewport (393×852, mobile UA), with five rules comparing the desktop-rendered
  DOM against the mobile one — the checks that catch a mobile-first indexing
  loss, which a desktop-only audit cannot see :
  - `mobile-parity-content` — mobile body word count vs desktop. Google indexes
    the mobile version, so content hidden from mobile is effectively unindexed.
  - `mobile-parity-title` — title (fail) and meta description (warn) match.
  - `mobile-parity-canonical` — canonical matches; Google uses the mobile one.
  - `mobile-parity-structured-data` — JSON-LD present on mobile as on desktop,
    since rich results are built from the mobile page.
  - `mobile-parity-links` — comparable internal link count.

  Parity runs on the single-page `audit` path (where the rendered DOM is
  available) and roughly doubles render time, so it is off by default. Without
  `--mobile` the rules report as unmeasured (weight 0) and do not affect the
  score. The mobile render uses a real Android Chrome UA so dynamic-serving
  sites return their mobile markup.
- **Synthetic INP (`--simulate-interaction`).** INP cannot be measured without a real
  interaction, so an untouched crawl never reports one. This flag makes the crawler scroll,
  click and keypress the page so INP has something to measure. Navigation and form
  submission are suppressed with capture-phase `preventDefault`, so the click measures the
  site's own handlers without tearing down the document. The value reflects one arbitrary
  element rather than real usage, so it is labelled synthetic and carries **weight 0** — it
  is reported, never scored.
- **LCP element and largest layout-shift target** are now captured via `web-vitals`
  attribution (`cwv.lcpElement`, `cwv.clsLargestShiftTarget`).
- **Total Blocking Time** (`cwv.tbt`), collected from a `longtask` observer.
- **Complete public type exports.** `AuditContext` and `AuditResult` referenced
  types consumers could not name, so a custom rule could read `context.site` or
  `result.page` with no way to type the variable. `FigureInfo`, `InlineSvgInfo`,
  `PictureElementInfo`, `CookieInfo`, `SitemapEntry`, `SitemapFetchResult`,
  `RenderDiagnostics`, `ConsoleMessageInfo`, `FailedRequestInfo`, `SiteContext`
  and `PageSnapshot` are now exported.

### Changed

- **Category weights rebalanced** so the new accessibility rules carry real weight:
  a11y 4 → 7, funded by perf 12 → 10 (Phase 1b will add a Lighthouse performance score
  alongside it) and core 12 → 11 (18 rules, largely title/description/canonical variants).
  Weights still sum to exactly 100, as `validateCategoryWeights()` requires.
- **Site-wide link graph.** The crawler now records click depth as it discovers
  URLs and builds an inbound/outbound internal link graph, shared with every
  page as `AuditContext.site`. This is the first cross-page data available to
  rules, which previously received one page at a time and had to fake it.
  - `links-depth` measured URL path segments, which is nesting rather than
    reach — a page at `/a/b/c/d` linked from the homepage is one click away,
    not four. It now measures true click distance from the crawl entry point.
    Verified on a 6-page chain where every URL is a single segment: the old
    heuristic reported depth 1 for all of them, the graph reports 0 through 5.
  - `links-orphan-pages` always returned `pass` and advised running `--crawl`
    for detection that was never implemented. It now measures inbound internal
    link count, and is renamed in reporting to "Inbound Internal Links" to
    match what it can actually determine: a crawl reaches a page only by
    following a link to it, so every page it finds has at least one inbound
    link by construction, and true zero-inbound orphans require a URL
    inventory from outside the graph — which `crawl-sitemap-orphan-urls`
    provides by diffing the sitemap against what the crawl reached.
  - Both report as unmeasured (weight 0) outside crawl mode rather than
    guessing, so a single-page audit is not penalised.
- **Core Web Vitals are now collected with the `web-vitals` library** injected into the page
  before navigation, replacing hand-rolled `PerformanceObserver` code. Metrics are now
  spec-compliant — the same values Lighthouse, PSI and CrUX report.
- **Rendered audits are substantially faster.** Two waits were removed from the render path:
  the previous CWV collector blocked a second inside `page.evaluate` waiting for metrics the
  injected collectors already hold (−973ms/page), and the flat 1s post-load settle is now a
  race between network quiet and that same 1s ceiling (−313 to −439ms/page). Combined, real
  sites came in ~1.2–1.5s faster per page: example.com 3469→1984ms, en.wikipedia.org
  3938→2701ms, react.dev 3953→2600ms. A page that never goes network-quiet costs exactly
  what it did before. Rendered-DOM capture was byte-identical across all three sites, and
  LCP showed no systematic shift.

### Fixed

- **TTFB was substantially understated.** It was computed as
  `responseStart - requestStart`, which excludes redirect, DNS, TCP and TLS time.
  `web-vitals` measures from navigation start. On `example.com` the old formula reported
  61ms against an actual 265ms — a 4.3× understatement, and worse on hosts with slow DNS or
  TLS. `cwv-ttfb` was effectively grading a narrower metric than the one it names.
- **LCP and CLS were truncated, not finalized.** Collection resolved on a fixed 1s timer, so
  an LCP landing later than that was missed and any layout shift after it was dropped.
  `reportAllChanges` now keeps the latest value available without waiting for page-hide.

## [3.1.1] - 2026-08-31

### Fixed

- `seomator --version` reported a hardcoded `3.0.0`, and `--help` a hardcoded
  `251 rules` — neither was updated with the version bumps, so the published
  3.1.0 package identified itself as 3.0.0 with 251 rules despite shipping the
  new command surface and rules. The version now reads from `package.json` and
  the rule count from `getRuleCount()`, so both are derived and cannot drift
  again. (Functionality was unaffected; only the self-reported version was wrong.)
- `package.json` declared `engines: node >=18.0.0`, but `better-sqlite3` has
  required Node 20+ for several releases, so npm would not warn a Node 18 user
  whose native build is guaranteed to fail. Corrected to `>=20.0.0`.

### Changed

- Bumped `better-sqlite3` to `^12.11.1`, which publishes prebuilt binaries for
  Node 26 and adds `26.x` to its engines range. Cloning the repo and running
  `npm install` now works on Node 26; npm consumers were already unaffected
  because the `^12.6.2` range already resolved a working build. (Thanks to
  @slima4 — #4.)

## [3.1.0] - 2026-08-31

> ### ⚠️ Scores change in this release — re-baseline before upgrading
>
> A scoring bug meant failing rules were weighted 100× less than passing ones,
> so previous scores were inflated. Fixing it moves real numbers: a sample audit
> of example.com went **93 → 85**, with `geo` 89 → 43, `social` 48 → 17 and
> `htmlval` 100 → 83 (a category that contained a failing rule yet scored a
> perfect 100). Two further corrections move scores in *both* directions: the
> `js` category no longer awards a free 100 under `--no-cwv`, and `perf` no
> longer penalises Core Web Vitals it never measured.
>
> Nothing in the public API breaks and no code needs changing. But if you gate
> CI on a score threshold, or hold a client-facing baseline, **the same site will
> score differently on 3.1.0 than on 3.0.1**. Re-run your baseline before
> treating a drop as a regression.

### Added

- **`seomator compare <domain>`** — diffs the latest audit of a site against the
  previous one, with `--trend` for score history, `--against` to pin a specific
  audit, `--json`, and `--fail-on-regression` for CI. Rules are diffed by ID, so
  one rule breaking and another being fixed are reported separately rather than
  cancelling out; in crawl mode each rule is reduced to its worst status so the
  diff reports the rule, not every page it touched.
  The comparison engine (`compareAudits`, `getScoreTrend`, category deltas, the
  `audit_comparisons` table) already existed with no caller, and the tables it
  reads were always empty because commands persisted only to the JSON report
  store. `audit --save` now also writes to the audits database.
- **Render diagnostics.** The Playwright renderer now captures uncaught page
  errors, console output and failed subresource requests, exposed to rules as
  `AuditContext.renderDiagnostics`. Previously it kept only html, statusCode,
  responseTime and cwv and discarded everything else the browser observed.
- **5 new rules (251 → 256).**
  - `js-console-errors` — distinguishes uncaught exceptions (fail; the script
    that threw stops, so anything it would have rendered never appears) from
    console errors (warn), filtering extension and browser-intervention noise.
  - `js-failed-requests` — separates failures that can change what gets indexed
    (script, stylesheet, xhr) from ones that cannot (a tracking pixel). A 404
    on a script is invisible to a static parse: the tag is well-formed and only
    a real fetch reveals nothing came back.
  - `security-cookie-flags` — fails a session cookie missing `HttpOnly` and
    `SameSite=None` without `Secure`; warns on missing `Secure` over HTTPS or an
    absent `SameSite`.
  - `security-cookie-lifetime` — warns past the 400-day cap Chrome enforces.
  - `crawl-sitemap-lastmod` — invalid dates, future dates, and a single date
    shared by effectively every URL. Google discounts `lastmod` on sites where
    it does not track real changes, so a build-time timestamp forfeits the
    signal rather than merely wasting it.
- `src/crawler/sitemap.ts` — sitemap discovery that follows index nesting,
  gunzips by magic bytes, and reads every `Sitemap:` line in robots.txt.
- `src/crawler/cookies.ts` — `Set-Cookie` parsing that never retains cookie
  values, only their length, since audit output is shareable and reaches LLMs.

### Fixed

- Sitemap indexes were parsed as if they were page lists. `fetchSitemap`
  regex-scraped every `<loc>`, so a `<sitemapindex>` yielded child *sitemap*
  URLs posing as page URLs and every sitemap rule judged the wrong list. Gzipped
  sitemaps arrived as binary (`fetch` decompresses `Content-Encoding`, not a
  gzip payload served as `application/gzip`), and only the first `Sitemap:`
  line in robots.txt was read, truncating sites that split sitemaps by section.
- Multiple `Set-Cookie` headers were unrecoverable. `fetcher.ts` flattened
  headers into `Record<string,string>`, comma-joining them into something that
  cannot be split again because `Expires` dates contain a comma of their own.
  Now read via `getSetCookie()`.
- The mirror image of the Core Web Vitals scoring bug: 11 of 13 `js` rules
  returned `pass` when the rendered DOM was absent, so `--no-cwv` awarded the
  `js` category a perfect 100 having measured nothing. Where the CWV rules
  penalised an unmeasured metric, these rewarded one. Both now use
  `notMeasured()`. **Behaviour change:** `js` scores drop under `--no-cwv`.

### Changed

- **Scores will move, in some cases substantially.** Category scoring now
  weights each rule result by the rule's declared `weight`. Previously
  `calculateCategoryScore` used the *status score* as the weight, so a passing
  rule counted 100, a warning 50 and a failure 1 — failures were effectively
  weightless and `AuditRule.weight` never reached the calculation at all. A
  category with 1 pass and 9 failures scored 92 instead of 10, and a category
  containing a failing rule could still score a perfect 100. On a sample audit
  of example.com the overall score moved 93 → 85, with `geo` 89 → 43,
  `social` 48 → 17 and `htmlval` 100 → 83.
- `geo-ai-bot-access` now grades on answer-engine crawlers rather than counting
  all AI bots equally. Blocking training-only crawlers (`GPTBot`, `CCBot`,
  `Applebot-Extended`, …) is treated as a policy choice and no longer
  penalised; blocking crawlers that fetch pages to answer user questions
  (`OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `Google-Extended`, …) warns
  or fails. The bot list was refreshed for 2026: it previously knew only the
  retired `anthropic-ai` and `Claude-Web`, so a site blocking `ClaudeBot` and
  `OAI-SearchBot` while allowing `GPTBot` was reported as fully accessible.

### Fixed

- Cross-page rule state leaked between audits in any long-lived process,
  affecting the Electron desktop app and the programmatic API. Five rules
  (`core-title-unique`, `content-duplicate-exact`, `content-duplicate-near`,
  `content-duplicate-description`, `crawl-sitemap-orphan-urls`) accumulate a
  module-level registry as pages stream through, and each exported a
  `reset*Registry()` documented "call at start of audit" that nothing outside
  the test suite ever called. The second audit in a session compared its pages
  against the first one's, so every page reported phantom duplicate titles and
  descriptions against an unrelated domain's URLs. Resets now self-register via
  `registerResettable()` — mirroring how rules self-register — and run at the
  start of `audit()` and `auditWithCrawl()`.
- `seomator analyze` scored only the first page of a stored crawl while
  reporting the full page count, so a 200-page crawl produced a one-page score
  labelled "200 pages". It now audits every stored page through the same
  aggregation the live crawl path uses (`Auditor.aggregateCrawlResults` is now
  the public `Auditor.auditPages`).
- `seomator analyze` reported five phantom rule failures on every run. Its
  hand-rolled context builder omitted `invalidLinks`, `specialLinks`,
  `figures`, `inlineSvgs` and `pictureElements`, which rules dereference
  unguarded; the resulting `TypeError` was caught per-rule and recorded as a
  score-0 failure reading "Rule execution failed". It now delegates to the
  crawler's own `createAuditContext`, which also gains it invalid-link
  detection and `data-src` resolution that the copy had dropped.
- Unmeasured Core Web Vitals no longer reduce scores. All five CWV rules warned
  when a metric was absent, so `--no-cwv` silently cost a site five warnings in
  the 12%-weight `perf` category. `cwv-inp` was affected on *every* audit: INP
  requires real user interaction and is never populated by an automated crawl,
  so no site could score full marks on performance. A new `notMeasured()`
  result helper reports the gap with weight 0, excluding it from both sides of
  the category average — you cannot score what you did not measure. On the
  sample audit `perf` moved 80 → 98 under `--no-cwv`.
- `crawler.user_agent` from `seomator.toml` was validated but never reached any
  request. The User-Agent was hardcoded, and inconsistently: `SEOmatorBot/1.0`
  in the crawler, `SEOmatorBot/2.0` in the auditor, and the default headless
  Chrome string in the Playwright renderer, so one audit identified itself
  under three names. All requests now resolve their identity from a single
  source that the config populates.
- `links-orphan-pages` always returned `pass` and advised using `--crawl` for
  "full orphan detection" that was never implemented — a rule that could not
  fail, inflating the `links` category. Detecting orphans requires a site-wide
  inbound link graph, which does not exist yet, so it now reports as unmeasured
  and points at `crawl-sitemap-orphan-urls` for the case that is answerable.
- Playwright rendering leaked a browser context per page. Fetching now creates
  and closes a context explicitly so it can carry the configured User-Agent.

- `content-keyword-stuffing` produced false positives on a majority of real
  pages. Root cause was a denominator mismatch: the minimum-length guard tested
  the raw token count (`>= 100`) while density divided by the post-stopword
  content-word count. Since roughly half of English prose is stopwords, a page
  clearing the guard was scored against a sample of ~50 words, where a term used
  3 times is 5.6% by arithmetic alone. The guard now measures the same
  population as the metric and requires 200 content words. Specifically:
  - Added an absolute floor of 5 occurrences before density is considered, so
    incidental repetition on short pages can no longer trip the rule.
  - The page's most frequent content word is now treated as its topic and
    allowed 8% density before flagging, so a video platform is no longer
    flagged for the word "video".
  - URLs, bare domains and emails are stripped before tokenizing, so
    `example.com` no longer contributes "com" as a keyword.
  - Added a `WEB_BOILERPLATE` stopword set covering interface chrome, file
    extensions and icon-font ligatures (`icon`, `menu`, `svg`, …), which leak
    into body text as literal text nodes.
  - Raised warn density 2% → 4% and severe 5% → 10%, and removed the branch
    that warned when a single term crossed the threshold.
  - The rule no longer returns `fail`. Term density cannot distinguish
    manipulation from a page that is simply about its topic, so its strongest
    verdict is now `warn`.

### Security

- LLM reporter now wraps all site-derived content (rule messages and details)
  in nonce-stamped `<untrusted-{nonce}>...</untrusted-{nonce}>` delimiters and
  emits a `<security-notice>` instructing the consuming LLM to treat those
  blocks as data only. Defends against indirect prompt injection from audited
  pages whose content reaches the report (e.g., a hostile `<title>` or meta
  description). The 128-bit per-report nonce prevents an attacker from forging
  a closing tag because they cannot predict it at audit time.
- LLM reporter now strips zero-width characters (U+200B–U+200D, U+2060,
  U+FEFF) and Unicode tag block characters (U+E0000–U+E007F) from quoted site
  content before XML escaping. The Unicode tag block is the dominant
  invisible-prompt-injection vector — characters render as zero pixels but
  carry hidden ASCII instructions LLMs will read.
- Removed `context7.json` from the repository. The file contained only a
  Context7 documentation-service public identifier (analogous to a Stripe
  publishable key — designed to ship in source) but tripped a credential
  scanner via `pk_<base62>` regex matching.

### Added

- `npm run typecheck` (`tsc --noEmit`). The build runs through tsup/esbuild,
  which transpiles without typechecking, so type errors shipped silently — the
  `analyze` context bug above was reported by the compiler and released anyway.
  130 pre-existing errors remain and are tracked separately; most are latent
  (rules building `RuleResult` without `ruleId`, which the Auditor injects at
  runtime) rather than live defects.
- `notMeasured()` result helper in `src/rules/define-rule.ts` for checks whose
  input is unavailable. Reports the gap at weight 0 so it is visible without
  affecting the score.
- Regression tests: `src/rules/perf/perf.test.ts` (CWV weighting, `--no-cwv`
  parity), `src/rules/geo/geo.test.ts` (answer-engine vs training crawler
  grading), plus cross-audit state isolation in `src/auditor.test.ts` and
  rule-weight scoring in `src/scoring.test.ts`.

- `src/reporters/llm-reporter.test.ts` — covers the new security envelope:
  nonce uniqueness, security-notice presence, untrusted-block wrapping for
  messages and details, fix-suggestion exemption, zero-width and Unicode-tag
  character stripping, and closing-tag forgery defense via XML escaping.
- "Trust Model" section in `SKILL.md` documenting the layered defense applied
  to LLM-format output.

### Changed

- `references/rules.md` (and `skill/references/rules.md`) rewritten from the
  stale v1.2.2 rule set (55 rules / 9 categories, `meta-tags-*`/`headings-*`
  IDs) to the current v3.0.0 reference: all 20 categories with weights and
  rule counts, `<category>-<name>` ID convention, score grades, and CWV
  thresholds.

## [3.0.1] - 2026-05-06

### Fixed

- Republished `dist/index.js` so the programmatic entry point
  (`import { createAuditor } from '@seomator/seo-audit'`) works on npm. The
  source was correct, but the `3.0.0` tarball was missing the library build
  artifact, causing programmatic consumers to receive an undefined export.

### Added

- Integration test suite for the programmatic API (`src/auditor.test.ts`).
  Covers `createAuditor` / `Auditor` exports, default-vs-filtered category
  selection, the `AuditResult` shape returned by `audit()`, lifecycle callback
  ordering (`onCategoryStart` → `onRuleComplete*` → `onCategoryComplete`), and
  the single-fetch invariant. Imports through `./index.js` to mirror the npm
  consumer entry point and catch packaging regressions like the one reported
  against the published `3.0.0` artifact.
