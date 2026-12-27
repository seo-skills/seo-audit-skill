/**
 * The run form: every option a run can take, sized to fit a window (DESIGN.md,
 * run screen).
 *
 * Every engine option is here, including the CLI-only ones (categories, page
 * timeout, staging, the time limit for a crawl's pages, crawl-delay, the link cache). Shown
 * in the open, they made a form two windows tall. Now the two choices most runs
 * make, rendering and crawling, sit under the URL and open their own settings
 * when ticked; categories and the rest are closed rows that print their current
 * values. What this host cannot do is one line, not a row of dead checkboxes.
 *
 * The right column says what the run will do, and the same run as a CLI
 * command: every option here is a real flag, so the two can be copied across.
 * Choices persist, because the second audit of a site is almost always run the
 * same way as the first.
 */

import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { AuditRunArgs, Capabilities, ProjectSettingsDto } from '../../electron/shared/ipc-types.js';
import { getHost } from '../lib/api-client.js';
import { CATEGORY_NAMES } from '../lib/fixes.js';
import { ProjectSettings } from './ProjectSettings.js';

interface AuditRunnerProps {
  isRunning: boolean;
  capabilities: Capabilities | null;
  /** Every category with its weight, from the app info; null until it loads */
  categories: Array<{ id: string; name: string; weight: number }> | null;
  /** The configuration the run will read; null until it loads */
  project: ProjectSettingsDto | null;
  /** The person chose another file for it */
  onProjectChange: () => void;
  /** Pre-fills the form, for re-running an audit with the options it used */
  initialUrl?: string;
  initialOptions?: Partial<RunFormOptions>;
  /** The agent and the headline, above the form */
  header?: ReactNode;
  onRun: (url: string, options: Omit<AuditRunArgs, 'url'>) => void;
  onCancel: () => void;
}

/** The longest a run may take, in seconds */
const HOUR = 3600;
const STORAGE_KEY = 'seomator:run-options';

export interface RunFormOptions {
  measureCwv: boolean;
  mobile: boolean;
  simulateInteraction: boolean;
  crawl: boolean;
  maxPages: number;
  concurrency: number;
  /** Seconds; 0 means the session's own limit */
  maxDuration: number;
  ignoreCrawlDelay: boolean;
  /** Ask for the status of sitemap URLs the crawl did not reach */
  checkSitemapUrls: boolean;
  /** Audit them as pages; needs `checkSitemapUrls` */
  crawlSitemapUrls: boolean;
  includeSubdomains: boolean;
  /** Other hosts to crawl, and hosts to leave out: of one site, so never remembered for the next */
  hosts: string[];
  excludeHosts: string[];
  /** 0 is no limit of its own */
  maxPagesPerHost: number;
  phoneLayout: boolean;
  staging: boolean;
  /** Empty means every category */
  categories: string[];
  /** Seconds per page request */
  timeout: number;
  refresh: boolean;
  save: boolean;
}

const DEFAULTS: RunFormOptions = {
  measureCwv: false,
  mobile: false,
  simulateInteraction: false,
  crawl: false,
  maxPages: 10,
  concurrency: 3,
  maxDuration: 0,
  ignoreCrawlDelay: false,
  checkSitemapUrls: true,
  crawlSitemapUrls: true,
  includeSubdomains: false,
  hosts: [],
  excludeHosts: [],
  maxPagesPerHost: 0,
  phoneLayout: false,
  staging: false,
  categories: [],
  timeout: 30,
  refresh: false,
  save: true,
};

function loadOptions(): RunFormOptions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<RunFormOptions>) } : DEFAULTS;
  } catch {
    // Private windows and cleared site data both land here.
    return DEFAULTS;
  }
}

const clampInt = (value: number, min: number, max: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : min;

/** The crawl may leave the start host */
const coversHosts = (o: RunFormOptions): boolean => o.includeSubdomains || o.hosts.length > 0;

/** Seconds as minutes, for reading and for typing: 90 is 1.5 */
const minutes = (seconds: number): number => Math.round((seconds / 60) * 100) / 100;

/** "up to 100, 2 at once": what will happen, so a single host shows the 2 it gets and not the number asked for */
export function pagesPlan(o: Pick<RunFormOptions, 'maxPages' | 'concurrency' | 'includeSubdomains' | 'hosts'>): string {
  const several = o.includeSubdomains || o.hosts.length > 0;
  const upTo = `up to ${o.maxPages.toLocaleString()}`;
  return several ? `${upTo}, ${o.concurrency} at once, 2 on one host` : `${upTo}, ${Math.min(o.concurrency, 2)} at once`;
}

/** Quoted when it has to be, after the `~/` a shell only expands unquoted */
export function shellPath(path: string): string {
  const [, home = '', rest = ''] = path.match(/^(~\/)?(.*)$/s)!;
  return home + (/^[\w./@%+=:,-]+$/.test(rest) ? rest : `'${rest.replaceAll("'", "'\\''")}'`);
}

/** The same run as a `seomator audit` command, one entry per word or flag */
function cliCommand(url: string, o: RunFormOptions, total: number, configFile: string | null): string[] {
  const parts = ['seomator audit', url || 'https://example.com'];
  // The terminal may be in another folder, where the CLI would find another file
  if (configFile) parts.push(`--config ${shellPath(configFile)}`);
  if (o.measureCwv) parts.push('--render');
  if (o.measureCwv && o.mobile) parts.push('--mobile');
  if (o.measureCwv && o.simulateInteraction) parts.push('--simulate-interaction');
  if (o.crawl) {
    parts.push('--crawl', `-m ${o.maxPages}`);
    if (o.concurrency !== DEFAULTS.concurrency) parts.push(`--concurrency ${o.concurrency}`);
    if (o.maxDuration > 0) parts.push(`--max-duration ${o.maxDuration}`);
    if (o.ignoreCrawlDelay) parts.push('--ignore-crawl-delay');
    // Without the checks no sitemap URL is asked for, as a page or otherwise
    if (!o.checkSitemapUrls) parts.push('--no-check-sitemap-urls');
    else if (!o.crawlSitemapUrls) parts.push('--no-crawl-sitemap-urls');
    if (o.includeSubdomains) parts.push('--include-subdomains');
    if (o.hosts.length > 0) parts.push(`--hosts "${o.hosts.join(',')}"`);
    if (coversHosts(o) && o.excludeHosts.length > 0) parts.push(`--exclude-hosts "${o.excludeHosts.join(',')}"`);
    if (coversHosts(o) && o.maxPagesPerHost > 0) parts.push(`--max-pages-per-host ${o.maxPagesPerHost}`);
    if (o.measureCwv && o.phoneLayout) parts.push('--phone-layout');
  }
  if (o.staging) parts.push('--staging');
  if (o.categories.length > 0 && o.categories.length < total) parts.push(`-c ${o.categories.join(',')}`);
  if (o.timeout !== DEFAULTS.timeout) parts.push(`--timeout ${o.timeout * 1000}`);
  if (o.refresh) parts.push('--refresh');
  if (!o.save) parts.push('--no-save');
  return parts;
}

export function AuditRunner({
  isRunning,
  capabilities,
  categories,
  project,
  onProjectChange,
  initialUrl,
  initialOptions,
  header,
  onRun,
  onCancel,
}: AuditRunnerProps) {
  const [url, setUrl] = useState(initialUrl ?? '');
  const [options, setOptions] = useState<RunFormOptions>(() => ({
    ...loadOptions(),
    ...initialOptions,
  }));

  useEffect(() => {
    if (initialUrl) setUrl(initialUrl);
  }, [initialUrl]);

  useEffect(() => {
    try {
      const { hosts: _hosts, excludeHosts: _excludeHosts, ...kept } = options;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
    } catch {
      // Not being able to remember a preference is not worth surfacing.
    }
  }, [options]);

  const set = <K extends keyof RunFormOptions>(key: K, value: RunFormOptions[K]): void =>
    setOptions((current) => ({ ...current, [key]: value }));

  const canRender = capabilities?.browserRender !== false;
  const canMobile = capabilities?.mobileParity !== false;
  const canInteract = capabilities?.simulateInteraction !== false;
  const canCover = capabilities?.codeCoverage !== false;
  const canPhone = capabilities?.phoneLayout !== false;
  const canSave = capabilities?.persistence !== false;
  const allCategories =
    categories ?? Object.keys(CATEGORY_NAMES).map((id) => ({ id, name: CATEGORY_NAMES[id]!, weight: 0 }));
  const chosen = options.categories.length === 0 ? allCategories.map((c) => c.id) : options.categories;
  const chosenWeight = allCategories.filter((c) => chosen.includes(c.id)).reduce((sum, c) => sum + c.weight, 0);
  // What a rendered run cannot add on this host (the desktop app: both)
  const elsewhere = [!canMobile && 'mobile parity', !canInteract && 'simulated interaction', !canPhone && 'phone layout in a crawl'].filter(
    (name): name is string => Boolean(name)
  );
  const elsewhereNames = elsewhere.join(', ').replace(/, ([^,]*)$/, ' and $1').replace(/^./, (first) => first.toUpperCase());
  // The closed "More settings" row says what it holds, so nothing set there is out of sight
  const settingsSummary = [
    options.staging && 'staging',
    options.refresh && 'links checked again',
    options.save && canSave ? 'saved' : 'not saved',
    `${options.timeout} s timeout`,
  ]
    .filter(Boolean)
    .join(' · ');
  const trimmed = url.trim();
  // "example.com" gets https; "ftp://example.com" is sent as typed, so the
  // refusal names it instead of a host called "ftp"
  const normalizedUrl = trimmed && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? `https://${trimmed}` : trimmed;

  const toggleCategory = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id];
    // At least one category: an audit of nothing is not an audit
    if (next.length === 0) return;
    set('categories', next.length === allCategories.length ? [] : next);
  };

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (!normalizedUrl) return;
    const o = options;
    onRun(normalizedUrl, {
      measureCwv: o.measureCwv && canRender,
      ...(o.measureCwv && canMobile && { mobile: o.mobile }),
      ...(o.measureCwv && canInteract && { simulateInteraction: o.simulateInteraction }),
      crawl: o.crawl,
      ...(o.crawl && {
        maxPages: o.maxPages,
        concurrency: o.concurrency,
        ignoreCrawlDelay: o.ignoreCrawlDelay,
        // What the form shows is what runs: said even when it is off, or a project's own setting would come in its place
        maxDuration: o.maxDuration > 0 ? o.maxDuration : HOUR,
        checkSitemapUrls: o.checkSitemapUrls,
        crawlSitemapUrls: o.checkSitemapUrls && o.crawlSitemapUrls,
        includeSubdomains: o.includeSubdomains,
        hosts: o.hosts,
        excludeHosts: coversHosts(o) ? o.excludeHosts : [],
        maxPagesPerHost: coversHosts(o) ? o.maxPagesPerHost : 0,
        phoneLayout: o.measureCwv && canRender && canPhone && o.phoneLayout,
      }),
      staging: o.staging,
      ...(o.categories.length > 0 && { categories: o.categories }),
      timeout: o.timeout * 1000,
      refresh: o.refresh,
      save: o.save && canSave,
    });
  };

  const commandParts = cliCommand(normalizedUrl, canPhone ? options : { ...options, phoneLayout: false }, allCategories.length, project?.file ?? null);

  return (
    <form onSubmit={handleSubmit} className="grid lg:grid-cols-[8fr_4fr]">
      <div className="py-8 lg:pr-12 min-w-0">
        {header}

        <div className="flex gap-3">
          <input
            type="text"
            id="audit-url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="example.com"
            disabled={isRunning}
            required
            aria-label="URL to audit"
            aria-keyshortcuts="/"
            className="flex-1 min-w-0 h-10 px-3 rounded-[4px] border border-[var(--color-border-control)] bg-[var(--color-bg-elevated)] font-mono text-sm focus:outline-none focus:border-[var(--color-text)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text)_12%,transparent)] disabled:opacity-50 transition-colors placeholder:text-[var(--color-text-muted)]"
            style={{ color: 'var(--color-text)' }}
          />
          {isRunning ? (
            <button type="button" onClick={onCancel} className="btn btn-md">
              Cancel
            </button>
          ) : (
            <button type="submit" className="btn btn-md btn-primary">
              {/* Never disabled for an empty field: a grey orange button reads
                  as broken. The input's `required` stops an empty submit. */}
              Run audit
            </button>
          )}
        </div>

        {/* What most runs change: rendering and crawling. Their own settings
            appear once they are on; the rest waits one click away below, its
            values on the closed row. Every choice also shows in "This run". */}
        <div className="mt-6 space-y-0.5">
          <Option
            label="Core Web Vitals and the rendered page"
            hint={`PageSpeed-style lab metrics (LCP, CLS, ${canInteract ? 'INP, ' : ''}TBT), accessibility with axe${canCover ? ', unused JavaScript and CSS,' : ''} and image sizing. Opens each page in a browser: 5 to 15 seconds more a page.`}
            checked={options.measureCwv && canRender}
            disabled={isRunning || !canRender}
            disabledReason={!canRender ? 'This build cannot render pages in a browser.' : undefined}
            onChange={(value) => set('measureCwv', value)}
          />
          {options.measureCwv && canRender && (
            <Nested>
              {canMobile && (
                <Option
                  label="Mobile parity"
                  hint="Renders again at a phone size and reports what differs from desktop."
                  checked={options.mobile}
                  disabled={isRunning}
                  onChange={(value) => set('mobile', value)}
                />
              )}
              {canInteract && (
                <Option
                  label="Simulate interaction"
                  hint="Clicks and scrolls the page so responsiveness (INP) can be measured."
                  checked={options.simulateInteraction}
                  disabled={isRunning}
                  onChange={(value) => set('simulateInteraction', value)}
                />
              )}
              {canPhone && options.crawl && (
                <Option
                  label="Phone layout on every page"
                  hint="Lays each crawled page out at a phone's width too, for font size, horizontal scroll and tap targets."
                  checked={options.phoneLayout}
                  disabled={isRunning}
                  onChange={(value) => set('phoneLayout', value)}
                />
              )}
              {elsewhere.length > 0 && (
                // One line for what this host cannot do, not a dead row each
                <p className="py-2 text-xs leading-snug max-w-[72ch] text-[var(--color-text-muted)]">
                  {elsewhereNames}: not in this app. Run {elsewhere.length > 1 ? 'them' : 'it'} from the CLI or the
                  web dashboard.
                </p>
              )}
            </Nested>
          )}

          <Option
            label="Crawl linked pages"
            hint="Audits the pages this one links to, not just this URL, and adds the checks that compare pages. Much slower."
            checked={options.crawl}
            disabled={isRunning}
            onChange={(value) => set('crawl', value)}
          />
          {options.crawl && (
            <Nested>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-1.5">
                <NumberField
                  label="Pages, at most"
                  value={options.maxPages}
                  min={1}
                  max={1000}
                  disabled={isRunning}
                  onChange={(value) => set('maxPages', value)}
                />
                <NumberField
                  label="Pages at once"
                  hint={coversHosts(options) ? 'Across all hosts; one host gets at most 2' : 'One host gets at most 2; more is for several hosts'}
                  value={options.concurrency}
                  min={1}
                  max={20}
                  disabled={isRunning}
                  onChange={(value) => set('concurrency', value)}
                />
                <NumberField
                  label="Time limit for pages, minutes"
                  value={options.maxDuration}
                  min={10}
                  max={3600}
                  scale={60}
                  placeholder="60"
                  hint="Empty: one hour. Link checks and scoring come after it and are not limited"
                  disabled={isRunning}
                  onChange={(value) => set('maxDuration', value)}
                />
              </div>
              <Option
                label="Ignore the site's crawl-delay"
                hint="Does not wait between pages when robots.txt asks it to. Only on a site you run."
                checked={options.ignoreCrawlDelay}
                disabled={isRunning}
                onChange={(value) => set('ignoreCrawlDelay', value)}
              />
              <Option
                label="Check the URLs in the sitemap"
                hint="Asks for the status of up to 500 sitemap URLs the crawl did not reach, so a listed redirect or error shows. Off: only the crawled ones are known."
                checked={options.checkSitemapUrls}
                disabled={isRunning}
                onChange={(value) => set('checkSitemapUrls', value)}
              />
              <Option
                label="Also audit sitemap pages no link leads to"
                hint="Uses page slots the linked pages leave. Off: their status is checked and nothing else."
                checked={options.checkSitemapUrls && options.crawlSitemapUrls}
                disabled={isRunning || !options.checkSitemapUrls}
                disabledReason={options.checkSitemapUrls ? undefined : 'Needs the sitemap check above.'}
                onChange={(value) => set('crawlSitemapUrls', value)}
              />
              <Option
                label="Include subdomains"
                hint="Crawls support., docs. and every other host of the domain, each with its own robots.txt and pace. The page limit is for all of them together."
                checked={options.includeSubdomains}
                disabled={isRunning}
                onChange={(value) => set('includeSubdomains', value)}
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-1.5">
                <HostsField label="Also crawl these hosts" value={options.hosts} disabled={isRunning} onChange={(value) => set('hosts', value)} />
                {coversHosts(options) && (
                  <>
                    <HostsField label="Leave out these hosts" value={options.excludeHosts} disabled={isRunning} onChange={(value) => set('excludeHosts', value)} />
                    <NumberField
                      label="Pages per host, at most"
                      value={options.maxPagesPerHost}
                      min={1}
                      max={1000}
                      placeholder="no limit"
                      disabled={isRunning}
                      onChange={(value) => set('maxPagesPerHost', value)}
                    />
                  </>
                )}
              </div>
            </Nested>
          )}
        </div>

        <div className="mt-6 border-t border-[var(--color-border)]">
          <Disclosure
            title="Categories"
            summary={`${chosen.length} of ${allCategories.length}${categories ? ` · ${chosenWeight}% of the score` : ''}`}
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-0.5">
              {allCategories.map((category) => (
                <label
                  key={category.id}
                  className="flex items-center gap-2 rounded-[4px] px-2 py-1.5 -mx-2 text-[13px] cursor-pointer hover:bg-[var(--color-bg-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-accent)]"
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={chosen.includes(category.id)}
                    disabled={isRunning}
                    onChange={() => toggleCategory(category.id)}
                  />
                  <Box checked={chosen.includes(category.id)} />
                  <span className="truncate">{category.name}</span>
                  {category.weight > 0 && (
                    <span className="figure ml-auto text-[11px] text-[var(--color-text-muted)]">{category.weight}%</span>
                  )}
                </label>
              ))}
            </div>
            {options.categories.length > 0 && (
              <button
                type="button"
                className="mt-2 text-xs underline underline-offset-[3px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] disabled:opacity-50"
                disabled={isRunning}
                onClick={() => set('categories', [])}
              >
                Select all
              </button>
            )}
          </Disclosure>

          <Disclosure title="More settings" summary={settingsSummary}>
            <Option
              label="Staging site"
              hint="For a site kept out of search on purpose: waives the noindex and robots.txt score caps and crawls past robots.txt. The caps it waived are listed with the result."
              checked={options.staging}
              disabled={isRunning}
              onChange={(value) => set('staging', value)}
            />
            <Option
              label="Check external links again"
              hint="Asks every outbound link afresh instead of using the answers cached from earlier runs."
              checked={options.refresh}
              disabled={isRunning}
              onChange={(value) => set('refresh', value)}
            />
            <Option
              label="Save to history"
              hint="Keeps the result with your other audits so it can be compared and re-opened."
              checked={options.save && canSave}
              disabled={isRunning || !canSave}
              disabledReason={!canSave ? 'This build cannot store audits.' : undefined}
              onChange={(value) => set('save', value)}
            />
            <div className="py-1.5 max-w-[200px]">
              <NumberField
                label="Page timeout, seconds"
                value={options.timeout}
                min={1}
                max={120}
                disabled={isRunning}
                onChange={(value) => set('timeout', value)}
              />
            </div>
          </Disclosure>
        </div>
      </div>

      <aside className="py-8 lg:pl-8 border-t lg:border-t-0 lg:border-l border-[var(--color-border)] min-w-0">
        <div className="lg:sticky lg:top-[calc(var(--header-height)+24px)]">
          <div className="label">This run</div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
            <Row term="Pages" value={options.crawl ? pagesPlan(options) : '1'} />
            <Row term="Browser render" value={options.measureCwv && canRender ? 'On' : 'Off'} />
            {options.measureCwv && canRender && (
              <Row
                term="Also"
                value={
                  [options.mobile && canMobile && 'mobile', options.simulateInteraction && canInteract && 'interaction', options.crawl && options.phoneLayout && canPhone && 'phone layout']
                    .filter(Boolean)
                    .join(', ') || 'nothing else'
                }
              />
            )}
            <Row term="Categories" value={`${chosen.length} of ${allCategories.length}`} />
            {options.crawl && <Row term="Time limit for pages" value={options.maxDuration > 0 ? `${minutes(options.maxDuration)} min` : '1 hour'} />}
            {options.crawl && coversHosts(options) && <Row term="Hosts" value={options.includeSubdomains ? 'every subdomain' : `${options.hosts.length + 1}`} />}
            {options.crawl && !options.checkSitemapUrls && <Row term="Sitemap URLs" value="not checked" />}
            {options.crawl && options.checkSitemapUrls && !options.crawlSitemapUrls && <Row term="Sitemap pages" value="checked only" />}
            {options.crawl && options.ignoreCrawlDelay && <Row term="Crawl-delay" value="ignored" />}
            <Row term="Page timeout" value={`${options.timeout} s`} />
            {options.staging && <Row term="Staging" value="caps waived" />}
            {options.refresh && <Row term="External links" value="checked again" />}
            <Row term="History" value={options.save && canSave ? 'saved' : 'not saved'} />
          </dl>

          {project && <ProjectSettings project={project} onChange={onProjectChange} />}

          {/* The desktop app does not come with the CLI, so there the command waits behind a line that says so */}
          {getHost() === 'web' ? (
            <div className="mt-6">
              <div className="label mb-2">Same run from the terminal</div>
              <Command parts={commandParts} />
            </div>
          ) : (
            <details className="mt-6 text-[13px]">
              <summary className="cursor-pointer w-fit underline underline-offset-[3px] text-[var(--color-text-muted)]">For the command line tool, installed separately</summary>
              <div className="mt-3">
                <Command parts={commandParts} />
              </div>
            </details>
          )}
        </div>
      </aside>
    </form>
  );
}

function Command({ parts }: { parts: string[] }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(parts.join(' '));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <>
      {/* Each flag stays whole when the line wraps: "-m 10" never splits */}
      <pre className="figure text-xs leading-5 whitespace-normal p-3 border border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
        {parts.map((part, i) => (
          // A long value (the category list) wraps at its commas instead
          // of being cut off: what is shown is what gets copied
          <span key={i} className={`mr-[0.6em] ${part.length > 40 ? '[overflow-wrap:anywhere]' : 'inline-block whitespace-nowrap'}`}>
            {part.length > 40 ? part.replace(/,/g, ',\u200b') : part}{' '}
          </span>
        ))}
      </pre>
      <button type="button" className="btn btn-ghost mt-2 -ml-3" onClick={() => void copy()} aria-live="polite">
        <span key={String(copied)} className="copy-swap">{copied ? 'Copied' : 'Copy command'}</span>
      </button>
    </>
  );
}

/**
 * A row that opens in place. Closed, it still says what it holds (the summary),
 * so a setting chosen inside it is never out of sight.
 */
function Disclosure({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section className="border-b border-[var(--color-border)] min-w-0" aria-label={title}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={() => setOpen((value) => !value)}
          className="flex w-[calc(100%+16px)] items-center gap-2.5 -mx-2 px-2 py-3 rounded-[4px] text-left transition-colors hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
        >
          {/* As wide as a checkbox, so the titles line up with the options above */}
          <span className="w-4 shrink-0 grid place-items-center" aria-hidden="true">
            <svg
              viewBox="0 0 10 10"
              width="10"
              height="10"
              style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform 160ms ease', color: 'var(--color-text-secondary)' }}
            >
              <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </span>
          <span className="text-sm font-medium shrink-0" style={{ color: 'var(--color-text)' }}>
            {title}
          </span>
          <span className="figure ml-auto min-w-0 truncate text-xs text-[var(--color-text-muted)]">{summary}</span>
        </button>
      </h2>
      {open && (
        <div id={bodyId} className="reveal pb-3 space-y-0.5">
          {children}
        </div>
      )}
    </section>
  );
}

/** Settings that belong to the option above them, shown while it is on */
function Nested({ children }: { children: ReactNode }) {
  return <div className="reveal ml-[26px] pl-3 border-l border-[var(--color-border)] space-y-0.5">{children}</div>;
}

function Row({ term, value }: { term: string; value: string }) {
  return (
    <>
      <dt className="text-[var(--color-text-muted)]">{term}</dt>
      <dd className="text-right">{value}</dd>
    </>
  );
}

/** The checkbox, drawn: an empty box when off, ink with a tick when on */
function Box({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="shrink-0 grid place-items-center rounded-[3px] border transition-colors"
      style={{
        width: 16,
        height: 16,
        borderColor: checked ? 'var(--color-accent)' : 'var(--color-border-control)',
        backgroundColor: checked ? 'var(--color-accent)' : 'var(--color-bg-elevated)',
        color: 'var(--color-on-accent)',
      }}
    >
      {checked && (
        <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M2.5 6.5l2.5 2.5 4.5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/**
 * One run option: what it does, and what it costs.
 *
 * The cost belongs in the description as much as the effect: measured on one
 * site, the same audit took 8 seconds without crawl and 4 minutes 29 with it.
 * Someone choosing between those should know before they wait. A disabled
 * option says why, in place of its description.
 */
function Option({
  label,
  hint,
  checked,
  disabled,
  disabledReason,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className="flex items-start gap-2.5 rounded-[4px] px-2 py-2 -mx-2 transition-colors hover:bg-[var(--color-bg-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-accent)]"
      style={{ opacity: disabled ? 0.55 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <span className="mt-0.5">
        <Box checked={checked} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium leading-tight" style={{ color: 'var(--color-text)' }}>
          {label}
        </span>
        <span className="block text-xs leading-snug mt-1 max-w-[72ch]" style={{ color: 'var(--color-text-muted)' }}>
          {disabled && disabledReason ? disabledReason : hint}
        </span>
      </span>
    </label>
  );
}

/**
 * A number the reader types. It keeps what they type while they type it — a
 * field that clamps on every keystroke turns "120" into 10 after the "1" — and
 * takes a value as soon as it is in range, clamping only when they leave.
 * With a placeholder, empty means "not set" and reports 0.
 */
function NumberField({
  label,
  value,
  min,
  max,
  scale = 1,
  placeholder,
  hint,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** How many of `value` make one of what is typed: 60 for minutes of a value in seconds */
  scale?: number;
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const shown = (n: number) => (n === 0 && placeholder ? '' : String(Math.round((n / scale) * 100) / 100));
  const typed = (raw: string) => Math.round(Number(raw) * scale);
  const [text, setText] = useState(shown(value));
  // Not while it says the same already: "1." is on its way to "1.5"
  // biome-ignore lint/correctness/useExhaustiveDependencies: `shown` and `typed` are made of `placeholder` and `scale`, which are listed
  useEffect(() => {
    setText((old) => (old !== '' && typed(old) === value ? old : shown(value)));
  }, [value, placeholder, scale]);

  const commit = () => {
    if (text.trim() === '') {
      const empty = placeholder ? 0 : min;
      onChange(empty);
      setText(shown(empty));
      return;
    }
    const next = clampInt(typed(text), min, max);
    onChange(next);
    setText(shown(next));
  };

  return (
    <label className="block min-w-0" style={{ opacity: disabled ? 0.55 : 1 }}>
      <span className="label block mb-1">{label}</span>
      <input
        type="number"
        inputMode={scale === 1 ? 'numeric' : 'decimal'}
        min={Math.ceil((min / scale) * 100) / 100}
        max={max / scale}
        step={scale === 1 ? 1 : 'any'}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const n = scale === 1 ? Number(raw) : typed(raw);
          if (raw !== '' && Number.isInteger(n) && n >= min && n <= max) onChange(n);
        }}
        onBlur={commit}
        className="w-full h-8 px-2 rounded-[4px] border border-[var(--color-border-control)] bg-[var(--color-bg-elevated)] font-mono text-[13px] focus:outline-none focus:border-[var(--color-text)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text)_12%,transparent)] disabled:cursor-not-allowed"
        style={{ color: 'var(--color-text)' }}
      />
      {hint && <span className="block mt-1 text-[11px] text-[var(--color-text-muted)]">{hint}</span>}
    </label>
  );
}

/** Hostnames, typed with commas or spaces between them */
function HostsField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string[];
  disabled?: boolean;
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(value.join(', '));
  return (
    <label className="block min-w-0" style={{ opacity: disabled ? 0.55 : 1 }}>
      <span className="label block mb-1">{label}</span>
      <input
        type="text"
        value={text}
        placeholder="docs.example.com"
        disabled={disabled}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value.split(/[\s,]+/).filter(Boolean));
        }}
        className="w-full h-8 px-2 rounded-[4px] border border-[var(--color-border-control)] bg-[var(--color-bg-elevated)] font-mono text-[13px] focus:outline-none focus:border-[var(--color-text)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text)_12%,transparent)] disabled:cursor-not-allowed"
        style={{ color: 'var(--color-text)' }}
      />
    </label>
  );
}
