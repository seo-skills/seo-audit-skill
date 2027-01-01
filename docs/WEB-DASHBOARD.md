# How to use the local dashboard

> **Type:** How-to

Run `seomator serve` to browse your stored audits in a browser, start new
audits, compare two runs of a site, and do the same from a script over a local
HTTP API.

This page has two parts: tasks, then the [Reference](#reference) for every
`serve` flag, the token, and each API route.

## Prerequisites

- SEOmator 9.1.0 on Node.js 20.18.1 or later: `npm install -g @seomator/seo-audit`.
  In a source checkout, run `node dist/cli.js serve` instead of `seomator serve`.
- Stored audits to look at. `seomator audit <url>` stores each audit by default
  (`--no-save` skips it), and the dashboard can run audits itself.
- `curl`, for the scripting task. The examples parse JSON with `node`, which
  SEOmator already needs.

## Start the dashboard

1. Start the server:

   ```bash
   seomator serve
   ```

   ```
     SEOmator dashboard → http://127.0.0.1:7360
     Token: <token>
     Agents: read it from ~/.seomator/serve.json, send it as X-SEOmator-Token.
     Press Ctrl-C to stop.
   ```

   Your default browser opens that URL. Add `--no-open` to skip the browser, or
   `--port 0` to take any free port; the first line prints the port you got.

2. Keep the terminal open while you use the dashboard. Press Ctrl-C to stop it.
   Stopping cancels any audit in progress and deletes `serve.json`.

**Verification.** The **History** view lists your stored audits, newest first. **Site** keeps the
audits of one site and draws its score over time. **Audits** and **Sites** beside the title
say how many there are of each: **Audits** has a row for each audit, and **Sites**
(`/?view=sites`) one for each site, with its last score and the line that led to it.
**Show 50 older** adds more audits. **Change** is from the audit **Compare** would take: a crawl
against a crawl, and an audit marked **One page** against another of one page. A crawl
that was cut short after its first page is still a crawl, and its report says what stopped it. A dash
means there is nothing to say, for example no earlier audit; a 0 was counted. A grey ▲ or ▼
is not the site's alone: the scoring model changed, or one of the two crawls read far
fewer pages than the other. A crawl that was stopped,
failed or killed is listed as "Interrupted", with the pages it had, and its report
says beside the score which checks did not run; one that is
going on is listed as "Running", with a page count that keeps up. With no audits it says "No audits yet",
with a button to run the first one and the command that does the same. A crawl
stopped before its first page has a dash for a score; its report says that no
pages were audited, and offers **Resume** and **Run again…**. From a shell, the page answers without a
token:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:7360/
# 200
```

## Run an audit from the dashboard

1. Click **New audit** in the toolbar, or open `http://127.0.0.1:7360/run`.
2. Type the URL. The form adds `https://` when you leave out the scheme, and `http://` for this
   machine and a private address (`localhost:3000`, `192.168.1.20`).
3. Choose what to audit. **Whole site** is the default: up to 10,000 pages of the
   site, from links and the sitemap, starting at the address you typed. The text
   beside it follows the settings. **This page only** audits that one URL. The
   10,000 is this form's own default; the HTTP API, the command line and MCP keep
   theirs.
4. Pick the options. The form remembers what you change for the next audit, but not
   what **Run again…** or another link filled in, and not the hosts, which are of one site.
   - They are all under **More settings**. It starts closed and names what you changed, but for the browser
     render and its tests, which are named at their own option. What would
     do nothing is not shown.
     - **Core Web Vitals and the rendered page** opens each page in a real
       browser for Core Web Vitals, accessibility (axe-core), unused code and
       image sizing. It is off by default in this form, as it is in `seomator
       audit`, and adds 5 to 15 seconds a page. Ticked, it says what that comes to for
       the pages of this crawl. Without it, the audit page says
       how many checks a render would add and links to a rerun with rendering on.
       With it on, **Mobile parity**, **Simulate interaction** and, for a crawl, the
       phone layout of each page are offered under it (all off).
     - **Crawl**, for the whole site: **Include subdomains** (off), which crawls every
       other host of the domain too, "Pages, at most" (1 to 10,000), "Pages at
       once" (1 to 20, at most 2 per host), a time limit for the pages (six hours
       when empty, a day at most), whether the URLs in the sitemap are checked (on), whether
       pages only the sitemap lists are audited (on; it needs the first, as in the
       CLI), ignoring the site's crawl-delay, other hosts to crawl, hosts to
       leave out and a page limit per host.
     - **Categories**.
     - **Other**: staging, checking external links again, saving to history, page
       timeout.

   **⋯**, at the right of the toolbar, shows the project settings the run reads and the same run as a `seomator audit` command.
5. Click **Run audit**. A crawl shows pages being discovered, then each page as
   it is scored. **Read so far** counts the pages by what they answered, **Found so
   far** has the last three problems, and **Full log** the last 50 checks, whatever they
   found. You can leave the screen: the bar at the top counts the run on
   every other one (**Running 23 of 60 found**, or **23 of 50 (limit)** once more pages are found than the
   page limit takes) and leads back to it. **Stop** ends the run. The pages scored until then are kept as an
   interrupted audit, and **Open what was audited** opens it. **Resume** there, or on
   the audit's page, goes on with the crawl without fetching its pages again.
6. When the run finishes, the dashboard opens the stored audit. **Run again…** on
   that page starts nothing yet: it opens the form with the options that audit was run with: a one-page
   audit stays one page. When the page limit stopped the crawl, the page says how many
   more were found, and **Crawl up to 10,000 pages** opens the form with that limit.

### Audit a site again

Under the form, **Run again now** lists the last five sites. A click starts the run at
once, with the settings of that site's last run. What the last run did not record starts at
the form's default, and its row says so: an older audit has no record of the
crawl-delay, the time limit and checking links again. When the last run ignored the site's
crawl-delay, or used project settings that this one would not apply, the click opens the form
instead, which shows them before anything starts.

### Use a project's settings

Runs started in the dashboard read the `seomator.toml` the CLI would read in the
same folder: rule filters, `[rules.override]`, `[rule_options]`,
`[external_links]`, `[[custom.*]]` and `[crawler]`. To name another file, start
with `seomator serve --config <file>`. The file is read at the start of every
run, so an edit needs no restart.

- **Project settings**, under **⋯** in the toolbar, names the file and what it
  sets. A file in use is named under the address too. What the form shows comes first: a page limit, a timeout or the hosts of
  a crawl in the file are for runs that do not say their own (`serve --audit`,
  `POST /api/runs`).
- A file that cannot be read or has a mistake in it refuses the run and says
  why there. With `--config`, `serve` does not start.
- The audit page names the file under the site's name, and what it set under
  **Where the numbers come from**. The audit keeps the names of the settings
  and a fingerprint of each value, not the values.
- **Run again…** says when the audit used a setting this run will not apply.
- A fix that `[rules.override]` moved says **Moved up by config** or **Moved
  down by config**. What it hides is listed under the queue, in **Ignored by
  config**, and still counts in the score.

A file cannot loosen what protects the server: no key sets the
[private-address policy](./configuration.md), and the limits of a run (10,000
pages, 20 at once, 120 seconds a page, one day) hold for what a file says too.

A run that fails says why above the form. A run with **Save to history** off, or
one that could not be stored, says so there too, with its score, **Export HTML**
and **Save to history** (**Retry save** after a failed save). Its result is held
for 15 minutes, or until the next run.

To start an audit as the server comes up, give `serve` the URL. The banner then
prints the address to follow the run at, `http://127.0.0.1:7360/run`:

```bash
seomator serve --audit https://example.com
```

**Verification.** The audit page's subtitle lists the date, the pages, the
engine version and the number of checks. The audit also shows
up in **History** and in `seomator compare <domain>`.

## Find a check in a report

- **Find a check**, over the fix queue and over **All checks**, looks through
  each check's name, id and message.
- The tabs over **All checks** count checks, not page results: **Fails**,
  **Warnings**, **Passes**, **Advisory** and **Not measured**. The numbers beside
  the score lead to them. In a crawl, one sentence under the tabs adds up the
  pages: "8 checks fail and 20 warn, 147 times in total across 6 pages." It counts
  the same checks as the tabs, so it follows a search too. Each category says its
  own **Page by page**.
- A fix whose message is about one page says **On one page:** in front of it.
  Open the fix for its first pages, each with what was seen there; **All N pages,
  with what we saw on each** opens the page list, and its CSV has the same column.
- What a report shows is in its address (`fixes`, `category`, `find`, `open`,
  `checks`, `reason`), so a link opens the same view and Back returns to the
  place you left.
- The rows at the end of a report are closed, each with its answer beside its name. A link
  to one of them opens it and moves the keyboard focus there, so **Tab** goes on from it.
- `/` opens the form of a new audit with the cursor in its address, from any
  screen. In a page's panel it opens the search of the source instead.
- The first report scored by a newer scoring model than the audit before it says
  so above the score. **Got it** puts the note away until the next model.

## See an audit in numbers

1. Click **Overview** in the menu of a crawl. **At a glance** has a row for each section:
   what it counted, one bar of its parts, the worst number in it and the change since the
   crawl before.
2. Click a section, there or in the menu: **Pages**, **Indexability**, **Links**,
   **Redirects**, **Content**, **Duplicates**, **Social tags**, **Languages**, **Speed and
   size**, **Images, scripts and styles** or **AI search**. It opens on what is wrong first.
   The rows under **More about** it are closed, each with its answer in a sentence and
   its chart inside.
3. Click a part of a chart or a number for the list it was counted from. The list has as
   many rows as the number says.

**Show as a table** gives the numbers of a chart with their shares and changes. The charts are
bars, columns and lines; none is a ring, a pie or a gauge. Grey only counts: red and amber are
what a check calls wrong. A change is green or red only where a check calls the number wrong,
and never when one of the two crawls read far fewer pages than the other. What the audit did
not measure is a dashed box, not 0.

Some of it is what the pages and their responses say, with no check behind it:

| Section | Chart | Counted from |
|---|---|---|
| **Indexability** | Robots directives | The robots meta tag and the `X-Robots-Tag` header together. A page without either is `index, follow`. |
| **Redirects** | Types of redirect by clicks from the start page | The status of the first redirect. |
| **Languages** | Pages with and without hreflang, and each code | The HTML and the HTTP header, not the sitemap. |
| **Speed and size** | Compression of the HTML | What the server answered this audit with. The audit asks for Brotli over https only, and never for Zstandard, so a browser may get another kind. |
| **AI search** | When pages were last changed | The date a page gives in its structured data (`dateModified`) or meta tags (`article:modified_time`, `og:updated_time`), on the day of the audit. The `Last-Modified` header is not read. For information: no check judges it. |

An audit from before these were stored says so and shows no number for them.

**Export CSV** saves the section, or every section from **At a glance**, closed rows
included. The section and the audit compared with are in the address (`section`, `against`).

## Browse the pages of an audit

1. Open an audit and click **All pages** in the menu at its left (on a narrow
   window, the row under the toolbar opens it). The menu has every screen of the
   audit, with the number of rows of its lists, and the site's name at its top opens
   the site's other audits. The list has every URL the crawl requested.
   The bar over it shows what those pages are made of, by status, by what search
   does with them or by depth. Click a part for its pages; Back undoes it.
2. Pick a ready-made view in the **View** menu, such as **Non-indexable**,
   **Redirects**, **Not in sitemap**, **Thin content** or **Duplicate titles**. Each
   has the number of its pages; a view with none is left out.
   An address is shown with its letters, `/çanta` for `/%C3%A7anta`, and a long one
   is cut where it is like the others. Point at it or move to it with the keyboard for the
   whole address; copying gives the address as it is, whole. A search finds it either way.
   Two rows never read the same: an address that no cut tells from another is written
   out over several lines. **Whole addresses** in the **Columns** menu writes them all out.
3. Narrow it with **Add filter**: any number or fact stored about a page, or the
   pages a check fails or warns on. Filters add up. In a crawl of several hosts, its
   **Host** keeps one host's pages. **Columns** picks what the
   table shows, and a click on a column's name sorts by it.
4. **Export** saves every page the filters keep, not only the ones on screen,
   with the columns chosen, as CSV or tab-separated text (a `.tsv` file). **CSV for Excel in
   Turkish** separates with semicolons and writes a decimal comma.

The arrows over and under a long list go through it, here and on every other screen; to
go further, type a page number between them and press Enter.

The view, filters, columns and order are in the address, so a link opens the
same list. In a crawl's report, **All N pages, with what we saw on each** under a fix and **Every
page with this issue** in the full report open the list filtered to that check.

**Read one page.** Click a row. The page opens in a panel from the right, and the
list stays as it was behind it. The sections, on the panel's left:

| Section | What it has |
|---|---|
| **Overview** | Fails, warnings, links to the page and when its main content appears (its response time when no browser measured that); what to fix first; its issues audit by audit; where the links to it stand; what changed since the audit before, in a sentence. **The page** opens to status, redirects, indexability and why, robots.txt, sitemap, title, description, H1 and canonical, **Duplicates of this page** to the groups it is in |
| **Issues** | Fails first, then warnings, the check that weighs most on top. Advisory results and checks that were not measured are listed apart |
| **Changes** | What is different from the audit before, or from any audit under **Compare with**. A page that audit does not have is **New in this audit**: nothing is counted as a change, and its issues are listed |
| **Links in**, **Links out** | Every link to the page and on it (the canonicals and redirects among them are counted in the list, and named in the sentence over it), with its anchor text, rel, kind and status; filters, a search and **Export CSV** |
| **Images** | What the stored HTML has. Without stored HTML the menu has a dashed square beside it, and the section says why and links to a new audit |
| **Structured data** | Every item of the page's JSON-LD, microdata and RDFa as a tree. An issue is on the row of its field, a missing field has a row of its own, and each says whether it is schema.org's or Google's, with a link to where that is written. Items with an issue come open. **With a problem** leaves out the rest, and the menu beside it has the issues of one of the two. **Copy as JSON** copies every item, whichever way the page wrote it. The square in the panel's menu is that of the worst issue. A circle is a note: no mistake, and in no count |
| **Measurements** | Every number measured, beside the limit the check uses |
| **Source** | The stored HTML or the text a visitor reads, as served or as rendered, alone or beside another audit's |
| **History** | The page in the site's last audits |

- Opened from an issue's own screen, the panel stays there: it goes through the pages
  with that issue and no others, opens at that check, and closing it is back at the issue.
- **Next page** and the arrow beside it go through the whole list, in its order
  and with its filters, past the end of what is on screen too.
- **The page** in **Overview** has its status, title, canonical and the rest. Open it
  once and it stays open on the next pages, until you close it.
- **Copy link** copies the address of the page, its section and the list.
- The button with two arrows gives the panel the whole window; press it again to
  put it back beside the list. The dashboard remembers which you chose.
- **Tab** goes through what is in view beside the panel, then the panel, and passes over
  what the panel covers.
- **Esc** closes the panel, and focus returns to the row. Back does too, or goes to
  the page you were on before.

Fails and warnings are the ones that count for the score, in the list and in the
panel. What advisory checks found stands beside them (`4 +3 advisory`). The
columns **Fails with advisory** and **Warnings with advisory** have both together.
In a CSV file, **Fails** and **Warnings** are still those sums, as in every version
before; the numbers on the screen are its columns **Scored fails** and **Scored warnings**.
Audits stored before 9.0.0 have no link
lists: the panel then gives only how many pages link to it.

**Read its HTML.** **Source** shows the page an audit kept, under three
tabs: **Page text** (what a visitor reads, with its headings, lists and links),
**HTML**, and **Rendered HTML**, the page after its scripts ran, which only
audits that open pages in a browser keep. A tab with nothing to show says so.

The version of the crawl before stands beside it, when there is one; **Compare
with** picks another. The older version is on the left in red (`−`), the newer on
the right in green (`+`), one under the other in a narrow window. The words that changed are marked, and a
row says when only a link's target or a heading's level changed. In **HTML**, a
minified page is a few very long lines: each is shown in parts, broken at its tags
and numbered `1`, `1.2`, `1.3`. Unchanged lines
are folded; click a fold to open it, or **Show the whole page**. A line says how
many differences in how many lines were left out as build noise, of which kinds, with **Show everything** to see
them. **✕** beside the date ends the comparison.

The strip on the right shows where on the page the changes and the search matches
are; click it to go there. The keys, while the viewer is in use:

| Key | Does |
|---|---|
| `n`, `p` | Next and previous change |
| `/` | Search, also in folded lines. `Ctrl+F` (`⌘F`) goes there too when the focus is in the viewer |
| `Enter`, `Shift+Enter` | Next and previous match |
| `Esc` | Clear the search; pressed again, close the panel |

The view, the comparison and the search are in the address, so a link opens the
same thing.

An audit stored by 8.1.0 or earlier has no list of pages. Its pages still open
from a link, with what the checks said and a note of what is missing.

## Look through the links of an audit

1. Click **All links** in the menu of an audit. The list has every link of every page:
   the page it is on, where it leads, its text, what the linked URL answered, whether
   it is in the content or the navigation, and its rel.
   The bar over it shows what came of the check; click a part for its links.
2. Pick what to list them as. **Linked URLs** has each URL once, **Anchor texts** each
   text once, both with how many links and pages. Click one of those numbers for the
   links it counts.
3. Narrow it with the search, the menu of what came of the check (**Broken**,
   **Redirects**, **Not verified**, ...) and **Filters**. Each filter in use is named over
   the list, with a button that takes it off. The filters stay when you list the links as something else.
4. Click a page for its panel. A linked URL opens there too when the audit has its page.
5. **Export CSV** saves every row the filters keep.

A page's links to itself, canonicals and redirects are not counted as links; the
sentence over the list says how many there are, and a checkbox or **Canonical** and
**Redirect** in the menu of kinds, both under **Filters**, list them.

## Find where an issue is

1. Open the fix in the report and click **Where is this?**, or click **By folder**
   over a crawl's report and choose a check. With every check counted nearly every
   page has an issue, so the screen offers checks that are on a part of the site.
2. The table has a row per host: its pages, the pages with an issue and their
   share of the pages checked, fails and warnings, and the fails for each page. Open a row with its arrow for
   the folders in it. **Directly here** counts the pages that are in no folder below.
3. Click a folder for its pages, filtered to the check.

Click a column's name to sort. **Only folders with an issue** leaves the clean
ones out and says how many there were. **Export CSV** saves every folder at
every level, not only the ones that are open.

Fails, warnings and fails a page are of the checks that count for the score.
What advisory checks found stands beside them: `12 +4 advisory`. In the CSV file
they are **Scored fails** and **Scored warnings**; **Fails** and **Warnings** there
include advisory results.

## Follow an issue over audits

A site with two or more audits has a small line beside each fix and check: the
pages with that issue in the last 10 audits. Click it, or **Its history** under
the fix, for the chart.

- A chart has a column for each audit: the pages that fail, and beside it the pages
  with a warning, or their share of the pages checked. Click a column to open its audit.
- An audit that did not run the check, or could measure no page, has a dashed box. It
  is not 0.
- An interrupted audit is marked **part** under its column. No later audit is held
  against it.
- The small line passes over a crawl that read less than half the pages of the next one.
- The small line breaks, and a sentence says from which audit on, where two audits
  ran with other settings or another scoring model.
- **Audit by audit** gives the numbers, and how many pages of the audit before
  were not checked this time. Fewer pages with an issue is not proof of a fix:
  **Compare** tells which pages were resolved and which were not crawled.

**Issue history** in the menu of an audit lists every check that had an issue, with this
audit beside the one before it. Crawls and single pages have separate histories.
**Export CSV** saves a row for each check and audit, of the checks the search and
the category keep, or of the one check that is open. A number an audit does not
have is empty, not 0. The chart of one check leaves out a crawl that read far less of
the site than the next, and names it; the table under the chart has it.

## Work through duplicate pages

1. Click **Duplicate groups** in the menu of a crawl. Groups that still need work come
   first.
   The bar over them shows how many are in each state; click a part for its groups.
2. Pick what is the same: content, similar content, title, meta description or
   H1. Then pick a state:
   - **Open**: two or more of the pages can be indexed.
   - **Settled by a canonical**: every page names the same canonical.
   - **Not competing**: at most one of them can be indexed.
   - **Not known**: the audit did not store enough to tell.
3. Open a group for its pages, with status, indexability, canonical, inlinks
   and, for similar content, how close the closest page is.

The search looks in URLs and in the text a group shares. **Export CSV** saves
every page of the groups the filters keep. A note under the list says when a
check counts more pages than its groups have: URLs that only redirect.

## Look through images, scripts and stylesheets

1. Click **All files** in the menu of an audit. The files on the most pages come first.
2. Pick a kind, what came of them, and whether they are on this site or another.
   Each choice has the number of files it lists, and the bar over them shows what
   came of them all.
   - **Works**, **Broken**: what the address answers, after redirects.
   - **Redirects**: the pages use an address that redirects to the file. It is
     also counted under what the end of it answers.
   - **Asked, no answer**: the audit asked, and the server refused it, told it to
     come back later, was silent, or did not finish the file.
   - **Not asked**: no request was made; the row says why, such as robots.txt or
     the limits of the checks, or a host that stopped answering or kept refusing. A note says how
     many files each of those left out.
3. Click a column to sort. **Size** is after decompression, with what the server
   sends under it when that is less. `at least 10 MB` is a file the audit stopped
   reading there, whose server states no size.
4. Open a file for the pages that use it.

**Export CSV** saves every file the filters keep. An audit that rendered no page
lists what its HTML names: besides image tags, every size in `srcset` and
`<picture>`, video posters, image buttons, images in an `<svg>`, and those in
`<noscript>`. The row says which. Sizes that common screens do not load, and
tracking pixels, are listed and not asked for. An audit stored before this list
existed says so.

## Compare two runs of a site

1. Audit the same site at least twice. Audits from the dashboard and from the
   CLI go into the same history.
2. In **History**, open the newer audit.
3. Click **Compare** in the menu of an audit. It compares the audit with the last completed
   audit of the same kind before it: a crawl with a crawl, one page with one page.
   A crawl that read far fewer pages than this one is passed over, and the page says which.
   With none, the page says "Nothing to compare yet" and offers the site's other
   audits. To compare any other two, pick them in the
   **Before** and **After** menus.
4. Read the result, from the top: the score before and after, how many issues were
   resolved and how many are new, and what makes the two differ besides the site: other
   settings, another scoring model, a crawl that read far more or far fewer pages, or an earlier
   crawl that was passed over, with the reason. When the two are not alike, for example
   one page and a crawl, no number is green or red, and the page says why.

   **Issues that moved** has the checks whose issue came or went on the pages of both
   audits: resolved to the left, new to the right, and under the name the pages
   with it before and after, so a fix of some of its pages shows as `113 → 27 pages`. Click a check for all its
   numbers; each leads to its pages. A check that is still there can name another broken
   link or image than before. The row then says how many addresses are broken now and how
   many no longer are, and the page counts as changed.

   **Points by category** shows how the score of each category moved; **Show the
   scores** has the scores themselves. **Pages** divides the pages of the later audit
   into the same, changed and new, and counts those not crawled this time.

   The rows under these are closed, each with its answer beside its name:

   - **Checks that changed** has the checks under **Regressed**, **Improved**, **Not seen
     this time, not fixed**, **New in this audit** and **No longer measured**.
   - **Pages that changed** lists one row per URL with each value before and after.
     **Only changed** is on by default; the buttons under it keep one or more kinds of
     change, and the field filters by URL. When more than 20 URLs are new, or were not
     crawled this time, they come after the pages that changed; **Leave them out** takes
     them off the list. Click a row for everything on that page: it opens in the [page
     panel](#browse-the-pages-of-an-audit), at **Changes**.
   - **Site findings** has what came, went or stayed about the sitemap, robots.txt and
     other things the site has one of, once each, with the URLs it names. The checks
     behind them give every page the same answer, so no page counts as changed for one.
     The link under each leads to the pages it is stored on.
   - **robots.txt** shows the changed lines, and **Sitemaps** the URLs added and removed.

5. **Export CSV** over either list saves all of its rows, with the filters the
   page list has. **Run again…** opens the form with the later audit's settings.

**What counts as fixed.** Only **Resolved**, in green: the page was crawled again
and the check now passes. An issue on a page that is gone, was not crawled or
was not measured this time is listed as that, in no colour. A number that no
audit measured reads "not measured" and is never a change. Response time and
similar numbers move on every run, so the page view shows them muted and they
do not make a page "changed".

**Verification.** With two audits of the site, the page shows both scores with
an arrow between them. With only one, it says "Nothing to compare yet".

**Check that the two runs are comparable.** When the two audits were scored by
different scoring models, the compare page says **Different scoring models**
and names both, for example `MODEL 4 → 5 · ENGINE 8.0.1 → 9.0.0`, and the score
and category deltas turn grey: a new model moves scores and verdicts without the
site changing. An audit stored before 7.0.0 (before 5.0.0 for `analyze`) does
not record its model, so the line reads `MODEL NOT RECORDED → 5`. Otherwise the
page warns when the audits ran on different engine versions. It also lists each
setting that differs, the page limit included, and says when an audit was
interrupted, stopped at its page limit or has no page data. `seomator compare
<domain>` says the same, and when one of the differences can move the score on its own (Core Web Vitals on for one audit and off for the
other, for example) it says the diff is not like-for-like and
`--fail-on-regression` does not fail.

**Read a site's score trend.** In **History**, pick the site in the **Site**
menu, or click the site's name in the menu of one of its audits, then **All audits of
this site**. The chart above
the list draws its last 20 scores, on a scale that covers them. Crawls and audits
of one page are two lines, because their scores are not of the same thing; a
point opens its audit. A line needs two audits of one kind. A crawl that read too little
of the site is left out of it, and the note under the chart names it. Where the scoring model
changed, the line breaks under a dashed rule labelled with both models, and a
sentence under the chart lists the changes. `seomator compare <domain> --trend`
prints the same history in the terminal, with a line at each change of model.
The **Site** menu shows each site's latest score and its change since the audit
before (`84 ▲4`); when the two audits were scored by different models it says
so instead (`84 · scoring model changed`), with no ▲ or ▼, as it does when one of the two
read far fewer pages, and the site's trend
names the models.

An audit started from the dashboard records its rule filter as an empty list,
and one from `seomator audit` records `*`. Both mean every rule, and `seomator
compare` reads them as the same filter, so a dashboard audit and a CLI audit of
the same site with the same settings are like-for-like.

## Script the dashboard over HTTP

Every `/api` request needs the token of the running server, even from the same
machine.

1. Start the server without a browser:

   ```bash
   seomator serve --no-open
   ```

2. In another shell, read the port and token from `serve.json`:

   ```bash
   SERVE="${SEOMATOR_HOME:-$HOME/.seomator}/serve.json"
   PORT=$(node -p "require('$SERVE').port")
   TOKEN=$(node -p "require('$SERVE').token")
   API="http://127.0.0.1:$PORT/api"
   ```

3. List the newest stored audit, sending the token as a header:

   ```bash
   curl -s -H "X-SEOmator-Token: $TOKEN" "$API/audits?limit=1"
   ```

   ```json
   [{"id":2,"auditId":"2026-10-15-be6048","domain":"example.com","projectName":null,
     "startUrl":"https://example.com/","overallScore":87,"pagesAudited":1, ...
     "status":"completed","source":"cli","engineVersion":"9.1.0"}]
   ```

4. Start an audit and keep its run id:

   ```bash
   RUN=$(curl -s -X POST "$API/runs" -H "X-SEOmator-Token: $TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"url":"https://example.com","measureCwv":false}' \
     | node -p 'JSON.parse(require("fs").readFileSync(0)).runId')
   ```

   The server answers `202` with `{ "runId": "...", "run": { "status": "running", ... } }`.
   [Run options](#run-options) lists everything the body accepts.

5. Wait for the run to finish, then read the id of the stored audit:

   ```bash
   state() { curl -s -H "X-SEOmator-Token: $TOKEN" "$API/runs/$RUN" \
     | node -p "JSON.parse(require('fs').readFileSync(0)).$1"; }
   while [ "$(state status)" = running ]; do sleep 2; done
   AUDIT=$(state auditId)
   ```

   `status` ends as `complete`, `error` or `cancelled`. The `runId` and the
   stored `auditId` are different ids.

6. Read the result, or download it as a report:

   ```bash
   curl -s -H "X-SEOmator-Token: $TOKEN" "$API/audits/$AUDIT" \
     | node -p 'JSON.parse(require("fs").readFileSync(0)).audit.overallScore'
   curl -s -OJ -H "X-SEOmator-Token: $TOKEN" "$API/audits/$AUDIT/export?format=markdown"
   ```

   The second command saves `seo-report-<auditId>.md` in the current directory.

**Verification.** `curl -s -H "X-SEOmator-Token: $TOKEN" "$API"` returns the
route index. The same request without the header returns `401` with the code
`unauthorized`.

A browser tab needs none of this: every page response sets the token as a
cookie.

## Troubleshooting

<a id="port-in-use"></a>
### Port already in use

```
Port 7360 is in use.
  Try: seomator serve --port 7361
  See: https://www.npmjs.com/package/@seomator/seo-audit#port-in-use
```

`serve` exits with code 1. Pass another `--port`, or `--port 0` to take any free
port.

<a id="missing-web-assets"></a>
### Web assets are missing

The dashboard UI ships in the package as `dist/web`.

- **Installed package.** `serve` prints "Web assets are missing from this
  install" with the path, and exits with code 1. Reinstall:
  `npm install -g @seomator/seo-audit`.
- **Source checkout.** `serve` warns that the web assets are not built, keeps
  running, and answers `/api` only. Every other path returns `503` with "The
  dashboard UI is not built in this install." Build the UI with
  `npm run web:build`, or the CLI and the UI together with `npm run build`.

`npm run web:dev` starts Vite on port 7361 and the real API on 7360. The
loopback proxy reads the API's per-launch token from `serve.json` and forwards
it only to that local server, so browser reads and runs work without exposing
the token to the page.

<a id="data-directory"></a>
### The data directory cannot be used

```
Cannot use the data directory /System/seomator-docs-test:
  EPERM: operation not permitted, mkdir '/System/seomator-docs-test'
  Set SEOMATOR_HOME to a writable path.
```

`serve` exits with code 1 instead of starting a dashboard that cannot read
anything. Point `SEOMATOR_HOME` at a writable directory:

```bash
SEOMATOR_HOME=/tmp/seomator seomator serve
```

`seomator self doctor` checks the data directory and whether the dashboard
assets are present.

<a id="startup"></a>
### Anything else at startup

`serve` prints "Could not start the dashboard:" with the reason, and exits with
code 1. Run `seomator self doctor -v`. Start with `--verbose` to log one line
per request:

```
  GET /api/audits?limit=1 → 200 (7ms)
  GET /api/info → 401 (0ms)
```

### The page says "The dashboard was restarted"

Each launch mints a new token, and the open tab still holds the old cookie, so
every read fails with `401`. Click **Reload**.

### The page says "The dashboard server stopped"

Nothing is answering on that port. Run `seomator serve` again, then click
**Retry**.

### A script gets `401 unauthorized`

The token is missing or belongs to an earlier launch. Read `serve.json` again
after every start. A server stopped with `kill -9` leaves its `serve.json`
behind; if the `pid` in it is not running, the token is dead.

### A script gets `403 bad-origin`

The request failed one of the [request checks](#request-checks). The `details`
field names the value that was rejected. Call `http://127.0.0.1:<port>`
directly, without an `Origin` header from another site.

### A second audit is refused with `409 run-in-progress`

The server runs one audit at a time. Wait for it, or cancel it:

```bash
curl -s -X DELETE -H "X-SEOmator-Token: $TOKEN" "$API/runs/current"
# {"cancelled":true}
```

### A low score with no explanation

A score cap holds the overall score down when, for example, the page is
`noindex`. The audit page, `GET /api/audits/<auditId>` and its exports say which
cap applied and what the uncapped score was. An audit stored before 8.0 kept
the capped score but not the cap; for one of those, run
`seomator audit <url> --no-save`, which prints the cap.

---

## Reference

> **Type:** Reference

`seomator serve` is a local HTTP server on `127.0.0.1`. It serves the dashboard
UI from the package's `dist/web` directory and a JSON API under `/api` over the
audit history in `$SEOMATOR_HOME/audits.db`. It runs at most one audit at a
time. Apart from the audits you start, it makes no network requests.

### Synopsis

```
seomator serve [options]
```

### Options

| Option | Value | Default | Description |
|---|---|---|---|
| `-p, --port <n>` | integer, 0 to 65535 | `7360` | Port on `127.0.0.1`. `0` takes a free port and prints it. |
| `--no-open` | | browser opens | Do not open a browser. A browser opens only when the web assets are present. |
| `-v, --verbose` | | off | Log one line per request: method, path, status, time. |
| `--config <path>` | file | the `seomator.toml` found from this folder up | Config file for the audits started in the dashboard. A file that is missing or has a mistake in it is exit code 2. |
| `--audit <url>` | absolute http(s) URL | none | Start an audit as soon as the server listens. A URL without a scheme is an error that suggests the `https://` form. |
| `--crawl` | | off | With `--audit`: crawl the site. |
| `-m, --max-pages <n>` | integer, 1 to 10000 | `10` | With `--audit` and `--crawl`: most pages to audit. |
| `--cwv` | | off | With `--audit`: render the page in a browser to measure Core Web Vitals. `--no-cwv` is still accepted. |
| `-c, --categories <list>` | comma-separated category ids | every category | With `--audit`: categories to run. An unknown id is an error that lists the valid ids. |
| `--mobile` | | off | With `--audit`: also render at a mobile viewport. Implies `--cwv`. |
| `--simulate-interaction` | | off | With `--audit`: click and scroll so INP can be measured. Implies `--cwv`. |
| `--no-check-sitemap-urls` | | they are checked | With `--audit` and `--crawl`: do not check the status of sitemap URLs the crawl did not reach. |
| `--no-crawl-sitemap-urls` | | they are audited | With `--audit` and `--crawl`: only check the status of sitemap URLs no link led to. |
| `--include-subdomains` | | start host only | With `--audit` and `--crawl`: crawl every host under the URL's domain. |
| `--hosts <list>` | comma-separated hosts | none | With `--audit` and `--crawl`: also crawl these hosts. |
| `--exclude-hosts <list>` | comma-separated hosts | none | Leave these hosts out of a crawl of several. |
| `--max-pages-per-host <n>` | integer, 0 to 10000 | `0` | Most pages one host may take; `0` sets no limit of its own. |
| `--phone-layout` | | off | With `--audit`, `--crawl` and `--cwv`: also lay each page out at a phone's width. |
| `-h, --help` | | | Print help. |

The `--audit` options are ignored without `--audit`. An audit started this way
takes the [run option](#run-options) defaults for everything else: 3 pages at a
time when crawling, a 30000 ms timeout, and the result is stored, unless the
[project's settings](#use-a-projects-settings) say otherwise.

### Environment

| Variable | Effect |
|---|---|
| `SEOMATOR_HOME` | Data directory for `audits.db` and `serve.json`. Default `~/.seomator`. Surrounding whitespace is ignored; an empty value means the default. |
| `BROWSER=none` | Same as `--no-open`. |

### Exit codes

| Code | When |
|---|---|
| `0` | Stopped with Ctrl-C or `SIGTERM`. |
| `1` | Did not start: a data directory that cannot be written, web assets missing from an installed package, a port in use, or another listen error. |
| `2` | Did not start: an unknown option or an invalid option value. |
| `130` | A second Ctrl-C or `SIGTERM` arrived while the server was stopping. |

### Files

| File | Contents |
|---|---|
| `$SEOMATOR_HOME/audits.db` | The audit history. `seomator audit`, `seomator compare` and the desktop app use the same file. Created on first use. |
| `$SEOMATOR_HOME/html.db` | The audited pages' HTML, mode `0600`. [What is kept, and how to turn it off](./configuration.md#storage). |
| `$SEOMATOR_HOME/serve.json` | `{ port, token, pid, startedAt }`, mode `0600`. Written once the server listens, replacing any earlier file. Deleted on Ctrl-C or `SIGTERM`; a process killed any other way leaves it behind. |

A stored audit keeps the URLs it visited, query strings included. A
`user:password@` part is removed before anything is stored.

```json
{
  "port": 65058,
  "token": "<43 characters>",
  "pid": 64678,
  "startedAt": "2026-10-15T11:35:31.640Z"
}
```

### Token

- 32 random bytes, base64url-encoded (43 characters). New on every launch.
- Required on every `/api` request, as the header `X-SEOmator-Token: <token>` or
  the cookie `seomator_token=<token>`. When both are sent, the header is used.
  Compared in constant time.
- Every response that serves `index.html` sets
  `Set-Cookie: seomator_token=<token>; HttpOnly; SameSite=Strict; Path=/`.
- Static files do not need the token.

### Request checks

Every request, static or API, passes these checks before the token is read. A
failure is `403 bad-origin`.

| Header | Rejected when |
|---|---|
| `Sec-Fetch-Dest` | `iframe`, `embed`, `object` or `frame` |
| `Host` | The hostname is not `127.0.0.1`, `localhost`, `[::1]` or `::1`, or it carries a port other than the server's |
| `Origin` | Present, not `null`, and not `http://<one of those hosts>:<port>` |
| `Sec-Fetch-Site` | Present and neither `same-origin` nor `none` |

The server sends no CORS headers.

### Response headers

| Response | Headers |
|---|---|
| JSON from `/api` | `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` |
| `index.html` | `Cache-Control: no-store`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`, and the token cookie |
| Hashed assets (`name-<8 or more characters>.<ext>`) | `Cache-Control: public, max-age=31536000, immutable` |
| Other static files | `Cache-Control: no-cache` |

### Static paths

- Any path outside `/api` is a file from `dist/web`.
- A path with no file extension that matches no file returns `index.html`. The
  UI's own paths are `/`, `/run`, `/audits/<auditId>`, `/audits/<auditId>/issues/<ruleId>`, `/audits/<auditId>/pages`,
  `/audits/<auditId>/folders`, `/audits/<auditId>/duplicates`, `/audits/<auditId>/files`, `/audits/<auditId>/history`,
  `/compare/<auditId>` and `/compare/<auditId>/<baselineAuditId>`. On the page
  list and on a comparison, `page=<url>` opens the page panel, with `section`,
  `against` (an audit id, or `none`) and `source` (`text`, `html` or `rendered`).
  `/` takes `domain=<domain>` or `view=sites`. A comparison opens its list of pages for
  `kind`, `rule`, `issue` (what became of that rule's issue, for example `resolved`),
  `urls` (`both` for the changed pages of both audits, `same`, or `changed`), `q`, `all=1` and `from`.
  Addresses from before the panel, `/audits/<auditId>/page?url=<page>` (and
  `/page/html`, `/page/diff`) and `/compare/<auditId>/<baselineAuditId>/page?url=<page>`,
  lead to it.

- A missing file with an extension, a `..` segment, an encoded separator (`%2e`,
  `%2f`, `%5c`) or a NUL byte returns `404`.
- Without web assets, every static path returns `503` (plain text).

### Routes

`GET /api` returns this list at runtime: `{ name, version, routes: [{ method, path, purpose }] }`.
An `:id` is an audit id: a date, a hyphen, then 1 to 12 lowercase letters or
digits (`2026-10-15-be6048`). A `:runId` has the same shape but is not an audit
id.

| Method | Path | Parameters | Success |
|---|---|---|---|
| `GET` | `/api` | | `200` route index |
| `GET` | `/api/info` | | `200` [build facts](#apiinfo) |
| `GET` | `/api/update-status` | | `200` [update status](#apiupdate-status) |
| `GET` | `/api/project-settings` | `audit`: an audit id (optional) | `200` [project settings](#apiproject-settings) |
| `GET` | `/api/audits` | `domain`, `status`, `limit` (1 to 200, default 50), `offset` (0 to 1000000, default 0) | `200` [audit summaries](#audit-summary), newest first |
| `GET` | `/api/audit-count` | `domain` | `200` `{ total }`: stored audits, in every state |
| `GET` | `/api/audits/:id` | | `200` [audit detail](#audit-detail) |
| `DELETE` | `/api/audits/:id` | | `204`, no body |
| `GET` | `/api/audits/:id/rules/:ruleId/pages` | `limit` (1 to 200, default 100), `offset` (0 to 1000000, default 0) | `200` `{ total, pages: [{ pageUrl, status, score, message, notMeasured }] }` |
| `GET` | `/api/audits/:id/export` | `format`: `html` (default), `markdown`, `llm`, `json` (a summary: one entry per check, and its `contents` field says so), `json-full` (the same document plus `findings`: every check and page that did not pass) | `200` file download |
| `GET` | `/api/audits/:id/compare` | `against`: an audit id (optional) | `200` [comparison](#comparison) |
| `GET` | `/api/page-fields` | | `200` `{ fields, views }`: every column of the page list and every ready-made view |
| `GET` | `/api/audits/:id/pages` | `filter` (repeat it), `view`, `search`, `columns` (comma-separated), `sort` (`-field` for the largest first), `limit` (1 to 1000, default 100), `offset` | `200` [page list](#page-list) |
| `GET` | `/api/audits/:id/pages/overview` | | `200` `{ audit, stored, notice, total, urls, views, rules, fields }`: pages per view, the checks to filter by, the fields with values. [`urls`](#pages-and-files) says how much of `total` is files |
| `GET` | `/api/audits/:id/pages.csv` | those of `/pages` except `limit` and `offset`; `delimiter`: `comma` (default), `semicolon` or `tab` | `200` file download, every matching page |
| `GET` | `/api/audits/:id/pages/place` | `url` (required); `filter`, `view`, `search` and `sort` of `/pages` | `200` `{ url, total, position, previous, next }`: where the page is in that list, from 0, and the pages beside it; `position` is null when the list does not have it |
| `GET` | `/api/audits/:id/counts` | | `200` `{ auditId, pages, urls, links, files, duplicateGroups, openDuplicateGroups, fixes }`: how many rows each list of the audit opens with. Null for a list the audit did not store. [`urls`](#pages-and-files) says how much of `pages` is files, and `openDuplicateGroups` is a part of `duplicateGroups` |
| `GET` | `/api/audits/:id/folders` | `folder` (`example.com/blog`), `depth` (1 to 20), `rule` and `category` (comma-separated), `affected` (`1`), `sort` (`affected`, `share`, `pages`, `fails`, `warnings`, `name`; `-` for the largest first), `limit` (1 to 500, default 50), `offset`, `rules` (0 to 50, default 5) | `200` [folders](#folders) |
| `GET` | `/api/audits/:id/folders.csv` | `folder`, `rule`, `category`, `affected` and `sort` of `/folders`; `delimiter`: `comma` (default), `semicolon` or `tab` | `200` file download, every folder at every level |
| `GET` | `/api/audits/:id/history` | `rule`, `category`, `affected` (`1`), `limit` (1 to 50 audits, default 10), `partial` (`0` leaves interrupted audits out), `all` (`1` takes crawls and single pages together) | `200` [issue history](#issue-history) up to this audit |
| `GET` | `/api/audits/:id/history.csv` | those of `/history`; `search` (text in a check's name or id, or in the name of its issue); `delimiter` as above | `200` file download, a row for each check and audit |
| `GET` | `/api/domains/:domain/history` | those of `/api/audits/:id/history` | `200` the same, up to the latest completed audit |
| `GET` | `/api/audits/:id/duplicates` | `kind` (`content`, `near`, `title`, `description`, `h1`; comma-separated), `state` (`open`, `canonicalised`, `not-competing`, `unknown`), `search`, `url`, `group`, `limit` (1 to 500, default 50), `offset`, `members` (1 to 1000 per group, default 10), `memberOffset` | `200` [duplicate groups](#duplicate-groups) |
| `GET` | `/api/audits/:id/duplicates.csv` | `kind`, `state`, `search`, `url` and `group` of `/duplicates`; `delimiter` as above | `200` file download, every page of every matching group |
| `GET` | `/api/audits/:id/reports` | `section` (`pages`, `indexability`, `links`, `redirects`, `content`, `duplicates`, `social`, `languages`, `speed`, `files`, `ai`; comma-separated, default all), `against` (an audit id, or `none`), `top` (rows of a ranking, 1 to 1000, default 10) | `200` [reports](#reports) |
| `GET` | `/api/audits/:id/reports.csv` | those of `/reports`; `delimiter` as above | `200` file download, a row for each number |
| `GET` | `/api/audits/:id/files` | `kind` (`image`, `script`, `style`), `check` (`ok`, `broken`, `redirect`, `unverified`, `not-checked`), `scope` (`own`, `other`), `search`, `file` (a whole URL), `status` (`404`, `4xx`, `none`), `format`, `host`, `bytes` and `pages` (`2-10`, `101-`), `sort` (`-pages` by default, `bytes`, `status`, `url`), `limit` (1 to 1000, default 100), `offset`, `uses` (pages per file, 0 to 1000, default 10), `usesOffset` | `200` [files](#files) |
| `GET` | `/api/audits/:id/files.csv` | the filters and `sort` of `/files`; `delimiter` as above | `200` file download, every matching file |
| `GET` | `/api/audits/:id/page` | `url` (required) | `200` [one page](#one-page) |
| `GET` | `/api/audits/:id/page/contents` | `url` (required); `document`: `source` (default) or `rendered` | `200` `{ url, document, stored, message, removed, images: { total, inline, rows }, structured: { total, rows } }`, read from the stored HTML. `inline` counts images written into the HTML itself |
| `GET` | `/api/audits/:id/page/structured-data` | `url` (required); `document`: `source` (default) or `rendered` | `200` `{ auditId, url, document, stored, message, removed, checkedAgainst, total, counts: { "schema.org", google, unread }, cutAt, entries }`. `entries` is the tree: items with their fields, the issues of each field, and the fields a Google result requires that are missing. `counts` is the number of issues in it that are not a `note`. `total` is `structured.total` of `/page/contents` |
| `GET` | `/api/audits/:id/links` | `url` (required); `direction`: `in` (default) or `out`; `type`, `rel`, `scope`, `check`, `status`, `placement`, `search`, `self`, `viaRedirects`, `repeated`, `sort`, `limit` (1 to 1000, default 100), `offset` | `200` [link list](#link-lists) |
| `GET` | `/api/audits/:id/links.csv` | those of `/links` except `limit` and `offset`; `delimiter`: `comma` (default), `semicolon` or `tab` | `200` file download, every matching link |
| `GET` | `/api/audits/:id/links/broken` | `check` (default `broken`), `scope`, `status`, `search`, `sort`, `sources` (0 to 100, default 10), `limit` (1 to 1000, default 100), `offset` | `200` [broken links](#link-lists) |
| `GET` | `/api/audits/:id/links/all` | `list`: `links` (default), `targets` or `anchors`; `scope`, `check`, `type`, `rel`, `placement`, `status`, `search`, `target`, `anchor`, `withoutAnchor`, `self`, `repeated`, `sort`, `limit` (1 to 1000, default 100), `offset` | `200` [every link of an audit](#every-link-of-an-audit) |
| `GET` | `/api/audits/:id/links/all.csv` | those of `/links/all` except `limit` and `offset`; `delimiter`: `comma` (default), `semicolon` or `tab` | `200` file download, every matching row |
| `GET` | `/api/audits/:id/html` | `url`: a page (optional); `document` | `200` `{ auditId, state, pages, renderedPages, rawBytes, storedBytes, removedReason, message }`; with `url` also `versions` |
| `GET` | `/api/audits/:id/html/page` | `url` (required); `document`: `source` (default) or `rendered` | `200` `{ auditId, url, kind, html, hash, rawBytes, storedBytes }` |
| `GET` | `/api/audits/:id/html/lines` | `url` (required); `view`; `document`; `rich`: `1`, for whole lines with block kinds and links; `search`; `from`; `count` (1 to 5000, default 1000) | `200` `{ auditId, url, kind, hash, rawBytes, storedBytes, view, total, from, lines }`, or `{ unavailable }` with the reason |
| `GET` | `/api/audits/:id/html/diff` | `url` (required); `against`: an audit id; `view`: `text` (default) or `html`; `raw`: `1`; `rich`: `1`; `whole`: `1`, for every row of the page, unfolded and uncut; `document`; `context` (0 to 100000, default 3); `maxRows` (0 to 1000000, default 5000; 0 for all); `from` and `rows`: only that slice of rows (`rows` 1 to 5000, default 500), to unfold a gap | `200` [page diff](#page-diff) |
| `GET` | `/api/audits/:id/compare/changes` | `against` (optional), `urls`: sitemap URLs listed (0 to 50000, default 100) | `200` [changes](#changes) |
| `GET` | `/api/audits/:id/compare/pages` | `against`, `kind` (comma-separated), `not` (kinds to leave out, comma-separated), `last` (kinds to list after all others, comma-separated), `rule` (one or more, comma-separated), `issue`, `html` (`same` for [pages whose HTML is the same](#pages-whose-html-is-the-same)), `search`, `unchanged` (`1` for every page), `limit` (1 to 200, default 100), `offset` | `200` `{ total, pages }`, see [Changes](#changes) |
| `GET` | `/api/audits/:id/compare/csv` | `rows`: `issues` (default) or `pages`; `against`; `delimiter`: `comma` (default), `semicolon` or `tab`; with `rows=pages`, the filters of `compare/pages` | `200` file download, every row |
| `GET` | `/api/audits/:id/compare/page` | `url` (required), `against` | `200` one page in full |
| `GET` | `/api/domains` | | `200` [domain summaries](#domain-summary) |
| `GET` | `/api/domains/:domain/trend` | `limit` (1 to 100, default 10) | `200` `[{ auditId, score, date, engineVersion, scoringVersion, pagesAudited, crawl }]`, oldest first; `scoringVersion` is null for an audit that does not record its scoring model |
| `POST` | `/api/runs` | JSON body, see [Run options](#run-options) | `202` `{ runId, run }` with `Location: /api/runs/current` |
| `POST` | `/api/audits/:id/resume` | | `202` `{ runId, run }`: an interrupted crawl goes on, with its own settings |
| `GET` | `/api/runs/current` | | `200` `{ run: RunState }`, or `{ run: null }` when nothing is running |
| `DELETE` | `/api/runs/current` | | `202` `{ cancelled: true }`, or `204` when nothing is running |
| `GET` | `/api/runs/:runId` | | `200` [RunState](#runstate) |
| `GET` | `/api/runs/:runId/result` | | `200` [audit detail](#audit-detail) built from memory |
| `GET` | `/api/runs/:runId/export` | `format`, as for audits | `200` file download |
| `POST` | `/api/runs/:runId/save` | | `200` `{ auditId, domain }` |
| `GET` | `/api/events` | | `200` [event stream](#event-stream) |

Route details:

- `GET /api/audits`: `domain` must equal the stored domain exactly, which is the
  hostname of the start URL (`www.example.com` and `example.com` are different
  domains). `status` is `completed` (the default), `interrupted` (a crawl that was
  cancelled, failed or was killed, with the pages it had), `running`, `failed` or
  `all`; any other value returns `[]`.
- `GET /api/audits/:id` and the routes under it: `400 invalid-id` for a
  malformed id, `404 not-found` when the audit does not exist.
- `GET /api/audits/:id/rules/:ruleId/pages`: a rule the audit does not have
  returns `{ "total": 0, "pages": [] }`.
- `GET /api/audits/:id/export`: saved as `seo-report-<id>.<html|md|json|txt>`, `json-full` as `seo-report-<id>-full.json`
  with `Content-Type` `text/html`, `text/markdown`, `application/json` or
  `text/plain`. `json` is the audit detail, the same object
  `GET /api/audits/:id` returns.
- `GET /api/audits/:id/compare`: without `against`, the baseline is the last
  completed audit of the same domain and kind that started earlier: a crawl for a
  crawl, one page for one page. One that read less than half the pages of this audit, and
  at least 5 fewer, is passed over when an earlier one did not. `200` with `null` when there is none.
- `GET /api/audits/:id/pages` and `pages.csv`: a filter, view, column or order
  that does not exist is `400 invalid-option`, with the closest names in `hint`.
- `GET /api/audits/:id/links`: `404 not-found` for a URL the audit neither
  requested nor found a link to. An audit without a link list answers `200` with
  `"stored": false`.
- `folders`, `history` and `duplicates`: a folder, check, category, order or
  group that does not exist is `400 invalid-option`.
- `GET /api/audits/:id/reports`: a section that does not exist, or an `against`
  that is not stored, is `400 invalid-option`.
- `GET /api/audits/:id/html`: `state` is `stored`, `partial`, `removed` or
  `not-stored`; `message` says in a sentence what is missing and why. `versions`
  lists the audits that have the page, newest first, as `{ auditId, startedAt,
  status, url, hash, rawBytes }`: two with one `hash` are the same page.
- `GET /api/audits/:id/html/page`: `404 not-found` when that page's HTML is not
  stored, with the reason in `hint`.
- `GET /api/audits/:id/html/diff`: without `against`, the last completed audit
  before this one that has the page. Missing HTML is not an error: `diff` is
  `null` and `unavailable` says why.
- `POST /api/audits/:id/resume`: `409 not-resumable` when the audit is not
  interrupted, or stopped over a week ago and its pages are gone; `409
  run-in-progress` while a run is going. The body is empty.
- `GET /api/runs/:runId`: answers for the current run or the most recent one;
  any other id is `404`.
- `GET /api/runs/:runId/result` and `/export`: a finished run stays in memory
  for 15 minutes after it ends, or until the next run starts. A cancelled or
  failed run has no result here; when it has an `auditId`, the pages it scored are
  at `GET /api/audits/<auditId>`. Both include `scoreCap` when a cap applied.
- `GET /api/runs/:runId/export`: `Content-Type: application/octet-stream`,
  saved as `seo-report-<runId>.<ext>`. `json` is the raw audit result, as
  [`--format json`](./ai-agent-integration.md#json-output-schema-10) prints it,
  not the aggregated detail.
- `POST /api/runs/:runId/save`: stores a retained run that is not stored yet,
  because it was started with `"save": false` or its save failed. `404` when it
  is already stored or no longer retained; `500 internal` when the save fails
  again.

<a id="apiinfo"></a>
### `GET /api/info`

| Field | Type | Meaning |
|---|---|---|
| `version` | string | Package version |
| `ruleCount`, `categoryCount` | number | Rules and categories in this build |
| `categories` | `[{ id, name, weight }]` | Every category |
| `dbPath` | string | Path of `audits.db`, with the home directory shown as `~` |
| `capabilities` | `{ browserRender, mobileParity, simulateInteraction, persistence }` | What this server can run. All `true` for `serve`. |
| `invocation` | `npx` or `global` | How the CLI was started |
| `uptimeSeconds` | number | Seconds since the server started |

<a id="apiupdate-status"></a>
### `GET /api/update-status`

What the CLI's last update check stored. The server reads that and asks nobody;
the check runs at most once a day, when a command starts (`serve` is one).

| Field | Type | Meaning |
|---|---|---|
| `status` | `current`, `available`, `ahead`, `withdrawn`, `unchecked`, `disabled` or `error` | `unchecked`: no check has succeeded yet. `disabled`: checks are off (`update.check`, `NO_UPDATE_NOTIFIER`, CI). |
| `current` | string | This version |
| `latest` | string | The newest one, once known |
| `checkedAt` | string | When the last successful check was |
| `message` | string | Only with `available` and `withdrawn`: the version and the command that installs it |

The dashboard shows `message` in the header, and above the list of audits in a
window without room for it there.

<a id="apiproject-settings"></a>
### `GET /api/project-settings`

The configuration a run started now would read.

| Field | Type | Meaning |
|---|---|---|
| `file` | string or null | The `seomator.toml`, with the home directory shown as `~`; null when none was found |
| `settings` | string array | Settings that are not at their default, by name: `crawler.exclude`, `rules.override.core-h1-present`, `custom.search "Tracking"` |
| `warnings` | string array | Keys in the files that nothing reads |
| `problem` | string or null | Why every run would be refused |
| `lost` | string array | Only with `audit`: settings that audit used and a run now would not apply, or would with another value |

An audit's `run.config` is `{ file, settings }`, where `settings` maps each name to
a fingerprint of its value. It is absent when everything was at its default.

### Run options

`POST /api/runs` takes a JSON object of at most 65536 bytes with
`Content-Type: application/json`. Options go at the top level or inside an
`options` object; when `options` is an object, only that object is read. Any
other key is `400 invalid-option`. Nothing is clamped.

| Key | Type | Default | Constraint |
|---|---|---|---|
| `url` | string | required | An absolute `http` or `https` URL, at most 2048 characters |
| `crawl` | boolean | `false` | |
| `maxPages` | integer | `10` | 1 to 10000. Used when `crawl` is true. |
| `concurrency` | integer | `3` | 1 to 20. Used when `crawl` is true. |
| `timeout` | integer, ms | `30000` | 1000 to 120000 |
| `measureCwv` | boolean | `false` | |
| `mobile` | boolean | `false` | Renders the page unless `measureCwv` is `false` |
| `simulateInteraction` | boolean | `false` | Renders the page unless `measureCwv` is `false` |
| `categories` | string array | every category | Ids from `GET /api/info`; an unknown one is `400 invalid-option`. An empty list is every category. |
| `save` | boolean | `true` | `false` keeps the result in memory only |
| `checkSitemapUrls` | boolean | `true` | Used when `crawl` is true, like the keys below |
| `crawlSitemapUrls` | boolean | `true` | `false` only checks the status of sitemap URLs no link led to |
| `includeSubdomains` | boolean | `false` | |
| `hosts`, `excludeHosts` | string array | `[]` | Host names, or `*.example.com`; at most 100 |
| `maxPagesPerHost` | integer | `0` | 0 to 10000; `0` sets no limit of its own |
| `phoneLayout` | boolean | `false` | Needs `measureCwv` |

A key left out takes the value of the [project's settings](#use-a-projects-settings),
within the limits above, then the default. `[output] save` is read for `save`.
A configuration with a mistake in it is `400 invalid-option`, and the message
names the file.

Failures: `400 invalid-option` with `details: { option, allowed, received }`;
`409 run-in-progress` with `details.currentRun: { runId, url, phase }` and
`Location: /api/runs/current`; `413 payload-too-large`;
`415 unsupported-media-type`.

### RunState

| Field | Type | Meaning |
|---|---|---|
| `status` | `idle`, `running`, `complete`, `error`, `cancelled` | |
| `runId` | string or null | Identifies the run. Not the stored audit id. |
| `url` | string or null | The URL being audited |
| `args` | object or null | The options after defaults were applied, including `save` |
| `phase` | `starting`, `crawling`, `auditing`, `saving`, `done` | |
| `startedAt`, `finishedAt` | ISO string or null | |
| `crawl` | `{ crawled, total, discovered, maxPages, currentUrl, done }` or null | Page discovery; null without `crawl` |
| `byStatus` | `{ 2xx, 3xx, 4xx, 5xx, none, other }` or null | The crawled pages by what their address answered first: a redirect counts as `3xx`, and `none` is a page that gave no answer. They add up to `crawl.crawled`. Null for one page and before the first answer. |
| `pages` | `{ completed, total, currentUrl }` | Pages scored so far |
| `firstPageAt`, `lastPageAt` | ISO string or null | When the first and the latest page finished scoring |
| `categories` | `[{ categoryId, categoryName, score, passCount, warnCount, failCount, notMeasuredCount, pages }]` | One row per category, however many pages it was scored on |
| `recentRules` | `[{ ruleId, ruleName, status, message }]` | The last 50 rule results |
| `recentProblems` | `[{ ruleId, ruleName, status, message, pageUrl, advisory? }]` | The last 20 issues, newest last: `status` is `fail` or `warn`. `advisory` is `true` on one that is not scored. |
| `activity` | string or null | What a phase without a moving count is doing, in words |
| `waiting` | `{ host, reason, status, until }`, or absent | A host that answered `status` (such as 429) is asked again at `until`, an ISO time. `reason` is `rate-limited`. |
| `crawlDelay` | `{ host, delayMs, projectedMs, checks }`, or absent | The pause between requests that robots.txt asks for, and how long the crawl may take with it. `checks` names the status checks counted in it. |
| `overallScore` | number or null | The score of a finished run, stored or not |
| `auditId` | string or null | Set once the result is stored. A crawl that was cancelled or failed after its first scored page has the id of its interrupted audit. |
| `resumable` | `true`, or absent | On a crawl that was cancelled or failed: `POST /api/audits/<auditId>/resume` continues it |
| `saveError` | string or null | Why a finished run could not be stored |
| `error` | `{ code, message, hint?, details? }` or null | `code` is one of `dns`, `unreachable`, `tls`, `timeout`, `http-error`, `non-html`, `rate-limited`, `redirect-loop`, `too-many-redirects`, `credentials-in-url`, `private-address`, `playwright-missing`, `no-pages`, `config`, `config-syntax`, `aborted`, `unknown`. For a certificate that expired or is not valid yet, `details.certificate` has `host`, `problem`, `validFrom`, `expires` and `issuer`. `redirect-loop` and `too-many-redirects` mean the start URL never reached a page; the message names the redirects and the hint is "Fix the redirect on the server, then rerun, or audit the URL the page should land on." |

### Event stream

`GET /api/events` is a Server-Sent Events stream (`text/event-stream`).

| Event | `data` | When |
|---|---|---|
| `snapshot` | RunState | Once, on connect |
| `state` | RunState | On every change. A `state` with the same content can follow the snapshot at once. |
| `heartbeat` | `{}` | Every 15 seconds |

- There is no replay. A client that reconnects is caught up by the snapshot.
- At most 8 streams at once; the next one gets `429 too-many-streams`.
- A stream whose socket is still full after three heartbeats is closed.
- The stream never carries the audit result. Once `auditId` is set, fetch
  `GET /api/audits/<auditId>`.

### Audit summary

`id`, `auditId`, `domain`, `projectName`, `startUrl`, `overallScore`,
`pagesAudited`, `passedCount`, `warningCount`, `failedCount`, `startedAt`,
`completedAt`, `status`, `source`, `engineVersion`, `crawl` (a crawl, or one
page), `change`, `scoringModelChanged` and `coverageDiffers`. `source` is `cli`,
`dashboard`, `desktop`, `mcp` or `api`. `source` and `engineVersion` are null for
audits stored before 3.4.0. `change` is the score movement since the last completed
audit of the same kind, the audit Compare picks. It is null without one, for an
audit that is not completed, and when either audited no page. `scoringModelChanged`
says whether `change` crosses a change of scoring model, and `coverageDiffers` whether
one of the two crawls read less than half as many pages as the other, as Compare warns;
both are null with no `change`.

### Audit detail

`{ audit, result, ruleMetadata }`:

- `audit`: the audit summary plus `totalRules` and `run`, the options the audit
  ran with (null for audits stored before 3.4.0).
- `result`: `url`, `overallScore`, `categoryResults`, `timestamp`,
  `crawledPages` and `coverage: { pages, detail }`, plus `scoreCap`,
  `waivedCaps` and `extras` when the audit stored them. Each category holds one
  entry per rule, not per page: the rule's worst result plus `ruleName`,
  `priority`, `totalPages`, `measuredPages`, `affectedPages` (of them
  `failedPages` and `warnedPages`), `notMeasured` and up to 5 `samplePages`, and
  `reason`, `advisory` and `overridden` when set. `weight` is `0` for a rule
  that was not measured. `adviceDiffers` is there when the rule gave its pages
  different advice, so that `recommendation` in `details` is one page's:
  `address` when only what it names differs, `kind` when there is something else
  to do. It is `older` for an audit from before 9.1, whose advice may have been
  corrected since.
- `ruleMetadata`: `{ "<ruleId>": { name, description, fix } }`.
- `resume`: only on an interrupted crawl that can go on, `{ pages, command }`:
  how many pages it has, and the `seomator audit` command that continues it.

An audit of no page, a crawl cut short before its first one, has `overallScore: null`
and `noPages: true`, in the summary and in `result`: there is no score and no grade to
show. A comparison with one has `scoreDelta: null`.

A stored audit's `overallScore` is the capped score; `scoreCap` holds the
uncapped score and the reason. Audits stored before 8.0 have no `scoreCap`.

### Domain summary

`domain`, `auditCount`, `latest` (an audit summary), `scoreDelta`,
`scoringVersions: { previous, current }` (the scoring model behind each side of
`scoreDelta`, null for an audit that does not record one), `scoringModelChanged`
(true when `scoreDelta` crosses a change of scoring model), `regressedRules`,
`improvedRules`, `sparkline` (up to the last 10 scores, oldest first) and `trend`
(up to the last 7 audits of the latest one's kind, as `/trend` lists them). The
three deltas are against the audit Compare takes; they and
`scoringVersions` are null without one. Only completed audits count.

### Comparison

`current` and `previous` (audit summaries), `scoreDelta`, `categoryDeltas`
(`[{ categoryId, categoryName, previousScore, currentScore, delta, measured: { previous, current } }]`;
where `measured` is `false` for an audit, every check of the category took no reading
there, its score is written as 0 and `delta` is no change),
`engineChanged` (true when both engine versions are known and differ),
`scoringVersions: { previous, current }` (each audit's scoring model, null when
it does not record one), `scoringModelChanged` (true when the two differ; one
unrecorded model next to a recorded one counts, two unrecorded ones do not),
and `rules: { regressed, improved, added, removed }`. Each rule change is
`{ ruleId, ruleName, issueName, categoryId, from, to, message, affectedPages, totalPages }`,
and where they apply `pages` (the rule's entry in `issues` below), `fixed`
(false on an improved rule whose pages were not seen or not measured) and
`whyNotMeasured`. `comparable` is false when a difference can move the score on
its own or an audit is partial, `runDifferences` lists the settings that differ,
and `notices` is `[{ code, material, message, instead? }]`. `different-kind` says that a
pair asked for by id is a crawl and one page; it leaves `comparable` as it is.
`different-pages` says that the two are audits of one page each and not of the same
page: it makes `comparable` false. `different-coverage` says that one crawl read less
than half the pages of the other, and at least 5 fewer; it leaves `comparable` as it
is. `passed-over` names the crawls left out for that reason when no audit was asked
for. `different-pages` and `different-coverage` have `instead: { previous, current, command }`
when the newer of the two has an earlier audit that it does compare with. `other-address`
says that two audits of one page asked for it by two addresses, which differ in the
scheme, `www.`, the last slash or the fragment, or of which one redirects to the other:
they are compared as one page. In a crawl every address is a page of its own.
`measurement-changed` says that values or issues differ on pages whose HTML does not:
the page did not change; the measurement did, with SEOmator's version or its settings.
It leaves `comparable` and the exit codes as they are.
`no-page-now` says that addresses answer 200 and show no page any more, such as an error
screen: the issues they had are no longer checked, and not fixed. It leaves the same as they are.
`gainNotFixed: true` beside `scoreDelta`, or on a category, says that the score went up and
no scored issue was fixed: pages with the issues now answer with an error, redirect or show no page.

### Changes

`seomator compare --json` prints the same two objects as `changes` and `pages`.

`compare/changes`: `pageFacts` (false when an audit has no page data stored),
`pages: { before, after, both, changed, kinds }`, `issues` and `site`. Each issue
is a rule with `summary` (what became of it in words, each part by its name), `before` and `after`
(pages affected; the difference is no number of fixes, since pages not measured, gone or not crawled are in it), `appeared`, `onNewPages`,
`onBrokenPages`, `resolved`, `onGonePages`, `onErrorPages`, `onUnseenPages`, `notMeasuredNow`,
`newlyMeasured`, `stayed`, `worse` and `lighter`. The checks for broken links,
images and fragments also have `addresses` when `stayed` is not 0: whether those pages
name the same addresses, as `pages` (with one added or gone), `pagesWithAdded`,
`pagesUnknown`, `added` and `gone` (distinct addresses) and `whyUnknown`. An audit
stored before 9.0 has no list of its links, so there it is unknown. One stored before 9.1
kept 5 broken fragments and 10 broken images of a page. Where it counted more,
`addedUnnamed` and `goneUnnamed` say how many more came or went at the least; which
ones is not known. `site.robots` has the diff as
`lines`; `site.sitemap` has `added` and `removed`, each `{ total, urls }`.

`compare/pages`: each page has `url`, `presence`, `kinds`, `statusBefore`,
`statusAfter`, `facts` and `metrics` (what changed, with `before` and `after`)
and `issues` (`[{ ruleId, change, before, after }]`, with `addresses: { added, gone, addedUnnamed?, goneUnnamed?, unknown? }`
on one that is still there and names other broken addresses). A `kind` is one of `gone`, `not-seen`, `new`, `status`, `redirect`, `indexability`, `canonical`, `title`, `description`, `h1`, `sitemap`, `words`, `content`, `vitals`, `numbers`, `issues-appeared`, `issues-resolved`, `issues-severity`, `issues-addresses`.
`issue`, with `rule`, is one of `appeared`, `new-page`, `broken-page`,
`resolved`, `gone`, `was-error`, `not-seen`, `not-measured-now`, `measured-now`, `worse`,
`lighter`, `stayed`.

#### Addresses that show no page now

An error screen with status 200 has no images, so the check of their `alt` passes there. That is
no fix. Where an address answers 200 with something that is no page (an error screen, a feed, a
document that only sends on) and did not before, an issue that is gone counts in
`notMeasuredNow`, never in `resolved`, and one that is lighter counts as still there. Findings
about the site are not touched.

- `compare/changes` has `noPage: { pages, why }`, or `null`: how many such addresses there are, and
  what the audit says of the first. An issue has `noPageNow`, the part of `notMeasuredNow` on them.
- An address that answers 4xx or 5xx, or redirects, is `gone` as before, and counts in `onGonePages`.
- A sign-in form is known as one only where the address redirects to it, and that is `gone` too. An
  address that answers 200 with a form of its own, as `/login` does, is a page: one audit cannot
  tell that something else was there before. Where a page starts to ask for a sign-in at the same
  address, the issues it had therefore show as `resolved`.
- It is known from what the checks of content say on the page. An audit in which none of them ran,
  such as one of `--categories perf` alone, or one stored before they said it, compares without it:
  an issue that an error screen passes shows as `resolved` there.

#### Pages whose HTML is the same

`sameHtml` marks what differs though the HTML of the page does not. "The same" is byte for
byte, apart from values every request writes anew: a `nonce` attribute, a form token in a
hidden field or `<meta>` named as one, and an email address that a proxy hides with another
key. That is stricter than `seomator diff --html`, which also leaves out hashes, ids and
spacing. Where only those differ, the page counts as changed. For `security-leaked-secrets`
every byte must be the same. Status, content type and indexability must be the same too.

- `compare/changes` has `sameHtml: { pages, values, unknown }`: the pages with such a
  difference, the values that differ (`[{ name, label, pages }]`), and the pages where it is
  not known. An issue has `sameHtml: { appeared, resolved, severity, unknown }`, each a part of
  the count beside it. A `resolved` page counted there was not fixed.
- `compare/pages` has `sameHtml: true` on the page and on each fact, metric and issue it is true of.
  `html=same` lists only those pages.
- `compare/page` has `html`: `same`, `changed`, or absent when it is not known.

It is not known when the HTML of one of the audits is not stored, or when one of them rendered
the page and the other did not. A comparison also stops reading at 120 MB of
HTML; pages past that are not known, and `compare/page` still answers for one of them.
Only rules that read nothing but the page's HTML have the field. A rule that reads a header,
the response time, a link's answer, robots.txt, the date or the rest of the site can change
with the HTML the same.

### Page list

`GET /api/audits/:id/pages`, `seomator pages --format json` and the desktop app's
`db:list-pages` run one query. The answer has `total` (every match), `columns`
and `rows`: one object per page, by column name, always with `url`. `stored` is
false, and `notice` says why, for an audit that kept no list of pages.

`filter` is written as in [`seomator pages`](./cli-reference.md#seomator-pages-target):
`word_count<300`, `title~price`, `host=support.example.com`, `title:empty`, `status=4xx,5xx`,
`issue=<rule id>` (also `fail`, `warn` and `not_measured`). Text is compared
without case or accents. A page with no value for a field matches only `:empty`.

`folder=example.com/blog` keeps the pages of a folder, `folder=/blog` those of
that folder on any host.

### Pages and files

A crawl can follow a link to something that is no HTML page: a PDF, an image, a
feed. The list of pages has it as a row, with the state `not-html`, and no check
runs on it. The audit's `pagesAudited` leaves it out, so the two numbers differ.
`urls` tells them apart: `{ total, files }`, where `total` counts the rows of the
list and `files` those that are no page. It is `null` for an audit without a list
of pages. The page list's overview, `counts`, `folders` and `reports` have it, and
the dashboard writes it as `169 URLs: 76 pages, 93 files`.

### Names of issues

A check's `ruleName` says what is right (`External Links Valid`), which reads wrong
beside the number of pages where it is not. `issueName` beside it is what to do,
the headline the fix queue has: `Remove or update broken external links`. The
issues of a comparison, the checks of a folder, the issue history and the checks
of the page list's overview have it, and the dashboard shows it on all of them.
Search and links go by the check's name and id as well.

### Folders

`GET /api/audits/:id/folders`, `seomator folders --format json` and `db:folders`.
`folders` has a row per host with its first folders in `children`, or what is in
`folder`, whose own row is `parent`. `total` counts the outermost list; `limit`
cuts every list, `offset` moves through the outermost.

A row has `host`, `path`, `name`, `level`, `pages`, `checkedPages`,
`directPages`, `folders` (directly below), `affectedPages`, `failPages`,
`warnPages`, `scoredFails`, `scoredWarnings`, `advisoryFails`,
`advisoryWarnings`, `fails` and `warnings` (scored and advisory together),
`topRules` (`[{ ruleId, ruleName, issueName, categoryId,
advisory, failPages, warnPages }]`) and `children`. `children` is `null` when
that level was not asked for: open it with `folder`. `unmeasured` names the
checks asked for that took no reading, where no issue does not mean none.

### Issue history

`GET /api/audits/:id/history`, `seomator compare --trend --rule <id> --json` and
`db:rule-history`. `audits` is oldest first. Each entry of `rules` has the lists
`fail`, `warn`, `checked` and `share`, one value per audit in that order. `null`
is no reading: `checked` is `null` when the audit did not run the check and `0`
when it could measure no page. One call without `rule` has every check.

An audit's `since` holds it against the last completed audit before it that did not
read far less of the site, as Compare does (`passed-over` in `notices` names the ones between):
`missingPages` (checked then, not now), `newPages`, `runDifferences`,
`scoringModel` and `engineChanged`. `partial` marks an audit that did not
finish; nothing is held against one. A lower count is not proof of a fix: [`compare/changes`](#changes) has
`resolved`, page by page. `leftOut` counts audits of the other kind (crawl or
single page) and, with `partial=0`, interrupted ones.

### Duplicate groups

`GET /api/audits/:id/duplicates`, `seomator duplicates --format json` and
`db:duplicates`. `kinds` always has all five, each with `groups`, `pages`,
`openGroups`, `openPages`, `states` (groups in each state), and `unavailable`:
`null`, or why this audit cannot tell. These counts are of the whole audit,
whatever the query asks for. `stored` is false when it can tell none. `reportedRedirects` and
`reportedAlone` count pages the check reported that are in no group, because one
of the two URLs only redirects to the other. Both are 0 for an audit whose checks
compare a page once whatever URLs redirect to it, as 9.0.0 does; an audit stored
before that keeps its counts.

A group has `id`, `kind`, `value` (the shared text), `size`, `competing`,
`state`, `canonicalTarget`, `identical` and `members`, a slice of `{ url,
statusCode, indexability, canonical, outside, inlinks, redirectsHere, similarity
}`. `group=<id>` with `members` and `memberOffset` pages through one.

### Files

`GET /api/audits/:id/files`, `seomator files --format json`, `db:files` and the
MCP tool `get_audit_files`. `cells` counts every file of the audit by `kind`,
`check`, `redirected` and `own`, whatever the query asks for; `total` counts those
that match, and `rows` has a slice of them. `stored` is false for an audit without a
list, with the reason in `notice`. `complete` is false for a crawl that did not
finish: its files are listed and none is checked. `rendered` says whether a browser
loaded pages, and `leftOut` counts files of other sites past the 5,000 that are
listed of those only a script or a style asked for. Three numbers count the files
not asked for: `pastLimit` (`max_urls`, `max_per_page` or, for images,
`max_seconds` of `images-broken`), `outOfTime` (the [time limit of the file
checks](./SEO-AUDIT-RULES.md#images-broken)) and `hostStopped` (on a host
left alone: it stopped answering, or kept answering HTTP 429). `uncounted` is how many
more files pages loaded past the 500 resources a render records of each: above 0,
the list is a minimum.

A row has `url`, `kind`, `source`, `format`, `own`, `check`, `status` (after
redirects), `bytes` (after decompression), `bytesAtLeast`, `transferBytes` (as
sent), `redirectsTo`, `redirects`, `redirectStatus`, `reason`, `pages` and
`usedOn`. What is not known is `null`, never 0.

- **`source`** is where the first page that uses the file names it: `img`,
  `srcset`, `poster`, `input`, `svg`, `noscript`, `script`, `link`, or `browser`
  for one only a script or a style asked for.
- **`check`** is `unverified` for a file that was asked for and gave no usable
  answer, and `not-checked` only for one no request was made for.
- **`bytesAtLeast`** is true for a file larger than `bytes`: reading stopped there.
- **`redirects`** is `null` in a loop, while `redirectStatus` has the redirect's
  status. Such a file is among `check=redirect` too.

A query parameter that does not exist is answered with 400.

### Reports

`GET /api/audits/:id/reports`, `seomator reports --format json`, `db:site-reports`
and the MCP tool `get_site_reports` give the audit in numbers and distributions.
`sections` has one entry per subject, `{ id, title, figures, charts, notes }`.
A section this version does not read yet is left out.

- **Figures** are single numbers: `{ id, label, unit, value, previous, tone,
  target }`. `value` is `null` when the audit does not hold it, never 0, and
  `notes` says why.
- **Charts** have `bars` and a `kind`. `parts` and `buckets` add up to `total`.
  `ranking` has the largest first, and `more` counts the rows left out. In
  `coverage`, each bar is a share of its own `total`, or of the chart's when it
  has none. `rows` splits the same bars by a second subject, such as status by
  clicks.
- **`target`** is the list a number opens, and that list has exactly as many
  rows. `{ view: "pages", filters }` takes the filters of `/pages`; `links`,
  `duplicates` and `files` have a `query`. A bar with `atLeast` is a file larger than
  its value. A bar in `bytes` is a size, and leads
  to its one file. It is `null` when no list has those rows.
- **`tone`** is `warn` or `fail` only where a check of the audit says so. Ranges
  of words, widths, sizes and times are cut at the limits of the checks.
- **`unit`** is `pages`, `links`, `files`, `groups`, `crawlers`, `codes` (hreflang
  codes) or `bytes`.
- **`coverageDiffers`** is true when one of the two crawls read less than half as
  many pages as the other. A change is then also one of how much was read, so the
  dashboard shows it without green or red. It is `null` with no audit before.
- **`previous`** is the last completed audit of the same kind (crawl or single
  page) before this one, and each number has its value there. A crawl that did
  not finish is compared with none unless `against` names an audit, and
  `notCompared` says why there is none. A number that one of the two audits did
  not measure has `previous: null`: it did not rise from 0. The object
  `previous` of the answer has the `auditId`, `domain` and `startedAt` of the
  audit compared with. `notice` says when the two ran with other options, or
  are of two sites.
- **Checks** in `social` and `languages` have a `label` that names the problem on
  the pages counted, not the name of the check. The `id` is the rule's.

Links are the `<a>` links from one page to another address: not links of a page
to itself, and a page is read once, whatever redirects to it.

### One page

`GET /api/audits/:id/page` has `page` (its stored row, or `null` with a
`notice`), `numbers` (`[{ name, label, unit, value, limit, past }]`), `issues`,
`ruleMetadata`, `passed` (`{ count, unknown }`), `linkScore`, `robots`,
`sitemap`, `html` and `history` (the site's last 20 completed audits). Passed
checks are stored as a count per check, so `unknown` counts those that passed on
some pages and did not run on others. `limit` is the check's own default; a limit
set in `seomator.toml` is not read, but `past` follows what the check said.

### Link lists

`GET /api/audits/:id/links`, `seomator links --format json` and the desktop app's
`db:list-links` run one query. `url` may be any URL the audit requested or found
a link to, on another site too.

```json
{
  "auditId": "2026-12-26-a1b2c3", "stored": true, "complete": true, "notice": null,
  "url": "https://example.com/pricing", "crawled": true, "direction": "in", "total": 214,
  "counts": {
    "links": 213, "pages": 120, "followed": 212, "nofollow": 1, "internal": 213, "external": 0, "broken": 0, "unverified": 0, "notChecked": 0, "redirected": 0,
    "canonicals": 1, "redirects": 0, "viaRedirects": { "links": 3, "pages": 2 }, "repeated": 0, "self": 2, "listed": 214, "listedBroken": 0
  },
  "rows": [{
    "source": { "url": "https://example.com/", "status": 200, "redirectsTo": null },
    "target": { "url": "https://example.com/pricing", "internal": true, "check": "ok", "status": 200, "redirectsTo": null, "reason": null, "page": "https://example.com/pricing" },
    "anchor": "See prices", "type": "link", "nofollow": false, "sponsored": false, "ugc": false, "placement": "content"
  }]
}
```

- `total` counts the rows that match the filters, `counts` all of them. What each
  number means, for `direction=in` (for `out` read "on this page" and "addresses"):

  | Field | Meaning |
  |---|---|
  | `links` | Links on other pages to this address: `<a>` with a text or an image. |
  | `pages` | The pages that carry those links, each once. It is `inlinks` in the page list, `seomator pages` and duplicate groups. |
  | `followed`, `nofollow`, `internal`, `external`, `broken`, `unverified`, `notChecked`, `redirected` | How many of `links` are so. |
  | `canonicals` | Pages that name this address as their canonical. |
  | `redirects` | URLs that redirect straight here. |
  | `viaRedirects` | `{ links, pages }`: links on other pages to a URL that redirects here. `viaRedirects=1` lists them. |
  | `repeated` | Links read again on a URL that only redirects to the page carrying them. `repeated=1` lists them. |
  | `self` | The page's links to itself. `self=1` lists them. |
  | `listed`, `listedBroken` | Rows without a filter (`links` + `canonicals` + `redirects`), and those whose linked URL is broken. |

- `notice` says so when the audit was stored while `inlinks` still counted a page
  and each URL redirecting to it separately.
- `stored` is false for an audit that has no list of links, with the reason in
  `notice`. `complete` is false for a crawl that is running or was interrupted.
- `type` is `link`, `image`, `canonical` or `redirect`; `rel` is `followed` (none
  of the three), `nofollow`, `sponsored` or `ugc`; `scope` is `internal` or
  `external`; `placement` is `content` or `navigation`.
- `check` is `ok`, `broken`, `unverified` or `not-checked` ([what each
  means](./cli-reference.md#seomator-links-target)), or `redirect` for URLs that redirect.
- `status` (`404`, `4xx`), `search`, and the orders `url` and `status` are about
  the other end: the linking page with `direction=in`, the linked URL with `out`.
  `search` reads the anchor text too. `sort` also takes `position` (the default:
  crawl order, then order on the page), `anchor` and `type`.

`/links/broken` lists URLs, not links: `{ auditId, stored, complete, notice, total,
links, rows: [{ target, links, pages, canonicals, redirects, self, repeated,
carriers, sources }] }`. The counts mean what they do above, for that spelling of the
URL. `carriers` counts the pages that link it, name it as canonical or redirect to
it; `sources` are the first of those, and `/links?url=` has them all. `sort`
is `pages`, `links`, `url` or `status`; the default is `-pages`.

### Every link of an audit

`GET /api/audits/:id/links/all`, `seomator links --all --format json` and the desktop
app's `db:all-links` run one query: `{ auditId, stored, complete, notice, list, total,
links, checks, counts, rows }`.

- `list` says what a row is:

  | `list` | A row | `sort` (default first) |
  |---|---|---|
  | `links` | One link, as in [link lists](#link-lists) | `position`, `source`, `url`, `anchor`, `status`, `type` |
  | `targets` | A linked URL: `{ target, links, pages, nofollow, anchors }`; `anchors` counts its different texts | `-links`, `pages`, `nofollow`, `anchors`, `url`, `status` |
  | `anchors` | A text, its case included: `{ anchor, links, pages, targets, images, onlyTarget }`; `images` counts the links whose alt text it is, `onlyTarget` is the linked URL when there is one | `-links`, `pages`, `targets`, `anchor` |

- The filters are the same for all three, and a row counts only the links they leave.
  So `links` of a row is `total` of `list=links` with the same filters and `target` or
  `anchor` set to the row's.
- Without `type` the rows are the `<a>` links on other pages, `links` of the
  [counts](#link-lists). `type=canonical` and `type=redirect` list those,
  `self=1` adds links of a page to itself and `repeated=1` those read again on a URL
  that redirects to their page.
- `status` is of the linked URL. `search` reads what the list shows: the URL of a
  target, the text of an anchor, and for a link either of them or its page's URL.
  `target` and `anchor` are exact; `withoutAnchor=1` is for links that have no text.
- An audit that ended before any page was read has `stored: false`, with `checks` and
  `counts` null: its links are not known, which is not the same as none.
- `total` counts rows and `links` the links behind them. `checks` is `total` for each
  value of `check`, and `all` without one. `counts` is of the whole audit, before any
  filter, with the names the link lists have, and `targets` for the different URLs.
- With `list=anchors`, `withoutAnchor` has `links`, `pages` and `targets` of the links
  that match and have no text. They are in no row; in the CSV they are the last record.
- `stored: false` is an audit without a list of links. `counts` and `checks` are null
  then, not 0.

### Page diff

`GET /api/audits/:id/html/diff`, `seomator diff --json` and the desktop app's
`db:page-diff` return the same object:

| Field | Contents |
|---|---|
| `url`, `document` | What was asked for |
| `before`, `after` | `{ auditId, startedAt, status, url, html }` for the two audits; `url` is `null` when that audit does not have the page, `html` is its state. `before` is `null` when there is no earlier audit. |
| `unavailable` | Why there is no `diff`, or `null` |
| `diff.view`, `diff.raw` | The view, and whether noise is shown |
| `diff.identical` | The two documents are the same, byte for byte |
| `diff.changed` | Something other than noise changed |
| `diff.summary` | `{ added, removed, changed, unchanged }`, in lines |
| `diff.totals` | `{ rows, before, after }`: rows on the page, folded ones too, and lines on each side |
| `diff.words` | `{ added, removed }`: words only one side has |
| `diff.changes` | Every change of the page in order, neighbouring rows as one: `{ id, ordinal, type, from, rows, added, removed, changed, before, after }`. `from` and `rows` are places among `totals.rows`; `before` and `after` are `{ line, count }`. The same whatever `context`, `maxRows` or slice is asked for. |
| `diff.rich`, `diff.notShown` | Whether `rich` applied; without it, how many blocks of text kept their words but not a link target or heading level |
| `diff.noise` | `{ hidden, differences, kinds, samples }`: `hidden` lines differ only by what a build or a request changes; `kinds` is their number by kind, `differences` its sum, more than `hidden` when a line has two kinds; and up to ten examples |
| `diff.hunks` | `[{ skipped, from, rows }]`: `skipped` is the number of unchanged lines folded away before the hunk, `from` the place of its first row, to ask for the folded ones |
| `diff.hunks[].rows` | `{ type, before?, after?, noise? }`, `type` being `same`, `changed`, `added` or `removed`. A side is `{ line, text, tag?, parts?, clipped? }`; `parts` cuts a changed line into `{ text, changed, noise? }`. |
| `diff.skippedAfter`, `diff.omittedRows` | Unchanged lines after the last hunk; rows past `maxRows` |
| `diff.granularity`, `diff.notice` | `block` when part of the page changed too much to compare line by line; a sentence for the reader, or `null` |

With `rich=1` the text view describes the page and not only its words:

- A side also has `block`: its `kind` (`heading`, `paragraph`, `list-item`,
  `table-cell`, `quote`, `code`, `image`, `link` or `text`), a heading's `level`,
  its place in a `list` (`ordered`, `depth`, `number`, `first`) or `table`
  (`table`, `row`, `column`, `header`), and an image's `src`.
- `spans` cuts a side with links or edits into
  `{ text, href?, changed?, noise?, hrefChanged? }`. Links are absolute. They come
  from the audited page: link only to `http:`, `https:`, `mailto:` and `tel:`.
- A block whose words stayed, but whose link target or heading level changed, is a
  `changed` row. `differs` on such a row names `text`, `link` and `heading`.
- Each image with an alternative text is a block, so the numbers in `line` differ
  from those without `rich`. A new picture under the same text is not a change here.
- Every changed row has `change`, the `ordinal` of its change. A side holds up to
  20,000 characters instead of 2,000.

The kinds of noise are `formatting`, `asset-hash`, `build-id`, `nonce`, `token`,
`cache-buster`, `timestamp`, `generated-name` and `moved-style`. Names of pictures, dates in the
text, `<time>` and structured data always count as changes. `generated-name`
covers the names styled-components gives, in its style sheet and in the elements:
a style is compared by its rules, so a style whose rules are the same is no change
under a new name, and an edited declaration, a rule added or removed, and an element
given another style are. `moved-style` is a block of such a sheet, or of Emotion's,
with the same rules at another place. It stays a change where the order counts: when
it changed places with a block that sets the same property for the same element. CSS
written by hand that moved is always a change.

### Errors

Every failure has the same shape:

```json
{
  "error": {
    "code": "invalid-option",
    "message": "\"limit\" must be an integer between 1 and 200.",
    "details": { "option": "limit", "allowed": "1–200", "received": "9999" }
  }
}
```

`hint` (what to do) and `details` (structured context) appear when there is
something to say.

| Code | Status | When |
|---|---|---|
| `unauthorized` | 401 | The token is missing or wrong |
| `bad-origin` | 403 | A [request check](#request-checks) failed |
| `unknown-route` | 404 | No route has this path (`400` when the URL cannot be parsed) |
| `method-not-allowed` | 405 | The path exists, the method does not |
| `invalid-id` | 400 | A malformed audit id |
| `invalid-option` | 400 | A bad query value, run option, URL, export format or JSON body |
| `not-found` | 404 | The audit, a previous audit, the run or its retained result does not exist |
| `not-resumable` | 409 | The audit has no interrupted crawl to continue |
| `unsupported-media-type` | 415 | A `POST /api/runs` body that is not `application/json` |
| `payload-too-large` | 413 | A body over 65536 bytes |
| `run-in-progress` | 409 | An audit is already running |
| `too-many-streams` | 429 | 8 event streams are already open |
| `internal` | 500 | An unexpected server error, or a retried save that failed |

### Examples

These assume `API` and `TOKEN` from [Script the dashboard over HTTP](#script-the-dashboard-over-http).

```bash
curl -s -H "X-SEOmator-Token: $TOKEN" "$API/audits/2026-10-15-c5ffea/compare?against=2026-10-15-be6048"
curl -s -H "X-SEOmator-Token: $TOKEN" "$API/domains/example.com/trend?limit=5"
curl -s -H "X-SEOmator-Token: $TOKEN" "$API/audits/2026-10-15-c5ffea/rules/core-title-present/pages"
# {"total":1,"pages":[{"pageUrl":"https://example.com/","status":"pass","score":100,"message":"Title tag is present","notMeasured":false}]}
curl -s -N -H "X-SEOmator-Token: $TOKEN" "$API/events"
# event: snapshot
# data: {"status":"idle","runId":null,"url":null,"args":null,"phase":"starting",...}
```

A request with an unknown run option:

```bash
curl -s -X POST "$API/runs" -H "X-SEOmator-Token: $TOKEN" \
  -H 'Content-Type: application/json' -d '{"url":"https://example.com","maxpages":5}'
```

```json
{"error":{"code":"invalid-option","message":"\"maxpages\" is not valid.","details":{"option":"maxpages",
  "allowed":["crawl","maxPages","concurrency","measureCwv","mobile","simulateInteraction","categories","timeout","save"],"received":5}}}
```

## Related

- [Quickstart](quickstart.md)
- [Configuration](configuration.md)
- [Desktop app](ELECTRON-APP.md)
- [Storage architecture](STORAGE-ARCHITECTURE.md)
- [AI agent integration](ai-agent-integration.md)
- [Technical architecture](technical-architecture.md)
