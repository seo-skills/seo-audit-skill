/**
 * The HTML report's CSS. Colours come from `src/design/tokens.ts`.
 */
import { toCss as tokensToCss } from '../../design/tokens.js';
import { REPORT_FONT_FACES } from '../../design/fonts.js';

/**
 * Generate the HTML CSS styles - complete redesign
 */
export function generateStyles(): string {
  return `
    /* ========================================
       Design tokens — generated, not written here
       ========================================
       These used to be declared inline, and the copy in the dashboard had
       already drifted: this file painted pure black (#000000) for the dark
       background where the app painted zinc (#09090b), and the two disagreed
       on every raised surface. One source now: src/design/tokens.ts. */
${tokensToCss()}
${REPORT_FONT_FACES}

    /* ========================================
       Base Styles
       ======================================== */
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    html {
      scroll-behavior: smooth;
      scroll-padding-top: calc(var(--header-height) + 20px);
    }

    body {
      font-family: var(--font-sans);
      background: var(--color-bg);
      color: var(--color-text);
      line-height: 1.6;
      font-size: 14px;
      min-height: 100vh;
    }

    /* ========================================
       Fixed Header
       ======================================== */
    .header {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: var(--header-height);
      background: var(--color-bg-elevated);
      border-bottom: 1px solid var(--color-border);
      z-index: 100;
      display: flex;
      align-items: center;
      padding: 0 24px;
      gap: 24px;
      box-shadow: var(--shadow-sm);
    }

    .header-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 600;
      font-size: 16px;
      color: var(--color-text);
      text-decoration: none;
      flex-shrink: 0;
    }

    /* The wordmark is ~5:1, so it is sized by height and lets width follow.
       Its lettering inherits colour from here and flips with the theme. */
    .header-logo {
      display: block;
      color: var(--color-text);
    }

    .header-logo svg {
      display: block;
      height: 22px;
      width: auto;
    }

    .header-brand-divider {
      width: 1px;
      height: 20px;
      background: var(--color-border);
      flex-shrink: 0;
    }

    .header-brand-product {
      white-space: nowrap;
    }

    .header-brand-tag {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--color-accent);
      background: var(--color-accent-light);
      padding: 3px 8px;
      border-radius: var(--radius-full);
      white-space: nowrap;
    }

    /* Icons elsewhere in the header keep the original square sizing. */
    .header-meta-item svg {
      width: 14px;
      height: 14px;
    }

    .header-url {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      background: var(--color-bg);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--color-text-secondary);
      max-width: 400px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .header-url a {
      color: inherit;
      text-decoration: none;
    }

    .header-url a:hover {
      color: var(--color-accent);
    }

    .header-meta {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-left: auto;
      font-size: 12px;
      color: var(--color-text-muted);
    }

    .header-meta-item {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .theme-toggle {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-bg);
      cursor: pointer;
      color: var(--color-text-secondary);
      transition: all 0.2s;
    }

    .theme-toggle:hover {
      background: var(--color-bg-hover);
      color: var(--color-text);
    }

    .theme-toggle svg {
      width: 18px;
      height: 18px;
    }

    .theme-toggle .icon-moon { display: block; }
    .theme-toggle .icon-sun { display: none; }
    [data-theme="dark"] .theme-toggle .icon-moon { display: none; }
    [data-theme="dark"] .theme-toggle .icon-sun { display: block; }

    /* ========================================
       Sidebar Navigation
       ======================================== */
    .sidebar {
      position: fixed;
      top: var(--header-height);
      left: 0;
      bottom: 0;
      width: var(--sidebar-width);
      background: var(--color-bg-elevated);
      border-right: 1px solid var(--color-border);
      overflow-y: auto;
      padding: 16px 0;
      z-index: 50;
    }

    .sidebar-section {
      padding: 0 12px;
      margin-bottom: 24px;
    }

    .sidebar-title {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--color-text-muted);
      padding: 8px 12px;
      margin-bottom: 4px;
    }

    .sidebar-nav {
      list-style: none;
    }

    .sidebar-link {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: var(--radius-md);
      color: var(--color-text-secondary);
      text-decoration: none;
      font-size: 13px;
      font-weight: 500;
      transition: all 0.15s;
      cursor: pointer;
    }

    .sidebar-link:hover {
      background: var(--color-bg-hover);
      color: var(--color-text);
    }

    .sidebar-link.active {
      background: var(--color-accent);
      color: white;
    }

    .sidebar-link-icon {
      width: 18px;
      height: 18px;
      flex-shrink: 0;
      opacity: 0.7;
    }

    .sidebar-link-count {
      margin-left: auto;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: var(--radius-full);
      background: var(--color-bg);
    }

    .sidebar-link-count.fail {
      background: var(--color-fail-bg);
      color: var(--color-fail);
    }

    .sidebar-link-count.warn {
      background: var(--color-warn-bg);
      color: var(--color-warn);
    }

    .sidebar-link-count.pass {
      background: var(--color-pass-bg);
      color: var(--color-pass);
    }

    /* Checks that need no action, folded out of the way */
    .quiet-rules {
      margin-top: 8px;
      border-top: 1px solid var(--color-border);
    }

    .quiet-rules summary {
      cursor: pointer;
      padding: 7px 4px;
      font-size: 13px;
      font-weight: 500;
      color: var(--color-text-muted);
      list-style: none;
    }

    .quiet-rules summary::marker,
    .quiet-rules summary::-webkit-details-marker { display: none; }

    .quiet-rules summary::before {
      content: '▶';
      font-size: 9px;
      margin-right: 8px;
      display: inline-block;
    }

    .quiet-rules[open] summary::before { content: '▼'; }

    .quiet-rules summary:hover { color: var(--color-text); }

    .quiet-rules summary:focus-visible {
      outline: 2px solid var(--color-accent);
      outline-offset: 2px;
      border-radius: var(--radius-sm);
    }

    /* Pages covered, when the results are aggregated and cannot be filtered */
    .pages-covered summary {
      font-size: 12px;
      font-weight: 600;
      color: var(--color-text);
      cursor: pointer;
      padding: 8px 12px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-bg);
      list-style: none;
    }

    .pages-covered summary::marker,
    .pages-covered summary::-webkit-details-marker { display: none; }

    .pages-covered summary::before {
      content: '▶';
      font-size: 9px;
      color: var(--color-text-muted);
      margin-right: 8px;
      display: inline-block;
    }

    .pages-covered[open] summary::before { content: '▼'; }

    .pages-covered ul {
      list-style: none;
      margin: 6px 0 0;
      padding: 0 0 0 12px;
    }

    .pages-covered li { margin: 0; }

    .pages-covered a {
      display: block;
      padding: 5px 0;
      font-size: 12px;
      color: var(--color-text-muted);
      text-decoration: none;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .pages-covered a:hover { color: var(--color-accent); }

    /* URL Filter in sidebar */
    .url-filter {
      padding: 0 12px;
      margin-bottom: 16px;
    }

    .url-filter-label {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--color-text-muted);
      padding: 8px 12px;
      margin-bottom: 8px;
      display: block;
    }

    .url-filter-select {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-bg);
      color: var(--color-text);
      font-size: 12px;
      font-family: var(--font-mono);
      cursor: pointer;
      appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='%2364748b' viewBox='0 0 16 16'%3E%3Cpath d='M8 11L3 6h10l-5 5z'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 12px center;
    }

    .url-filter-select:focus {
      outline: none;
      border-color: var(--color-accent);
      box-shadow: 0 0 0 3px var(--color-accent-light);
    }

    /* ========================================
       Main Content Area
       ======================================== */
    .main {
      margin-left: var(--sidebar-width);
      margin-top: var(--header-height);
      min-height: calc(100vh - var(--header-height));
      padding: 24px;
    }

    .content {
      max-width: var(--content-max-width);
      margin: 0 auto;
    }

    /* ========================================
       Score Overview Card
       ======================================== */
    .score-overview {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 24px 32px;
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      padding: 24px;
      margin-bottom: 24px;
      box-shadow: var(--shadow-sm);
    }

    .score-overview > .score-details {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 16px;
    }

    .score-overview > .score-details > .category-progress-section {
      grid-column: 1 / -1;
    }






    .score-value {
      font-size: 36px;
      font-weight: 700;
      line-height: 1;
      font-family: var(--font-mono);
    }

    .score-label {
      font-size: 12px;
      color: var(--color-text-muted);
      margin-top: 4px;
    }

    .score-status {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px;
      border-radius: var(--radius-full);
      font-size: 13px;
      font-weight: 600;
      width: fit-content;
    }

    .score-status.pass {
      background: var(--color-pass-bg);
      color: var(--color-pass);
    }

    .score-status.fail {
      background: var(--color-fail-bg);
      color: var(--color-fail);
    }






    .score-cap,
    .score-coverage {
      font-size: 13px;
      color: var(--color-text-secondary);
    }

    .score-coverage {
      margin: 0;
    }

    .score-cap ul {
      margin: 4px 0 0;
      padding-left: 18px;
    }

    /* ========================================
       Category Progress Bars
       ======================================== */
    .category-progress-section {
      margin-top: 20px;
      padding-top: 20px;
      border-top: 1px solid var(--color-border);
    }

    .category-progress-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--color-text-muted);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 12px;
    }

    .category-progress-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: 10px;
    }

    .category-progress-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px 12px;
      background: var(--color-bg);
      border-radius: var(--radius-md);
      cursor: pointer;
      transition: background 0.15s;
      text-decoration: none;
      color: inherit;
    }

    .category-progress-item:hover {
      background: var(--color-bg-hover);
    }

    .category-progress-name {
      font-size: 12px;
      font-weight: 500;
      min-width: 100px;
      flex-shrink: 0;
    }

    .category-progress-bar {
      flex: 1;
      height: 6px;
      background: var(--color-border);
      border-radius: var(--radius-full);
      overflow: hidden;
    }

    .category-progress-fill {
      height: 100%;
      border-radius: var(--radius-full);
      transition: width 0.5s ease;
    }

    .category-progress-value {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      min-width: 36px;
      text-align: right;
    }

    /* ========================================
       PAGE SNAPSHOT: metrics, previews, outline
       ======================================== */
    .snapshot-metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
      gap: 1px;
      background: var(--color-border);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 16px;
    }
    .snapshot-metric {
      background: var(--color-bg-elevated);
      padding: 14px 16px;
      text-align: center;
    }
    .snapshot-metric-value {
      display: block;
      font-family: var(--font-mono);
      font-size: 20px;
      font-weight: 600;
      color: var(--color-text);
    }
    .snapshot-metric-label {
      display: block;
      margin-top: 2px;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
    }
    .snapshot-panels {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }
    .snapshot-panel {
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      padding: 16px 18px;
      min-width: 0;
    }
    .snapshot-panel-title {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
      margin: 0 0 12px;
    }
    .snapshot-subtitle {
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-muted);
      margin: 16px 0 6px;
    }
    .snapshot-subtitle:first-of-type { margin-top: 0; }
    .snapshot-missing {
      color: var(--color-warn);
      font-style: italic;
    }

    /* Search result preview */
    .serp-preview { font-family: arial, sans-serif; max-width: 600px; }
    .serp-url { font-size: 12px; color: var(--color-text-secondary); word-break: break-all; }
    .serp-title {
      font-size: 18px;
      line-height: 1.3;
      color: #1a0dab;
      margin: 2px 0 3px;
      overflow-wrap: anywhere;
    }
    [data-theme="dark"] .serp-title { color: #8ab4f8; }
    .serp-description {
      font-size: 13px;
      line-height: 1.5;
      color: var(--color-text-secondary);
      overflow-wrap: anywhere;
    }

    /* Social share card preview */
    .social-card {
      border: 1px solid var(--color-border);
      border-radius: 8px;
      overflow: hidden;
      max-width: 480px;
    }
    .social-card-image {
      display: block;
      width: 100%;
      max-height: 240px;
      object-fit: cover;
      background: var(--color-bg-hover);
    }
    .social-card-body { padding: 10px 12px; }
    .social-card-site {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--color-text-muted);
    }
    .social-card-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--color-text);
      margin: 2px 0;
      overflow-wrap: anywhere;
    }
    .social-card-description {
      font-size: 12px;
      color: var(--color-text-secondary);
      overflow-wrap: anywhere;
    }

    /* Heading outline */
    .heading-outline {
      list-style: none;
      margin: 0;
      padding: 0;
      max-height: 340px;
      overflow-y: auto;
    }
    .heading-outline li {
      display: flex;
      gap: 8px;
      align-items: baseline;
      padding: 3px 0;
      font-size: 13px;
      border-bottom: 1px solid var(--color-border-subtle);
    }
    .heading-outline li:last-child { border-bottom: none; }
    .heading-level {
      flex: none;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 3px;
      background: var(--color-bg-active);
      color: var(--color-text-secondary);
    }
    .heading-level.h1 { background: var(--color-info-bg); color: var(--color-info); }
    .heading-text { color: var(--color-text); overflow-wrap: anywhere; }

    /* ========================================
       Filter Tabs (Fixed below header)
       ======================================== */
    .filter-bar {
      position: sticky;
      top: var(--header-height);
      background: var(--color-bg);
      padding: 16px 0;
      margin-bottom: 16px;
      z-index: 40;
      border-bottom: 1px solid var(--color-border);
    }

    .filter-tabs {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .filter-tab {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 16px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-full);
      background: var(--color-bg-elevated);
      font-size: 13px;
      font-weight: 500;
      color: var(--color-text-secondary);
      cursor: pointer;
      transition: all 0.15s;
    }

    .filter-tab:hover {
      border-color: var(--color-accent);
      color: var(--color-accent);
    }

    .filter-tab.active {
      background: var(--color-accent);
      border-color: var(--color-accent);
      color: white;
    }

    .filter-tab-count {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 6px;
      border-radius: var(--radius-full);
      background: rgba(0, 0, 0, 0.1);
    }

    .filter-tab.active .filter-tab-count {
      background: rgba(255, 255, 255, 0.2);
    }

    /* ========================================
       Issues Summary Table
       ======================================== */
    .issues-summary {
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      overflow: hidden;
      margin-bottom: 24px;
      box-shadow: var(--shadow-sm);
    }

    .issues-summary-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 20px;
      border-bottom: 1px solid var(--color-border);
      background: var(--color-bg);
    }

    .issues-summary-title {
      font-size: 14px;
      font-weight: 600;
    }

    .issues-table {
      width: 100%;
      border-collapse: collapse;
    }

    .issues-table th {
      text-align: left;
      padding: 8px 16px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--color-text-muted);
      background: var(--color-bg);
      border-bottom: 1px solid var(--color-border);
    }

    .issues-table th:first-child {
      padding-left: 20px;
    }

    .issues-table td {
      /* Ten of these decide whether the top ten findings reach the first
         screen: at 14px the tenth row landed at y=980 on a 900px viewport. */
      padding: 8px 16px;
      border-bottom: 1px solid var(--color-border-subtle);
      font-size: 13px;
    }

    .issues-table td:first-child {
      padding-left: 20px;
    }

    .issues-table tr:last-child td {
      border-bottom: none;
    }

    .issues-table tbody tr {
      cursor: pointer;
      transition: background 0.15s;
    }

    .issues-table tbody tr:hover {
      background: var(--color-bg-hover);
    }

    .issues-table tbody tr.hidden {
      display: none;
    }

    .issue-row-name {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .issue-row-icon {
      width: 20px;
      height: 20px;
      border-radius: var(--radius-sm);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 12px;
    }

    .issue-row-icon.fail {
      background: var(--color-fail-bg);
      color: var(--color-fail);
    }

    .issue-row-icon.warn {
      background: var(--color-warn-bg);
      color: var(--color-warn);
    }

    .issue-row-icon.pass {
      background: var(--color-pass-bg);
      color: var(--color-pass);
    }

    .issue-row-text {
      font-weight: 500;
    }

    .issue-row-category {
      font-size: 11px;
      color: var(--color-text-muted);
      margin-top: 2px;
    }

    .issue-row-url {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--color-accent);
      max-width: 200px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .issue-row-severity {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: var(--radius-full);
    }

    .issue-row-severity.fail {
      background: var(--color-fail-bg);
      color: var(--color-fail);
    }

    .issue-row-severity.warn {
      background: var(--color-warn-bg);
      color: var(--color-warn);
    }

    /* ========================================
       Category Sections
       ======================================== */
    .category-section {
      margin-bottom: 32px;
      scroll-margin-top: calc(var(--header-height) + 80px);
    }

    .category-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 20px;
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    }

    .category-title {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .category-name {
      font-size: 16px;
      font-weight: 600;
    }

    .category-score {
      font-family: var(--font-mono);
      font-size: 14px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: var(--radius-full);
    }

    .category-stats {
      display: flex;
      gap: 16px;
      font-size: 12px;
    }

    .category-stat {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .category-stat.fail { color: var(--color-fail); }
    .category-stat.warn { color: var(--color-warn); }
    .category-stat.pass { color: var(--color-pass); }
    /* Muted: a check that took no reading is information, not a problem. */
    .category-stat.not-measured { color: var(--color-text-muted, #6b7280); }

    .category-rules {
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-top: none;
      border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    }

    /* ========================================
       Rule Cards
       ======================================== */
    .rule-card {
      padding: 12px 20px;
      border-bottom: 1px solid var(--color-border-subtle);
      transition: background 0.15s;
    }

    .rule-card:last-child {
      border-bottom: none;
    }

    .rule-card:hover {
      background: var(--color-bg-hover);
    }

    .rule-card.hidden {
      display: none;
    }

    .rule-header {
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }

    .rule-status-icon {
      width: 24px;
      height: 24px;
      border-radius: var(--radius-sm);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 14px;
      font-weight: 700;
    }

    .rule-status-icon.fail {
      background: var(--color-fail-bg);
      color: var(--color-fail);
    }

    .rule-status-icon.warn {
      background: var(--color-warn-bg);
      color: var(--color-warn);
    }

    .rule-status-icon.pass {
      background: var(--color-pass-bg);
      color: var(--color-pass);
    }

    .rule-status-icon.notmeasured {
      background: var(--color-neutral-bg);
      color: var(--color-neutral);
    }

    /* Says "we have no reading" once, so the message below does not have to
       carry that job alone at the same weight as a real finding. */
    .rule-notmeasured-tag {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--color-neutral);
      background: var(--color-neutral-bg);
      padding: 2px 8px;
      border-radius: var(--radius-full);
      margin-bottom: 6px;
    }

    .rule-content {
      flex: 1;
      min-width: 0;
    }

    .rule-title-row {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 4px;
    }

    .rule-title {
      font-size: 14px;
      font-weight: 600;
    }

    .rule-id {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--color-text-muted);
      font-weight: 400;
      overflow-wrap: anywhere;
    }

    .rule-url {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--color-accent);
      background: var(--color-accent-light);
      padding: 2px 8px;
      border-radius: var(--radius-sm);
      text-decoration: none;
      overflow-wrap: anywhere;
    }

    .rule-url:hover {
      text-decoration: underline;
    }

    /* The finding is the only line on the card that changes per audit, so it
       outranks both the rule name above it and the definition below it. */
    .rule-message {
      font-size: 14px;
      line-height: 1.5;
      font-weight: 500;
      color: var(--color-text);
      margin-bottom: 6px;
      /* Findings embed long unbroken URLs; without this they push the card
         past the viewport on narrow screens. */
      overflow-wrap: anywhere;
    }

    /* The rule definition is identical on every audit of every site. It stays
       for reference, below the finding, at a weight that reads as reference. */
    .rule-description {
      font-size: 12px;
      line-height: 1.5;
      color: var(--color-text-muted);
      overflow-wrap: anywhere;
      margin-bottom: 8px;
    }

    .rule-fix > summary {
      cursor: pointer;
      list-style: none;
    }

    .rule-fix > summary::marker,
    .rule-fix > summary::-webkit-details-marker { display: none; }

    .rule-fix {
      margin-top: 8px;
    }

    /* Open, the advice gets its panel; closed, it costs one line. It was 46px
       of every card in a report where cards are 83% of the page. */
    .rule-fix[open] > .rule-fix-text {
      padding: 10px 14px;
      border-left: 3px solid var(--color-info);
      background: var(--color-bg);
      border-radius: 0 var(--radius-md) var(--radius-md) 0;
    }

    .rule-fix-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--color-info);
    }

    .rule-fix[open] > .rule-fix-header {
      margin-bottom: 6px;
    }

    .rule-fix-text {
      font-size: 13px;
      color: var(--color-text-secondary);
      line-height: 1.5;
    }

    /* ========================================
       Collapsible Pages List
       ======================================== */
    .pages-toggle {
      margin-top: 8px;
    }

    .pages-toggle summary {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--color-accent);
      cursor: pointer;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      transition: background 0.15s;
      list-style: none;
    }

    .pages-toggle summary::-webkit-details-marker {
      display: none;
    }

    .pages-toggle summary::before {
      content: '▶';
      font-size: 8px;
      transition: transform 0.2s;
    }

    .pages-toggle[open] summary::before {
      transform: rotate(90deg);
    }

    .pages-toggle summary:hover {
      background: var(--color-accent-light);
    }

    .pages-more {
      font-size: 11px;
      color: var(--color-text-muted);
      align-self: center;
    }

    .pages-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 8px;
      padding: 8px 12px;
      background: var(--color-bg);
      border-radius: var(--radius-md);
      max-height: 200px;
      overflow-y: auto;
    }

    .pages-list a {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--color-accent);
      text-decoration: none;
      padding: 2px 4px;
      border-radius: var(--radius-sm);
      transition: background 0.15s;
    }

    .pages-list a:hover {
      background: var(--color-accent-light);
      text-decoration: underline;
    }

    .pages-inline {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }

    .pages-inline a {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--color-accent);
      background: var(--color-accent-light);
      padding: 2px 8px;
      border-radius: var(--radius-sm);
      text-decoration: none;
    }

    .pages-inline a:hover {
      text-decoration: underline;
    }

    .rule-details {
      margin-top: 12px;
      padding: 12px;
      background: var(--color-bg);
      border-radius: var(--radius-md);
      font-size: 12px;
    }

    .rule-detail-item {
      display: flex;
      gap: 8px;
      padding: 4px 0;
      font-family: var(--font-mono);
    }

    .rule-detail-key {
      color: var(--color-text-muted);
      min-width: 120px;
    }

    .rule-detail-value {
      color: var(--color-text-secondary);
      word-break: break-all;
    }

    /* ========================================
       Footer
       ======================================== */
    .footer {
      text-align: center;
      padding: 32px;
      margin-top: 48px;
      border-top: 1px solid var(--color-border);
      font-size: 12px;
      color: var(--color-text-muted);
    }

    .footer-primary {
      font-weight: 600;
      color: var(--color-text-secondary);
    }

    .footer-secondary {
      margin-top: 6px;
    }

    .footer a {
      color: var(--color-accent);
      text-decoration: none;
    }

    .footer a:hover {
      text-decoration: underline;
    }

    /* ========================================
       Responsive
       ======================================== */
    @media (max-width: 1024px) {
      /* The sidebar used to be display:none here, which left a report that can
         run to 17,000 pixels with no way to reach a category except scrolling.
         It becomes a scrollable strip above the content instead: same links,
         same DOM, no JavaScript. */
      .sidebar {
        position: static;
        width: auto;
        height: auto;
        border-right: none;
        border-bottom: 1px solid var(--color-border);
        overflow: visible;
        padding: 12px 0 0;
        /* The header stays fixed, so a static sidebar starts at y=0 and its
           first rows render behind it. */
        margin-top: var(--header-height);
      }
      .sidebar-section {
        margin-bottom: 12px;
        padding: 0;
      }
      .sidebar-nav {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding: 0 16px 12px;
        scrollbar-width: thin;
      }
      .sidebar-link {
        white-space: nowrap;
        padding: 8px 12px;
        border: 1px solid var(--color-border);
      }
      /* The category glyph earns no room on a phone; the name and its counter
         are what make the link scannable. */
      .sidebar-link-icon {
        display: none;
      }
      .sidebar-title {
        padding: 0 16px 6px;
      }
      /* Filter and page list are full-width controls here, not a rail. */
      .url-filter {
        padding: 0 16px;
      }
      .main {
        /* The sidebar now carries the header offset in normal flow; keeping it
           here too would leave a header-sized gap between the two. */
        margin-left: 0;
        margin-top: 0;
      }
    }

    @media (max-width: 768px) {
      .header {
        padding: 0 16px;
      }
      .header-url {
        display: none;
      }
      /* The wordmark already names the product, so the lockup sheds its
         qualifiers first rather than wrapping the header. */
      .header-brand-divider,
      .header-brand-product,
      .header-brand-tag {
        display: none;
      }
      .score-overview {
        grid-template-columns: 1fr;
        gap: 20px;
      }
      .main {
        padding: 16px;
      }
      .issue-row-url {
        display: none;
      }
      /* Category title and its four counters do not fit side by side on a
         phone, and the row was pushing the whole page into a sideways scroll. */
      .category-header {
        flex-wrap: wrap;
        gap: 8px;
      }
      .category-stats {
        flex-wrap: wrap;
      }
    }

    /* ========================================
       Animations
       ======================================== */
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .category-section {
      animation: fadeIn 0.3s ease forwards;
    }

    .category-section:nth-child(1) { animation-delay: 0.05s; }
    .category-section:nth-child(2) { animation-delay: 0.1s; }
    .category-section:nth-child(3) { animation-delay: 0.15s; }
    .category-section:nth-child(4) { animation-delay: 0.2s; }
    .category-section:nth-child(5) { animation-delay: 0.25s; }

    /* Highlight animation for scroll-to */
    @keyframes highlight {
      0% { background: var(--color-accent-light); }
      100% { background: transparent; }
    }

    .rule-card.highlight {
      animation: highlight 1.5s ease;
    }

    /* ========================================
       The Fix Brief (DESIGN.md): the score is a plain number and leads,
       the fixes follow in points order from 01, status is a shape with its
       word, and colour only marks what is wrong.
       ======================================== */
    .fb-label { font-family: var(--font-mono); font-size: 11px; font-weight: 500; line-height: 16px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--color-text-muted); }
    .issues-summary-header { flex-wrap: wrap; }
    .fb-dock { display: flex; align-items: center; gap: 10px; flex-basis: 100%; margin-top: 10px; }
    .fb-dock svg { width: 28px; height: 28px; flex: none; }
    .fb-say { font-family: var(--font-mono); font-size: 13px; line-height: 18px; color: var(--color-agent-text); }
    .fb-status { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--color-text-secondary); white-space: nowrap; }
    .fb-status svg { width: 10px; height: 10px; flex: none; }
    .issues-table .fb-num { text-align: right; font-family: var(--font-mono); white-space: nowrap; }
    .score-figure .score-value { font-family: var(--font-mono); font-size: 56px; line-height: 56px; font-weight: 500; letter-spacing: -0.03em; }
    .score-figure .score-of { font-family: var(--font-mono); font-size: 18px; color: var(--color-text-muted); margin-left: 4px; }
    .score-figure { min-width: 240px; }
    .score-figure .score-verdict { margin-top: 8px; font-weight: 500; color: var(--color-text); }
    .score-meter { margin-top: 16px; }
    .score-meter-track { position: relative; height: 8px; overflow: hidden; background: repeating-linear-gradient(135deg, var(--color-border-strong) 0 1.5px, transparent 1.5px 5px), var(--color-strip); }
    .score-meter-fill { position: absolute; inset: 0 auto 0 0; }
    .score-meter-tick { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--color-bg-elevated); }
    .score-meter-scale { position: relative; height: 16px; margin-top: 4px; font-family: var(--font-mono); font-size: 10px; line-height: 16px; color: var(--color-text-muted); }
    .score-meter-scale span { position: absolute; }
    .score-next { margin-top: 8px; font-size: 13px; line-height: 18px; color: var(--color-text-secondary); max-width: 32ch; }
    .score-status, .score-status.pass, .score-status.fail { background: none; padding: 0; border-radius: 0; color: var(--color-text-secondary); }
    .score-status.warn { background: none; padding: 0; border-radius: 0; color: var(--color-warn); }
    .score-coverage a { color: inherit; }
    .score-facts { display: grid; grid-template-columns: auto auto; gap: 6px 24px; margin-top: 16px; font-size: 13px; }
    .score-facts dt { color: var(--color-text-secondary); }
    .score-facts dd { margin: 0; text-align: right; font-family: var(--font-mono); }

    /* ========================================
       Print Styles
       ======================================== */
    /* The report animates the score ring and every hover; honour a reader who
       has asked their system for less motion. There was no such rule at all. */
    @media (prefers-reduced-motion: reduce) {
      *,
      *::before,
      *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
        scroll-behavior: auto !important;
      }
    }

    @media print {
      /* The page margins are the paper's; the boxes take the width between them */
      @page { margin: 14mm 12mm; }
      .sidebar, .filter-bar, .theme-toggle {
        display: none !important;
      }
      body { min-height: 0; background: none; font-size: 12px; }
      /* Shapes, bars and the meter are drawn with backgrounds, which a browser leaves out of print by itself */
      * { print-color-adjust: exact; -webkit-print-color-adjust: exact; box-shadow: none !important; }
      /* On the first page alone, as the name of the report: what was audited, and when */
      .header {
        position: static;
        height: auto;
        flex-wrap: wrap;
        gap: 6px 16px;
        padding: 0 0 12px;
        margin-bottom: 16px;
        background: none;
      }
      .header-url {
        display: block;
        order: 3;
        flex-basis: 100%;
        max-width: none;
        padding: 0;
        border: 0;
        background: none;
        font-size: 14px;
        color: var(--color-text);
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .header-meta { margin-left: auto; }
      .main {
        margin: 0;
        padding: 0;
        min-height: 0;
      }
      .content { max-width: none; }
      .issue-row-url { display: table-cell; }
      /* A finding, a row and a heading with what it is of stay on one page */
      .rule-card, .score-overview, .category-progress-item, .issues-table tr, .issues-summary-header {
        break-inside: avoid;
      }
      .category-header, .category-progress-title, .issues-summary-header, h2, h3 {
        break-after: avoid;
      }
      .category-section { margin-bottom: 20px; }
      .issues-summary { overflow: visible; }
      /* The script opens these for paper, where nothing can be clicked */
      .rule-fix > summary, .pages-toggle > summary { list-style: none; }
      .pages-toggle[open] summary::before { content: none; }
      /* Ten addresses in a column took more paper than the finding */
      .pages-toggle .pages-list { display: flex; flex-flow: row wrap; gap: 2px 14px; max-height: none; padding: 0; background: none; }
      .pages-toggle .pages-list a, .pages-toggle .pages-more { padding: 0; overflow-wrap: anywhere; }
    }
  `;
}
