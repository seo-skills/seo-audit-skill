/**
 * The script the HTML report runs in the reader's browser: theme, filters,
 * scroll position.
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
          section.style.display = visibleRules.length === 0 ? 'none' : 'block';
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

      // Click-to-scroll from issues table
      issueRows.forEach(row => {
        row.addEventListener('click', () => {
          const ruleId = row.dataset.ruleId;
          const url = row.dataset.url;

          // Find matching card (match both ruleId and url if multi-page)
          let targetCard = null;
          ruleCards.forEach(card => {
            if (card.dataset.ruleId === ruleId) {
              if (!url || card.dataset.url === url) {
                targetCard = card;
              }
            }
          });

          if (targetCard) {
            // Make sure it's visible
            targetCard.classList.remove('hidden');
            targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            targetCard.classList.add('highlight');
            setTimeout(() => targetCard.classList.remove('highlight'), 1500);
          }
        });
      });

      // Sidebar navigation
      const sidebarLinks = document.querySelectorAll('.sidebar-link[data-category]');
      sidebarLinks.forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const categoryId = link.dataset.category;
          const targetSection = document.getElementById('category-' + categoryId);
          if (targetSection) {
            targetSection.scrollIntoView({ behavior: 'smooth' });
            sidebarLinks.forEach(l => l.classList.remove('active'));
            link.classList.add('active');
          }
        });
      });

      // Update active sidebar link on scroll
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const categoryId = entry.target.id.replace('category-', '');
            sidebarLinks.forEach(l => {
              l.classList.toggle('active', l.dataset.category === categoryId);
            });
          }
        });
      }, { threshold: 0.3, rootMargin: '-100px 0px -50% 0px' });

      categorySections.forEach(section => observer.observe(section));

      // On paper nothing can be opened, and a dark page is all ink: the fix and
      // the pages of every finding are opened, in light colours. What needs no
      // action stays folded unless the reader opened it. After, all is as it was.
      let restore = null;
      window.addEventListener('beforeprint', () => {
        if (restore) return;
        const root = document.documentElement;
        const theme = root.getAttribute('data-theme');
        const opened = [...document.querySelectorAll('details.rule-fix:not([open]), details.pages-toggle:not([open]), details.pages-covered:not([open])')];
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
