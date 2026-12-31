/**
 * The script the HTML report runs in the reader's browser: theme, filters,
 * links into closed parts, print.
 */

/**
 * Generate JavaScript for interactivity.
 *
 * `pages` is emitted here once. It used to be repeated as a full URL list on
 * every table row and every rule card — 20.6MB across 350 attributes on a
 * 1,000-page crawl, of data the document already contained.
 */
export function generateScript(pages: string[]): string {
  return `
    (function() {
      // The report's page list, in the order the filter offers them. Findings
      // reference it by index.
      const REPORT_PAGES = ${JSON.stringify(pages)};
      // Theme toggle
      const themeToggle = document.querySelector('.theme-toggle');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const savedTheme = localStorage.getItem('seo-audit-theme');

      if (savedTheme) {
        document.documentElement.setAttribute('data-theme', savedTheme);
      } else if (prefersDark) {
        document.documentElement.setAttribute('data-theme', 'dark');
      }

      themeToggle.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        const next = current === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('seo-audit-theme', next);
      });

      // State
      let currentStatusFilter = 'all';
      let currentUrlFilter = 'all';
      // -1 means "all pages". Findings carry indices into REPORT_PAGES rather
      // than a repeated copy of every URL they cover.
      let currentPageIndex = -1;

      // Does this element's page set include the selected page?
      function matchesPage(el) {
        if (currentPageIndex < 0) return true;
        const bits = el.dataset.pages;
        // No attribution at all, or every page: always shown.
        if (!bits || bits === '*') return true;
        return bits.split(',').indexOf(String(currentPageIndex)) !== -1;
      }

      // Elements
      const filterTabs = document.querySelectorAll('.filter-tab');
      const ruleCards = document.querySelectorAll('.rule-card');
      const categorySections = document.querySelectorAll('.category-section');
      const issueRows = document.querySelectorAll('.issue-row');
      const urlFilter = document.getElementById('url-filter');

      // Apply filters
      function applyFilters() {
        // Filter rule cards - supports multiple URLs in data-urls attribute
        ruleCards.forEach(card => {
          const status = card.dataset.status;
          const statusMatch = currentStatusFilter === 'all' || status === currentStatusFilter;
          card.classList.toggle('hidden', !(statusMatch && matchesPage(card)));
        });

        // Filter issue rows in summary table - supports multiple URLs
        issueRows.forEach(row => {
          const status = row.dataset.status;
          const statusMatch = currentStatusFilter === 'all' || status === currentStatusFilter;
          row.classList.toggle('hidden', !(statusMatch && matchesPage(row)));
        });

        // Hide empty categories
        categorySections.forEach(section => {
          const visibleRules = section.querySelectorAll('.rule-card:not(.hidden)');
          section.style.display = visibleRules.length === 0 ? 'none' : '';
          // What the reader asked to list is listed; back on everything, the rows stay as they are
          if (currentStatusFilter !== 'all' || currentPageIndex >= 0) section.open = visibleRules.length > 0;
        });

        // The fold must never hide what the reader explicitly asked to see:
        // filtering to Passed with the passed checks folded away would show an
        // empty report. Selecting 'All' leaves the fold as the reader left it.
        document.querySelectorAll('details.quiet-rules').forEach(fold => {
          const visible = fold.querySelectorAll('.rule-card:not(.hidden)').length;
          fold.style.display = visible === 0 ? 'none' : '';
          if (currentStatusFilter === 'pass' || currentStatusFilter === 'notmeasured') {
            fold.open = true;
          } else if (currentStatusFilter !== 'all') {
            fold.open = false;
          }
        });

        // Update counts in filter tabs
        updateFilterCounts();
      }

      function updateFilterCounts() {
        const visible = {
          all: 0,
          fail: 0,
          warn: 0,
          pass: 0,
          notmeasured: 0
        };
        const advisory = { fail: 0, warn: 0 };

        ruleCards.forEach(card => {
          const status = card.dataset.status;
          if (matchesPage(card)) {
            visible.all++;
            if (card.dataset.advisory && status in advisory) advisory[status]++;
            if (status === 'fail') visible.fail++;
            if (status === 'warn') visible.warn++;
            if (status === 'pass') visible.pass++;
            if (status === 'notmeasured') visible.notmeasured++;
          }
        });

        filterTabs.forEach(tab => {
          const filter = tab.dataset.filter;
          const countEl = tab.querySelector('.filter-tab-count');
          if (countEl && visible[filter] !== undefined) {
            countEl.textContent = visible[filter];
          }
          const advisoryEl = tab.querySelector('.filter-tab-advisory');
          if (advisoryEl) advisoryEl.textContent = advisory[filter] ? '(' + advisory[filter] + ' advisory, not scored)' : '';
        });
      }

      // Status filter tabs
      filterTabs.forEach(tab => {
        tab.addEventListener('click', () => {
          filterTabs.forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          currentStatusFilter = tab.dataset.filter;
          applyFilters();
        });
      });

      // URL filter dropdown
      if (urlFilter) {
        urlFilter.addEventListener('change', () => {
          currentUrlFilter = urlFilter.value;
          // Resolved once here rather than string-matched on every element.
          currentPageIndex = currentUrlFilter === 'all' ? -1 : REPORT_PAGES.indexOf(currentUrlFilter);
          applyFilters();
        });
      }

      // A link leads to something closed: open it and what holds it, then go there
      function reveal(id) {
        const target = id && document.getElementById(id);
        if (!target) return false;
        target.classList.remove('hidden');
        for (let part = target; part; part = part.parentElement) {
          if (part.style.display === 'none') part.style.display = '';
          if (part.tagName === 'DETAILS') part.open = true;
        }
        target.scrollIntoView({ block: target.classList.contains('rule-card') ? 'center' : 'start' });
        if (target.classList.contains('rule-card')) {
          target.classList.add('highlight');
          setTimeout(() => target.classList.remove('highlight'), 1500);
        }
        return true;
      }
      const idOf = hash => { try { return decodeURIComponent(hash.slice(1)); } catch { return hash.slice(1); } };
      document.addEventListener('click', event => {
        const link = event.target.closest('a[href^="#"]');
        if (!link || !reveal(idOf(link.getAttribute('href')))) return;
        event.preventDefault();
        history.replaceState(null, '', link.getAttribute('href'));
      });
      window.addEventListener('hashchange', () => reveal(idOf(location.hash)));
      if (location.hash) reveal(idOf(location.hash));

      // The whole row leads where its link does
      issueRows.forEach(row => {
        row.addEventListener('click', event => {
          if (row.dataset.ruleId && !event.target.closest('a')) reveal('rule-' + row.dataset.ruleId);
        });
      });

      const openAll = document.getElementById('open-all');
      if (openAll) {
        openAll.addEventListener('click', () => {
          const open = [...categorySections].some(section => !section.open);
          categorySections.forEach(section => { section.open = open; });
          openAll.textContent = open ? 'Close every category' : 'Open every category';
        });
      }

      // On paper nothing can be opened, and a dark page is all ink: everything
      // closed is opened, in light colours. After, all is as it was.
      let restore = null;
      window.addEventListener('beforeprint', () => {
        if (restore) return;
        const root = document.documentElement;
        const theme = root.getAttribute('data-theme');
        const opened = [...document.querySelectorAll('details:not([open])')];
        root.setAttribute('data-theme', 'light');
        opened.forEach(fold => { fold.open = true; });
        restore = () => {
          if (theme === null) root.removeAttribute('data-theme');
          else root.setAttribute('data-theme', theme);
          opened.forEach(fold => { fold.open = false; });
        };
      });
      window.addEventListener('afterprint', () => {
        if (restore) restore();
        restore = null;
      });
    })();
  `;
}
