# SEOmator Audit Skill for Claude Code

A Claude Code skill for running comprehensive SEO audits and providing actionable recommendations.

## What This Skill Does

When you ask Claude about a site's SEO, this skill:

1. **Looks for a stored audit** that answers the question, and runs the SEOmator CLI when there is none
2. **Reads what it needs**: one page, one issue on every page, broken links, or the whole report
3. **Evaluates findings** by severity and category
4. **Provides recommendations** with specific fixes
5. **Orders the fixes** by the score points each one returns

## Capabilities

- **425 SEO Rules** across 20 categories
- **Core Web Vitals** measurement (LCP, CLS, FCP, TTFB, INP)
- **Multi-page crawling** for site-wide audits
- **Actionable fixes** for every issue found
- **What changed** between two audits, page by page: titles, status codes, issues, page text

## Categories Analyzed

| Category | Weight | What It Checks |
|----------|--------|----------------|
| Core | 11% | Essential SEO: meta tags, canonical, H1, indexing directives, title uniqueness |
| Performance | 10% | Core Web Vitals, compression, caching, minification, and performance optimization |
| Links | 8% | Analyzes internal and external links, anchor text, broken links, and link quality |
| Images | 8% | Checks alt attributes, dimensions, lazy loading, formats, and optimization |
| Security | 8% | Validates HTTPS, security headers, mixed content, and SSL configuration |
| Technical SEO | 7% | Validates robots.txt, sitemap, SSL, status codes, and other technical aspects |
| Accessibility | 7% | Checks for WCAG compliance, screen reader support, and keyboard navigation |
| Crawlability | 5% | Validates sitemap, pagination, indexability signals, and crawl configuration |
| Structured Data | 5% | Checks for valid JSON-LD, Schema.org markup, and rich snippets |
| Content | 5% | Analyzes text quality, readability, duplicate content, and heading structure |
| JavaScript Rendering | 5% | Checks JS-rendered content, SSR detection, and raw vs rendered DOM consistency |
| Social | 3% | Validates Open Graph, Twitter Cards, and social sharing metadata |
| E-E-A-T | 3% | Experience, Expertise, Authority, Trust signals for content quality |
| URL Structure | 3% | Analyzes URL formatting, length, parameters, session IDs, and slug quality |
| Redirects | 3% | Validates redirect types, chains, loops, meta refresh, and JS redirects |
| Mobile | 2% | Mobile-friendliness: font size, viewport, horizontal scroll, and interstitials |
| Internationalization | 2% | Language declarations, hreflang validation, and multi-region support |
| HTML Validation | 2% | Validates HTML structure: DOCTYPE, charset, head integrity, and document size |
| AI/GEO Readiness | 2% | Generative Engine Optimization: semantic HTML, content structure, AI bot access |
| Legal Compliance | 1% | Privacy policy and legal compliance signals: cookie consent |

## Example Prompts

```
"Run an SEO audit on https://example.com"
"Audit https://mysite.com and tell me what to fix first"
"Check the SEO health of https://example.com with a 20-page crawl"
"What SEO issues does https://example.com have?"
"Is anything wrong with https://example.com/pricing?"
"What changed on example.com since the last audit?"
```

## Installation

Install the CLI, then the skill that matches it:

```bash
npm install -g @seomator/seo-audit
seomator skill install             # every project: ~/.claude/skills/seo-audit
seomator skill install --project   # or only this one: ./.claude/skills/seo-audit
```

Then start a new agent session. Browser checks (`--render`) use an installed Chrome,
Chromium or Edge; without one, run `npx playwright install chromium`.

## Output

Claude will provide:

- **Overall Score** (0-100)
- **Category Breakdown** with individual scores
- **Priority Fixes** sorted by impact
- **Specific Instructions** for each issue

## Links

- **npm**: https://www.npmjs.com/package/@seomator/seo-audit
- **Downloads and updates**: https://downloads.seomator.com/index.html
- **Web UI**: https://seomator.com/free-seo-audit-tool
