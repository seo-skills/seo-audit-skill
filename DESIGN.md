---
# gstack: design-md-format=spec
name: SEOmator audit
description: >-
  "The Fix Brief". A zero-chroma measurement console for the dashboard, the
  desktop app and the HTML report: the largest thing on a report is the first
  fix, every number is one the engine can prove, and the only colour that moves
  is the orange agent pointing at what to do next.

# Tokens are canonical on the LIGHT theme. Dark overrides are tabled in ## Colors.
# Code reads colour from src/design/tokens.ts only; this file is the intent that
# module implements. Approved 2026-11-18 (/design-consultation); preview and its
# generator in ~/.gstack/projects/seo-skills-seo-audit-skill/designs/design-system-20261118/.
colors:
  page: "#FAFAFA"
  surface: "#FFFFFF"            # tables, fields, menus, the app header
  hover: "#F4F4F4"
  line: "#E5E5E5"               # every rule, row line and table border
  line-strong: "#D4D4D4"        # button and menu borders
  line-control: "#8A8A8A"       # fields and checkboxes: 3.3:1 on page, 3.5:1 on surface
  text: "#171717"               # ink, 17.9:1 on surface
  text-secondary: "#525252"     # 7.8:1
  text-muted: "#5E5E5E"         # 6.5:1, labels, meta, rank numbers
  accent: "#171717"             # selection, focus ring, links, checkboxes: ink, never orange
  on-accent: "#FFFFFF"
  fail: "#BE1212"               # 6.4:1; on the status shape and on scores under 70
  warn: "#92400E"               # 7.1:1; on the status shape and on scores 70-79
  improved: "#167A34"           # 5.4:1; ONLY for change since the last run (fixed, up)
  agent: "#FE5000"              # the emblem, its progress line, the one primary action
  agent-hover: "#E64800"
  agent-text: "#B83800"         # the agent speaking, 5.8:1 on surface
  on-agent: "#FFFFFF"           # text on an orange fill: white, as seomator.com; 3.3:1, AA large only (owner call)
  strip: "#E5E5E5"              # the track under a bar that is a share of a whole
  chart-1: "#525252"            # the second part of a chart, 7.5:1 on page
  chart-2: "#8A8A8A"            # the largest part, and bars of one colour, 3.3:1 on page
  chart-3: "#C4C4C4"            # the third part and past columns; 1.7:1, so always inside a 1px chart-2 line

typography:
  phase:                        # the live phase on the run screen, and its form heading
    fontFamily: Geist
    fontWeight: 600
    fontSize: 2.5rem            # 40px; 32px under 900px
    lineHeight: 2.75rem
    letterSpacing: "-0.02em"
  section:                      # Fix queue, Where the points went, ...
    fontFamily: Geist
    fontWeight: 600
    fontSize: 1.25rem
    lineHeight: 1.75rem
    letterSpacing: "-0.01em"
  page-title:                   # the audited host; smaller than the score on purpose
    fontFamily: Geist
    fontWeight: 600
    fontSize: 1.25rem
    lineHeight: 1.75rem
  body:
    fontFamily: Geist
    fontWeight: 400
    fontSize: 0.875rem
    lineHeight: 1.25rem
    fontFeature: '"rlig" 1, "calt" 1'
  reading:                      # what we saw / why it matters
    fontFamily: Geist
    fontWeight: 400
    fontSize: 1rem
    lineHeight: 1.5rem
  small:
    fontFamily: Geist
    fontWeight: 400
    fontSize: 0.8125rem
    lineHeight: 1.125rem
  label:                        # column headers, category tags, section meta
    fontFamily: Geist Mono
    fontWeight: 500
    fontSize: 0.6875rem
    lineHeight: 1rem
    letterSpacing: "0.06em"
    textTransform: uppercase
  data:                         # every number, URL, rule id, delta
    fontFamily: Geist Mono
    fontWeight: 400
    fontFeature: tnum
  score:
    fontFamily: Geist Mono
    fontWeight: 500
    fontSize: 3.5rem
    lineHeight: 3.5rem
    letterSpacing: "-0.03em"
    fontFeature: tnum
  agent-voice:
    fontFamily: Geist Mono
    fontWeight: 400
    fontSize: 0.8125rem
    lineHeight: 1.125rem

rounded:
  none: 0px                     # tables, rows, bands, bars
  control: 4px                  # buttons, fields, chips, segmented controls
  panel: 6px                    # menus, dialogs, popovers: the cap

spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "6": 24px
  "8": 32px
  "10": 40px
  "12": 48px

components:
  button-primary:
    backgroundColor: "{colors.agent}"
    textColor: "{colors.on-agent}"
    rounded: "{rounded.control}"
    height: 32px                # 40px for the run form's "Run audit"
  button-primary-hover:
    backgroundColor: "{colors.agent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line-strong}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
  button-secondary-hover:
    borderColor: "{colors.text}"
  button-ghost:
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.control}"
  button-ghost-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.text}"
  field:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line-control}"
    rounded: "{rounded.control}"
    height: 40px
  field-focus:
    borderColor: "{colors.text}"
  table:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.none}"
  menu:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.panel}"
---

# SEOmator audit

## Overview

**Creative North Star:** *It told me exactly what to fix first.* A zero-chroma
measurement console (the seomator.com v3 "clean console, living agent" system,
applied to a working tool) that opens on a plain score and goes straight into
one queue of fixes, ranked by score points the engine can prove, with no fix
singled out above it; colour marks only what is wrong, what got better, and
where the agent is pointing.

**Product context:** `@seomator/seo-audit`, a local SEO audit engine (425 rules,
20 weighted categories). Readers are SEO practitioners, technical marketers and
developers deciding what to fix first. Peers: Ahrefs and Semrush Site Audit,
Lighthouse/PageSpeed Insights, Screaming Frog and other desktop audit crawlers.
Every one of them ranks by severity tier and paints health as a red-to-green
gauge; SEOmator can do what they can't, because its score is a linear weighted
average with recorded caps.

**Mode per surface:**
- History and the run form: Operate.
- The audit detail page and the HTML report: Read, built to be acted on.
- Compare and trend: Read.
- No surface is Persuade. The website does the persuading.

**Hosts:** the local dashboard (`seomator serve`) and the Electron app render the
same React code in `ui/`; the single-file HTML report shares `src/design/tokens.ts`
and follows this file in its own markup.

**Reference sites (2026-11-18):** a desktop audit crawler's prioritized-issues
page, ahrefs.com/site-audit, semrush.com/siteaudit, vercel.com/geist. The brand source
is `~/Desktop/github/seomator-website` (`design.md`, `wiki/design/*`,
`.claude/skills/seomator-agent-style`), and the owner's 2026-10-24 SEO-report
design there (mono deltas, states by shape, the agent docked with one sentence,
a 2px flag on the row that matters, "where every number comes from").

**Key characteristics (first five seconds):**
- The report opens on the score: a plain number, a meter with its grade notches, and what the next grade takes.
- One orange agent, one orange button. Nothing else is orange.
- No fix is featured: the queue starts at 01, and its order is the advice.
- Problems are red or amber shapes. Fine is quiet. Green means "better than last time".
- A single table of fixes, already in order, each with what it is worth.

## Colors

**Strategy:** Restrained. Zero-chroma neutrals and one orange `#FE5000`, the
emblem's own colour. Status colours carry meaning and never decoration, and are
never orange.

**Light or dark:** both, following the system setting, with a toggle. The use
scene is a desk during the working day, in the browser or the desktop app beside
a code editor, so neither theme is a costume; light is canonical because the
HTML report is emailed and printed.

**Who may be orange (the whole budget):** the agent emblem; its 2px progress
line while a run is live; the one primary action on a screen ("Run again…", "Run audit"); the agent's sentence, as
`agent-text`. Selection, focus, links, checkboxes and the active filter are ink.

**Colour only where it's wrong:**
- Passing results are an open square in `text-muted`. No green pass chips, no green bars.
- Scores are ink at 80 and above, `warn` from 70 to 79, `fail` under 70. The grade word ("Excellent", "Good", "Fair", "Needs Work", "Poor") is always ink.
- The D-grade orange `#c2410c` is retired. Nothing in the ladder is orange.
- `improved` (green) appears only for change since the previous run: "fixed", "▲5", a score that went up. Regressions use `fail`.
- A change between two audits that are not alike (another scoring model or settings, or crawls of very different size) keeps its number in `text-muted`, with the reason in its tip and to a screen reader.
- No score ring, pie, gauge or donut on any surface.

**Diff colours** (the source viewer only). Red is what a page said before, green
what it says now. They are not a verdict, and never the only sign: a removed row
has `−`, an added row `+`, a changed word a 1px underline, and the side with
nothing there is hatched.

| Token (`color-…`) | Light | Dark | On |
|---|---|---|---|
| diff-removed / -word / -mark | `#FEE2E2` / `#F9B4B4` / `#BE1212` | `#371E1E` / `#7D2C2C` / `#F87171` | the row; the words in it; the underline and the strip |
| diff-added / -word / -mark | `#DCFCE7` / `#98E4B2` / `#167A34` | `#162E26` / `#14604A` / `#34D399` | the same, for what is new |
| diff-hatch | black at 9% | white at 9% | the side with nothing there |
| match / -mark | `#FDE047` / `#A16207` | `#6B5300` / `#EAB308` | a search match; its line in the strip |
| match-current / on-match-current | `#171717` / `#FFFFFF` | `#EDEDED` / `#0A0A0A` | the match the reader is at: ink, not orange |
| code-tag / -attribute / -value | `#1E3A8A` / `#525252` / `#6B21A8` | `#93C5FD` / `#B4B4B4` / `#D8B4FE` | names, attributes and values in HTML |

Text on every one of these grounds is held to AA, and the marks to 3:1, by the
token test. The change the reader is at has an ink bar on its left edge.

**Dark overrides** (same roles, the same orange):

| Token | Light | Dark |
|---|---|---|
| page | `#FAFAFA` | `#0A0A0A` |
| surface | `#FFFFFF` | `#171717` |
| hover | `#F4F4F4` | `#262626` |
| line | `#E5E5E5` | `#262626` |
| line-strong | `#D4D4D4` | `#404040` |
| line-control | `#8A8A8A` | `#707070` |
| text | `#171717` | `#EDEDED` (15.3:1) |
| text-secondary | `#525252` | `#A1A1A1` (6.9:1) |
| text-muted | `#5E5E5E` | `#8F8F8F` (5.5:1, 4.7:1 on a hovered row) |
| fail | `#BE1212` | `#F87171` (6.5:1) |
| warn | `#92400E` | `#FBBF24` (10.7:1) |
| improved | `#167A34` | `#34D399` (9.3:1) |
| agent / agent-hover / on-agent | `#FE5000` / `#E64800` / `#FFFFFF` | same |
| agent-text | `#B83800` | `#FE5000` (5.4:1) |
| strip | `#E5E5E5` | `#262626` |
| chart-1 | `#525252` | `#B4B4B4` (9.6:1) |
| chart-2 | `#8A8A8A` | `#7C7C7C` (4.7:1) |
| chart-3 | `#C4C4C4` | `#4A4A4A` (2.2:1) |

The three chart greys follow the order of a chart's parts and mean nothing. A
fourth part is hatched. The token test holds chart-1 and chart-2 to 3:1.

Dark surfaces keep hierarchy by stepping lightness (page → surface → hover), not
by shadow or glow. Every text pair above clears WCAG AA in both themes; the
contrast test in `src/design/tokens.test.ts` stays the gate.

## Typography

Geist for words, Geist Mono for numbers and for the agent. Both are OFL-1.1,
already bundled with the dashboard and the desktop app
(`@fontsource-variable/geist`, `@fontsource-variable/geist-mono`), and the HTML
report embeds the same two Latin variable files as base64 (about 70 KB) so it
reads in brand type offline. Nothing is fetched at runtime.

**Why Geist for headings and not Degular:** Degular Display is the website's
heading face and the wordmark's, but the website licenses it through an Adobe
Fonts kit that forbids self-hosting. OH no Type Co. sells perpetual Desktop, Web
and App licences ($519 for the family at the default selection), but whether an
App licence covers an npm-distributed dashboard and an emailed HTML file is
unconfirmed, and the HTML report could not carry it either way. One face on all
three hosts beats the brand face on two. Degular stays in the wordmark, which
ships as outlines. Geist is normally an overused display voice; it is justified
here because this is an Operate/Read surface with no marketing moment, and the
largest type on the page is the score, not a slogan.

**Scale:** 11 label · 13 small · 14 body · 16 reading · 20 section and page title ·
40 run phase · 56 score. Levels differ by size, not just weight.
Labels are the only uppercase. Every figure is tabular. Thousands take a
separator (`19,403`).

## Layout

One 1200px container, 12 columns, 24px gutters (16px under 900px). Bands are
separated by a hairline and 40px of space. No stacked rounded cards: a surface
is a table, a field or a menu, never a box around a section.

**The report, top to bottom:**
1. **Head.** The title "Report" (20px), then one mono meta line: URL · date and time · pages · rendered or not · engine version · checks. Right: Export ▾ (HTML, Markdown, JSON, LLM text), ⋯ (copy link, open data folder, then Delete), Run again (the orange). The site's name and Compare are in the menu.
2. **Score**, split 5/6. Left: `82/100`, the grade word and the change, the meter with its grade notches, one sentence on the next grade (while a cap holds, the cap instead: "Holds the score", the fix that lifts it, its reason, the ceiling and the uncapped score), then "Since {date}": page issues resolved (green) and new (red). Right: the score of the last crawls as a line; it is left out with fewer than two audits of the same kind.
3. **Where the points went.** The points list (below). When something stands in the way of crawling or indexing the site, whatever its points, it is listed under the list and over the queue; otherwise nothing is there.
4. **Fix queue** (rank · status · fix, with its category and what we saw on one line under it · pages as a bar of all pages, on a crawl only · trend over the last crawls · points), from 01, with no fix singled out above it. The docked agent (`focused`, 28px) introduces it with its one sentence. Eight rows, then "Show N more". A row opens in place to how to fix it, where most of it is, and "Open the issue: all N pages". Filter: All / Fails / Warnings.
5. **The crawl**, on a crawl: status and indexability, one bar each, and the way to the Overview.
6. **Closed rows**, each with its answer in one sentence: Not measured, Did not run, Advisory, Your own checks, All checks, Where the numbers come from. A row that is asked for by a link opens itself. Not measured gives reasons with counts: needs a crawl, needs a mobile render, does not apply, could not check. All checks has filters and search over every result, grouped by category; tabs and categories count checks, and on a crawl one sentence under the tabs says how many times the fails and warnings occur over all pages. Where the numbers come from says how the score, the points and caps are computed, and the engine and scoring versions.

**An issue** has its own address in an audit. It opens on what it is worth, how
many pages have it and the change; then how to fix it and why; pages with it crawl
by crawl; where it is, by folder and by what it points to; then its pages, with
Export CSV. Next issue follows the queue.

The report has no category menu: the points list and its table are its categories.

**The points list:** a row per category, the one that lost most first: name with the shape
of its worst finding, a bar as long as the points it lost, the points ("−1.4"). The
longest bar has the full length; `fail` when the category has failures, `warn` when it
only warns. Six rows, without the categories that lost nothing, and no sentence that
explains the chart. "Show all 20 categories" puts a table in their place, with the
bars, the weight, the score and the counts. A click on a row filters the queue. Under
430px the bar goes under the name. The HTML report has the same rows, as links to the
category's findings.

**The Overview** opens on "At a glance": a row for each section with its subject, one
bar of its parts, the worst number in it and the change. A section opens on one to
three charts, what is wrong first. The rest are closed rows under "More about …": a
name, the answer in one sentence, a small bar; the whole chart is inside. A chart
whose parts are all the same is a sentence instead. No number is on a screen twice,
and none is left out: what is closed is in the export too.

**No layout shift:** the page's scrollbar always has its track, so the width never changes.
A screen is drawn once its reads are in, or after 0.8 seconds without the last of them;
what comes later takes room that was kept for it.

**Run screen:** the form is one centred column, 820px at most, and fits a laptop window without
scrolling. Before a run, the left side is the form: the agent's sentence (the
toolbar already says "New audit", so the page heading is for screen readers), a
40px URL field and "Run audit" (orange), then one radio group, a line each:
**Whole site**, the default, with what it will do ("up to 10,000 pages, from links
and the sitemap"; it follows the settings), and **This page only**. Below a
hairline, one closed row, **More settings**,
closed at first, which names every change from the default in ink and wraps rather than
cuts them, but for the browser render, named at its own option.
Open, it shows everything under plain titles, and no row opens inside it: **Core Web
Vitals and the rendered page**, which says the time it adds to a crawl of this size
and "(rendered in a browser)" once ticked and then offers mobile parity, interaction and phone layout; **Crawl**
(subdomains, limits, pace, sitemap, hosts); **Categories** (all 20 with their weights, at least
one); **Other** (staging, checking external links again, saving to history, page
timeout). What would do nothing is left out, as Crawl is for one page. The row opens
itself only when a run is sent off with a wrong host in it. What the host cannot do is not mentioned in the form.
A **⋯** in the toolbar, beside the appearance toggle, opens the project's settings file and
the same run as a `seomator audit` command, each flag kept whole when it wraps. A settings
file in use, and what is wrong with it, is named under the address. During a run the
screen has the 8/4 split, the headline becomes the phase ("Auditing
seomator.com"), the agent is `crawling` beside one sentence that updates per
step, a 2px orange line shows pages done, then elapsed time. **Read so far** shows the
pages read by status, and **Found so far** the last three problems, not the last
three events; it says that it is no ranking. The full log keeps every event. The right column is the run's scope and Stop.
Nothing on it moves during a run: each part has its room from the start, a problem is two
lines cut at the end, the address one, and the open log scrolls in a box of its own.
The queue is not ranked live: it appears once, complete, when the run ends.

Under the form, **Run again now**: the last five sites with their score; one click runs
with the settings of the last run. **Run again…** on the report and on Compare opens the
form with that audit's settings first; the dots and the "now" say which is which.

**History:** one ledger table (site · when · score · change · pages · fails ·
warnings) with ink counts and separators. The change is from the audit of the same
kind before it; an audit of one page says "One page". A crawl cut short after one page does not: what
was asked for makes the kind, not how many pages came. A **Site** menu in its header lists every
site with its latest score and change. Picking a site narrows the table and
opens that site's trend: crawls and one-page audits are two lines, on a scale that
covers the scores, and each point is a link. A line needs two audits of one kind and leaves
out a crawl that read too little of the site, as the report's own line does. Beside the menu, Audits / Sites: Sites is
the same table with a row for each site, its last score, change and trend. Audits is
the default. Under 640px a row has two lines, with every number in it. No row of site cards above the table (owner,
2026-11-18: "i dont like the website list on top"), and no green or red count
columns.

**Compare:** what got worse comes first. The two scores and one line of counts,
then the issues that moved, resolved to the left and new to the right of one line, which
are the only numbers of a row: what else is to know is said in words, and the row opens to
every number;
the points by category; the pages as one bar (same, changed, new), with those not
found again beside it. Then closed rows with their answer: checks that changed, pages
that changed, site findings, robots.txt, sitemaps. A click on an issue goes to its pages. New
and not-crawled URLs are counted, and stand after the pages that changed when they
would crowd them; a link leaves them out. Where the HTML of a page is the same in both
audits and what was read from it is not, one sentence at the top says that the measurement
changed, a closed row names what, and a number that is all of that kind is neither green
nor red. Pages where it is not known are counted apart. **The audit before** is the last completed
audit of the same kind, crawl or one page. A pair of two kinds can be chosen; its
changes are `text-muted` and it says why.

**The page list** takes the window's width, not the container's: its columns are
the content. When the chosen columns do not fit, the table scrolls inside a box
and its URL column stays. The title of a page stands under its address, muted. Above
the table one bar shows the pages by status, search results or depth, and a part of it
filters the list. The filters are one row, with the pager and its count at the right.

**All links, All files and Duplicate groups** have the same build: a bar of what the
list is made of, whose parts are its filters, then one row of filters with the search,
then the table and its pager. All links can be read link by link, by the URL they lead
to or by their text; a number in one opens the links it counts. All files has a row for
each image, script and stylesheet, with what it answers and its size, and opens to the
pages that use it. A list that is no whole of parts has no bar.

**URLs in a list** are one line, spelled with their letters (`/çanta`, not
`/%C3%A7anta`), without the host unless the list has several. One that is too long
is cut where it is like its neighbours, so what tells the rows apart stays, and two
rows never read the same: where no cut that short tells two apart, they are whole,
over several lines. The page list writes them all out on request. The whole address
is a tip on hover and on focus, and is what is copied. A character that cannot be seen or that turns the text around
stays its escape.

**Every screen of an audit**, a comparison too, has the audit's menu at its left,
208px: the site and the audit's time, which open the list of its audits; Report and
Overview; All pages, All links, All files, By folder and Duplicate groups; Issue
history and Compare. A count stands at the right of a name when the audit holds it. The
sections of the Overview stand under it while it is open. The menu lists screens, never
categories. The app bar above keeps History and New audit. Under 900px the menu is one
row, "<site> <screen>", that opens the same list; Esc and a choice close it. The screen
starts with its title and the audit it is of, with **Export CSV** at the right when the
screen is one table. A pager stands above and below its table. An empty list says why inside the
table's own box, with the way out of it. A pager of more than two pages has a field for
the number of a page; Enter, Tab and a phone's "Done" go there. It is one line at any
width: with little room its two buttons have arrows for words.

**The page panel:** one page of an audit, over the list it was opened from. It
comes from the right, below the toolbar, as wide as the window less 400px
(760px to 1120px), with a `line-strong` edge and the shadow of things that float.
There is no scrim: the list stays readable, scrolls, and a click on another row
changes the page. Tab goes over what is wholly under the panel: a control with the
focus is always in view. Header: title, then one mono line (URL · status · indexability ·
audited when); right: place in the list, previous, Next page, Copy link, expand,
close. Under it, a 204px list of sections with their counts, and the section.
Expanded, it covers the window, "← Pages" stands at its left, and the choice is
remembered. It opens in 240ms on the enter curve. Esc closes and gives focus back
to the row; page, section and filters are in the address. A count nobody took is
left out, never 0. The numbers are advisory-free; advisory is said beside them.
A page only one of the two audits has is "New in this audit" or "Not in this
audit": there is nothing to compare, so no changes are counted.
**Structured data** is an item each, open when something is wrong with it: a row for
each property, nested ones indented; what is missing is named with its shape and what
needs it; what is only advised is `○` and not counted; the item as written is one click
away.

**The HTML report** has the report's order and its chart parts, no sidebar badges, and
no green for a pass. It is closed by category; printing opens everything.

**While a run is live** its segment in the toolbar reads "Running 23 of 60 found" with an
orange dot, on every screen. The bar is measured against the pages found so far, which
can move it back; the page limit counts only once more than that are found ("23 of 50 (limit)"). A crawl shows no category scores until it is scored:
they would be the first page's.

**Place and focus:** Back returns to the scroll position, the open rows and the
control that was left. A new screen starts at its top with focus on its heading.
Long tables keep their header under the toolbar from 920px up.

**Focus** is one 2px accent ring, 2px off the control, on everything the keyboard
reaches. An address in a list has it around the row's link.

**An audit without a page** (stopped before the first) says so in place of the score
and the queue. It gets a dash for a score everywhere, never 0 and never a grade.

**Under 768px** the page panel is the whole screen and a modal dialog: the list
behind it is out of reach, and its sections run sideways under the header. Its
link lists are stacked, status first, with their filters behind one button. The
line under the title wraps between its parts, never through one.

**Under 900px:** the score, then since-last-run, the points list, then the queue as one block per fix (rank,
status and points on the first line; fix and what we saw under it). Other
tables scroll inside their own box. The list of all pages has a
block per page instead, its address first and each number with its name. Grid children set `min-width: 0`, so long URLs and selectors wrap
instead of pushing the page wide.

## Elevation & Depth

Flat. Depth comes from the surface step (page → surface) and hairlines. Menus,
dialogs and the page panel, the only things that float, take `0 8px 24px rgba(0,0,0,.08)` in light
and nothing but the surface step in dark. No glow, no zero-offset halos, no
frosted panels.

## Shapes

0 for tables, rows, bands and bars; 4px for controls; 6px is the cap, for
menus, dialogs and popovers. No pills, including the grade word, which is plain
text. The emblem keeps its own squircle and is never redrawn. An item with an
accent line on its left has square left corners: the line is straight, end to end.

**Status shapes** (10px SVG, colour only on the shape, always beside its word):
fails ■ filled square · warning ◧ half-filled square · passes □ open square ·
not measured ⬚ dashed square · advisory ○ open circle.

## Components

- **Buttons.** Primary (orange, white label, as seomator.com), secondary (surface, `line-strong`), ghost (text only). 32px tall; 40px in the run form. A hover deepens the control's own colour and never switches hue; focus is a 2px ink ring at 2px offset; disabled is 45% opacity with a not-allowed cursor and is used only while a run is in flight or a submit is impossible.
- **Field.** 40px, surface, `line-control`; focus turns the border ink and adds a 3px `text`/12% halo. Labels sit above in the label style.
- **Segmented control.** A `hover` track with the active segment on surface (dark: `line-strong`), for History/New audit and the queue filters.
- **Export and ⋯ menus.** 6px panels, 4px items; Delete is last, after a divider, in `fail`, and confirms before it acts.
- **Fix-queue row.** Hover is `hover`; an open row loses its line and shows how to fix it on `page` below it. The whole evidence (what we saw, Full check result, Copy for a developer, why it matters, rule id · category · points) is on the issue.
- **Empty, loading and error states.** History empty: the house illustration (`ui/assets/audit-history-empty-*.webp`) with the agent `idle`. Zero fixes: the queue keeps its heading, the agent says "Nothing to fix in what we measured." and the table is left out; the not-measured count stays in the score band. A failed load says what failed and offers a retry; a stale dashboard token asks for a reload.

**Charts** are bars, stacked rows, columns and lines, drawn in SVG and CSS without a
library (`ui/components/charts`). Still no ring, pie, gauge or donut,
and no chart library.
- *Distribution:* the parts of one whole in one bar, 20px, what is wrong at the right end, a 2px gap between parts, the key with every number under it.
- *Ranges, ranking, coverage:* a row each: name, bar, number, share, change on one line; under 640px the bar goes under the name. A coverage bar has a track; the part without it is hatched when a check calls that wrong.
- *Stacked rows:* one row for each depth, on one scale.
- *Line:* the score over time, 2px ink, only audits of the same kind, broken at a new scoring model, whose dashed line says "model 12".
- *Columns:* one number crawl by crawl, the last one stronger.
- *Two directions:* resolved to the left in green, new to the right in red.

The points list and the line are one Tab stop each; the arrow keys go through their
parts. Every number is written, every part leads to the list it was counted from, and
a part under 3px is drawn at 3px. A chart is a table or a list to a screen reader. None
is "None in this audit."; not measured is a dashed box, a dash and what would measure
it.

## The agent in the product

The agent is the logo emblem, drawn from the shipped SVG with its own eyes,
never enlarged. It has no mouth or limbs in the product. It is still by default.

| State | Where | Motion |
|---|---|---|
| `idle` | header, empty states | none |
| `crawling` | the run screen while a run is live | lean plus a 1.6s scan loop, the only loop, and only while the run runs |
| `focused` | docked over the fix queue | a resting pose |
| `alert` | once, when a run ends with failures | 260ms, once |
| `delighted` | once, when the score went up since the last run | 420ms hop, once |

**What it says:** one sentence, in Geist Mono and `agent-text`, written from the
data, never a slogan, never a claim the numbers don't support. Examples:
- "Work from the top. The first five return 2.4 of the 8.8 points this page is missing."
- "Lift the score cap first. Nothing in this queue moves the score until it is gone." (capped)
- "Reading /pricing. 12 of 40 pages done." (run)

`delighted` never means "published" or "done for you": the user fixes things.

## The numbers (the contract behind R2)

- **Points** for a fix = what the overall score gains if that check passes, from the weights that make the score: `(100 − result score) × rule weight ÷ Σ scored rule weights in its category × category weight ÷ 100`.
- Points add up. The 47 fixes on the 2026-11-18 seomator.com audit sum to 8.77, and 91.24 + 8.77 = 100.01. Show one decimal, say "tied" when two match, and never present points as traffic.
- **Ranking** is one queue by points, failures and warnings together, then rule weight, then rule id. A widespread heavy warning can outrank a narrow failure; the status shape still says which is which.
- **Caps.** While a cap holds, the score band names it and the fix that lifts it, worth the gap between the ceiling and the uncapped average (`score-caps.ts` records both). Every other fix shows "+N once the cap is lifted".
- **Not measured and advisory** count for nothing and say so. The exact score (91.24) is shown in "Where the numbers come from"; everywhere else the score is the integer.
- **Crawls:** points use the same arithmetic on the aggregated result, and the Pages column ("214 / 300") appears before Points.

## Do's and Don'ts

- **Do** open every report on the score, then where its points went, then the queue from 01, on every host. No fix is featured above the queue.
- **Do** compute every number on a report from the stored result, and show where it came from.
- **Do** pair every status colour with its shape and its word.
- **Do** keep the orange to the budget above. Count it: one primary per screen.
- **Do** design the zero-fix, capped, not-rendered and crawl variants of the report, not only the happy path.
- **Don't** add a score ring, gauge, donut or traffic-light grade.
- **Don't** paint passes green, or use green for anything but improvement.
- **Don't** add tiles: 20 equal category boxes is content of unequal weight in equal boxes. The points list and its table carry the categories.
- **Don't** put a card in a card, a coloured edge on a card or a block, pills, or a kicker label above a heading.
- **Don't** fetch fonts or assets at runtime, and don't hand-write a hex in `ui/`.

## Motion

- **Approach:** minimal-functional, plus the agent.
- **Easing:** enter `cubic-bezier(.23,1,.32,1)`; move `cubic-bezier(.77,0,.175,1)`; exit the enter curve.
- **Duration:** micro 100–150ms (hover, press) · short 240–280ms (state entries, row open) · medium 420ms (the hop) · the scan loops at 1.6s while a run is live.
- **Progress** animates `transform: scaleX`, never width. No spinners anywhere.
- **The one authored moment:** a run ending. The progress line completes, the agent turns `alert` or `delighted` once, the phase headline gives way to the report, which opens on its score, and the orange moves to "Run again".
- **Reduced motion:** every state shows its resting pose; nothing loops.

## Implementation notes

- **Tokens** (`src/design/tokens.ts`): `color-ink` / `color-ink-bg` are the verdict colour for 80 and above; `color-agent-text`, `color-strip` and `color-border-strong` were added; `color-orange` is gone. The terminal keys its colours on the grade (`banner.ts`), not on the visual token, and keeps green for good.
- **Points** come from `src/rules/points.ts` (`attachPoints` for summaries, `pointsByRule` for any result shape). The wording around them (fix headline, points format, cap headlines, the agent's sentence) lives once in `src/reporters/fix-brief.ts`, shared by `ui/` and the HTML report.
- **Report fonts** are inlined at build time: `tsup.config.ts` for the CLI and library, `scripts/vite-plugin-inline-assets.mjs` for the Electron main process and Vitest (Vite leaves `?inline` fonts as files in those builds). A test asserts both faces arrive as data URLs.
- **Radius** is clamped in `ui/styles/tailwind.css` (`--radius-lg` through `--radius-3xl` are 6px), so older `rounded-xl` utilities follow the cap.

## Decisions Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-11-18 | Initial design system created ("The Fix Brief") | /design-consultation. Memorable thing: "It told me exactly what to fix first." Research: a desktop audit crawler, Ahrefs, Semrush, Vercel Geist (PageSpeed Insights refused the headless browser). Outside voices: Codex ("The Fix Brief") and a Claude subagent ("One-Bit Bench"), both completed |
| 2026-11-18 | ~~R1: the first fix owns the headline~~ → reversed: the report opens on the score, and the queue starts at 01 | Owner, on a real audit: "dont feature a fix on report beginning". One fix set at 40px read as the only thing to do, and it repeated row 01 of the queue under it. The queue's order still says what to fix first; the agent's sentence moved over the queue and speaks about it as a whole |
| 2026-11-18 | R2: one queue ranked by score points, across fail/warn, with points shown | The score is linear with recorded caps, so points are exact (verified: gains sum to the missing 8.77). Codex argued against showing points; kept, labelled as score points, never traffic |
| 2026-11-18 | R3: colour only where it's wrong, no gauge; green only for improvement; D-grade orange retired | Today 20 green bars and 279 green passes are the loudest thing on a report |
| 2026-11-18 | R4: the weight-proportional points strip replaces the category tiles and the report sidebar | Subagent's idea, owner's pick; table fallback and aria labels required |
| 2026-11-18 | Geist headings; Degular only in the wordmark | Adobe kit can't self-host; OH no App licence terms for npm + HTML unconfirmed; the emailed report must match the app |
| 2026-11-18 | ~~Ink on orange (6.0:1)~~ → white on orange, as the website (3.3:1) | Owner, after seeing it: "the button text should be white color". AA for large text only; `BRAND_PAIRS` in tokens.ts holds it to a 3:1 floor |
| 2026-11-18 | Not adopted: Departure Mono as the agent's voice; ranking live during a run | The website's agent speaks Geist Mono; rows re-sorting mid-run fight "told me exactly" |
| 2026-11-18 | Implemented on `feat/fix-brief-design` | Owner: "okay i like it apply the design and ux changes into project" |
| 2026-11-18 | Caps handled in the UI, not by mapping caps to rules | A cap is a condition (an empty page needs a title *and* content), so points stay on the uncapped average and the score band names the cap and what lifts it |
| 2026-11-18 | History: the site cards above the table became a Site menu in its header | Owner: "i dont like the website list on top"; the cards pushed the audits down and gave every site equal weight |
| 2026-12-05 | Run form: the two common choices first, the rest in closed rows that show their values | Owner: "make it more compact it requires lots of scroll". Every option in the open measured 1,411px against about 720px of window at 1190×770; now 446px, and 624px in the desktop app with render and crawl on. A closed row prints its values and "This run" lists every choice, so nothing chosen is out of sight. Replaces "an option that needs another stays visible and disabled" |
| 2026-12-05 | A change of scoring model is marked, not smoothed over: the trend line breaks under a dashed `text-muted` rule naming both models, with one sentence under the chart; the compare page shows the warning shape with "Different scoring models" and both versions, and its deltas go `text-muted`; the History Site menu, which has no colour to mute, says "scoring model changed" in place of ▲ or ▼ | A new model moves every score without the site changing; one unbroken line, or a green ▲, reads that as the site getting better. Warn, not fail: nothing is wrong, the two numbers just do not compare |
| 2026-11-18 | Advisory findings stay out of the fix queue | They score nothing yet, so they cannot be what to fix first; they are counted with the measurement gaps and remain in All checks |
| 2026-12-26 | Fields and checkboxes get their own border, `line-control`, at 3:1 or more against page and surface in both themes; buttons keep `line-strong` | Usability audit: the run form's checkboxes were 1.5:1. A button is known by its label; an empty field or box only by its edge (WCAG 1.4.11). A token test holds the ratio |
| 2026-12-26 | Compare puts issues and regressions before the page list, and leaves out new URLs when there are many | Usability audit: 681 new URLs, there only because the page limit had been raised, stood before the first regression |
| 2026-12-26 | One page of an audit is a panel from the right, not a screen of its own; it can be expanded to the window | Owner picked it from three drawings. Four screens (page, stored HTML, page diff, compared page) each lost the list; the panel keeps it, and Next page goes through it. No scrim, against the drawing: the list beside it stays in use |
| 2026-12-26 | The toolbar is solid, not blurred | "No frosted panels" already said so; what scrolled under it showed as smears |
| 2026-12-26 | Two versions of a page are red and green rows with stronger words, and `−`/`+` on every changed row; the old view was grey | Owner: the grey diff could not be read. An exception to "green only for change since the previous run" in form, not in meaning: it is a change since another audit |
| 2026-12-28 | Run form: the whole site by default, as a choice under the address; the settings of a crawl and of a render move into closed rows | Owner: somebody who typed a domain got one page and could take it for the site; and the open settings "look cluttered". With a crawl and a render on, the form was 1,095px high; it now fits 800px at 1280 wide |
| 2026-12-28 | Run form: one closed row, More settings, holds every setting that is not needed each time, Core Web Vitals too, under plain titles; the "This run" list is gone, and so is the line about what the host cannot do | Owner: the settings take less room under one row, a row that opens inside another makes no sense, and one that says "nothing to add in this app" has no reason to be there. The closed row names what was changed, so nothing chosen is out of sight |
| 2026-12-31 | The screens of an audit are a menu at the left, one row under 900px, in place of a bar of tabs | Owner: simplicity and charts. Nine screens and eleven sections do not fit a bar; its tabs already took two rows on a phone. It lists screens, never categories, so R4 stands |
| 2026-12-31 | The report: score with its trend, where the points went, the queue, the crawl, then closed rows that say their answer | Owner: simplicity and charts. The strip stood under the whole queue, and most of a long page answered questions few readers ask. Every number stays, one click away |
| 2026-12-31 | The points strip is 84px and starts at the share every category kept, in words beside it | On a good site the lost points were a few pixels of 168. The areas keep their proportion; a cut scale that is not said would mislead |
| 2027-01-01 | The points list replaces the points strip: a bar per category, the costliest first, six rows, the rest in a table | Owner: the strip looked cluttered. Its widths were weights and its heights shares, so a category that lost 0.6 points looked worse than one that lost 1.4, and narrow columns had no name |
| 2027-01-01 | A folder names its two checks on one line each; on a phone a page of the list is a block with the name of each number | Owner: rows of 250px could not be compared. On a phone the address scrolled out of sight |
| 2026-12-31 | Charts of our own in SVG and CSS, with three greys; a ring, gauge or donut stays forbidden | Owner: simplicity and charts. The bars were 6px under a name and read as a table. Grey is a count, red and amber only what a check calls wrong |
| 2026-12-31 | History: the change since the audit of the same kind, and a Sites view in place of the table on request | Scores from 93 to 99 cannot be told apart as bars. The list of sites does not come back above the table (owner, 2026-11-18) |
| 2026-12-31 | Compare opens on charts, and picks the audit before of the same kind | It was words only, and held a crawl of a whole site against an audit of one page |
