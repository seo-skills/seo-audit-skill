/**
 * The run form: every option a run can take, sized to fit a window (DESIGN.md,
 * run screen).
 *
 * Under the address stands the one choice that decides what a run is: the whole
 * site or this page, and Include subdomains. Everything else waits in one closed
 * row, More settings, that names what differs from the default, so nothing set is
 * out of sight. Open, it shows all of it under plain titles: no row opens inside
 * another. What would do nothing is not there: Crawl for one page, the extra
 * browser tests without a browser or where the host has none.
 *
 * The ⋯ in the toolbar has the project's settings file and the same run as a CLI
 * command: every option here is a real flag, so the two can be copied across.
 * A settings file in use is named under the address.
 * Choices persist, because the second audit of a site is almost always run the
 * same way as the first; what a link filled in does not.
 */

import { Fragment, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { AuditRunArgs, Capabilities, ProjectSettingsDto } from '../../electron/shared/ipc-types.js';
import { getHost } from '../lib/api-client.js';
import { CATEGORY_NAMES } from '../lib/fixes.js';
import { hostPatternProblem } from '../../src/crawler/scope.js';
import {
  DEFAULTS, HOUR, MOST_PAGES, MOST_TIME, TIME_LIMIT, cliCommand, coversHosts, loadOptions, rememberOption, renderCost, timeLimit, wholeSitePlan, type RunFormOptions,
} from '../lib/run-options.js';
import { ToolbarActions } from './Header.js';
import { Popover } from './Popover.js';
import { ProjectInUse, ProjectSettings } from './ProjectSettings.js';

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

const clampInt = (value: number, min: number, max: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : min;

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

  const set = <K extends keyof RunFormOptions>(key: K, value: RunFormOptions[K]): void => {
    // A field that is only passed through reports the value it had
    if (Object.is(options[key], value)) return;
    setOptions((current) => ({ ...current, [key]: value }));
    rememberOption(key, value);
  };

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
  const rendering = options.measureCwv && canRender;
  const partial = chosen.length < allCategories.length;
  const wrongHost = options.crawl
    ? [...options.hosts, ...(coversHosts(options) ? options.excludeHosts : [])].find((host) => hostPatternProblem(host) !== null)
    : undefined;

  const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
  const crawlChanges = [
    options.maxPages !== DEFAULTS.maxPages && count(options.maxPages, 'page'),
    // One host gets two whatever was asked for: a choice that waits for more hosts is still named
    options.concurrency !== DEFAULTS.concurrency &&
      (options.concurrency > 2 && !coversHosts(options) ? `2 at once (${options.concurrency} set)` : `${options.concurrency} at once`),
    options.maxDuration !== 0 && options.maxDuration !== TIME_LIMIT && timeLimit(options),
    options.ignoreCrawlDelay && 'crawl-delay ignored',
    !options.checkSitemapUrls ? 'sitemap not checked' : !options.crawlSitemapUrls && 'sitemap pages not audited',
    options.hosts.length > 0 && count(options.hosts.length, 'more host'),
    coversHosts(options) && options.excludeHosts.length > 0 && `${options.excludeHosts.length} left out`,
    coversHosts(options) && options.maxPagesPerHost > 0 && `${options.maxPagesPerHost.toLocaleString('en-US')} a host`,
    wrongHost !== undefined && 'a host to correct',
  ];
  const chosenNames =
    partial && chosen.length <= NAMED_CATEGORIES ? allCategories.filter((c) => chosen.includes(c.id)).map((c) => c.name).join(', ') : null;
  // What the closed row says: every setting in it that is not at its default
  const changes = [
    rendering && 'rendered in a browser',
    rendering && canMobile && options.mobile && 'mobile parity',
    rendering && canInteract && options.simulateInteraction && 'interaction',
    rendering && canPhone && options.crawl && options.phoneLayout && 'phone layout',
    ...(options.crawl ? crawlChanges : []),
    partial && (chosenNames ?? `${chosen.length} of ${allCategories.length} categories`),
    options.staging && 'staging',
    options.refresh && 'links checked again',
    !(options.save && canSave) && 'not saved',
    options.timeout !== DEFAULTS.timeout && `${options.timeout} s timeout`,
  ].filter((change): change is string => typeof change === 'string');

  // Closed at first, but for what its line cannot say: a host that is none, or
  // more categories than fit by name
  const [moreOpen, setMoreOpen] = useState(() => wrongHost !== undefined || (initialOptions?.categories?.length ?? 0) > NAMED_CATEGORIES);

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
    if (wrongHost !== undefined) {
      // The session would refuse the run; the field that has it can be shut away
      flushSync(() => setMoreOpen(true));
      document.querySelector<HTMLElement>('#audit-crawl [aria-invalid=true]')?.focus();
      return;
    }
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
        maxDuration: o.maxDuration > 0 ? o.maxDuration : TIME_LIMIT,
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
    <form onSubmit={handleSubmit} className="max-w-[820px] mx-auto">
      <div className="py-8 min-w-0">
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

        <ProjectInUse project={project} />

        <div role="radiogroup" aria-label="What to audit" className="mt-4">
          <Choice
            label="Whole site"
            hint={wholeSitePlan(options, normalizedUrl)}
            checked={options.crawl}
            disabled={isRunning}
            onChoose={() => set('crawl', true)}
          />
          <Choice
            label="This page only"
            hint="without the checks that compare pages"
            checked={!options.crawl}
            disabled={isRunning}
            onChoose={() => set('crawl', false)}
          />
        </div>

        {options.crawl && (
          <div className="mt-3 pt-3 border-t border-[var(--color-border)]">
            <Option
              label="Include subdomains"
              hint="Crawls support., docs. and every other host of the domain, each by its own robots.txt, within the page limit."
              checked={options.includeSubdomains}
              disabled={isRunning}
              onChange={(value) => set('includeSubdomains', value)}
            />
          </div>
        )}

        <div className="mt-3 border-t border-[var(--color-border)]">
          <Disclosure title="More settings" changes={changes} open={moreOpen} onToggle={() => setMoreOpen(!moreOpen)}>
            <div className="ml-[26px]">
              <Option
                label="Core Web Vitals and the rendered page"
                hint={`LCP, CLS, ${canInteract ? 'INP, ' : ''}TBT, accessibility (axe)${canCover ? ', unused JavaScript and CSS' : ''}, image sizing. 5 to 15 seconds more a page.`}
                note={rendering && options.crawl ? renderCost(options) : undefined}
                checked={rendering}
                disabled={isRunning || !canRender}
                disabledReason={!canRender ? 'This build cannot render pages in a browser.' : undefined}
                onChange={(value) => set('measureCwv', value)}
              />
              {/* What a rendered page can be asked besides, once it is rendered */}
              <div className="ml-[26px]">
                {rendering && canMobile && (
                  <Option
                    label="Mobile parity"
                    hint="Renders again at a phone size and reports what differs from desktop."
                    checked={options.mobile}
                    disabled={isRunning}
                    onChange={(value) => set('mobile', value)}
                  />
                )}
                {rendering && canInteract && (
                  <Option
                    label="Simulate interaction"
                    hint="Clicks and scrolls the page so responsiveness (INP) can be measured."
                    checked={options.simulateInteraction}
                    disabled={isRunning}
                    onChange={(value) => set('simulateInteraction', value)}
                  />
                )}
                {rendering && canPhone && options.crawl && (
                  <Option
                    label="Phone layout on every page"
                    hint="Lays each page out at a phone's width too: font size, horizontal scroll, tap targets."
                    checked={options.phoneLayout}
                    disabled={isRunning}
                    onChange={(value) => set('phoneLayout', value)}
                  />
                )}
              </div>

              {options.crawl && (
                <Group id="audit-crawl" title="Crawl">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-1.5">
                    <NumberField
                      label="Pages, at most"
                      hint={`Up to ${MOST_PAGES.toLocaleString('en-US')} here`}
                      value={options.maxPages}
                      min={1}
                      max={MOST_PAGES}
                      disabled={isRunning}
                      onChange={(value) => set('maxPages', value)}
                    />
                    <NumberField
                      label="Pages at once"
                      hint={coversHosts(options) ? 'Across all hosts; one host gets at most 2' : 'One host gets at most 2'}
                      value={options.concurrency}
                      min={1}
                      max={20}
                      disabled={isRunning}
                      onChange={(value) => set('concurrency', value)}
                    />
                    <NumberField
                      label="Time limit, hours"
                      value={options.maxDuration}
                      min={60}
                      max={MOST_TIME}
                      scale={HOUR}
                      placeholder={String(TIME_LIMIT / HOUR)}
                      hint="For pages; link checks and scoring come after"
                      disabled={isRunning}
                      onChange={(value) => set('maxDuration', value)}
                    />
                  </div>
                  <Option
                    label="Check the URLs in the sitemap"
                    hint="Asks for the status of up to 500 the crawl did not reach, so a listed redirect or error shows."
                    checked={options.checkSitemapUrls}
                    disabled={isRunning}
                    onChange={(value) => set('checkSitemapUrls', value)}
                  />
                  <Option
                    label="Also audit sitemap pages no link leads to"
                    hint="Uses page slots the linked pages leave. Off: only their status is checked."
                    checked={options.checkSitemapUrls && options.crawlSitemapUrls}
                    disabled={isRunning || !options.checkSitemapUrls}
                    disabledReason={options.checkSitemapUrls ? undefined : 'Needs the sitemap check above.'}
                    onChange={(value) => set('crawlSitemapUrls', value)}
                  />
                  <Option
                    label="Ignore the site's crawl-delay"
                    hint="Does not wait between pages when robots.txt asks it to. Only on a site you run."
                    checked={options.ignoreCrawlDelay}
                    disabled={isRunning}
                    onChange={(value) => set('ignoreCrawlDelay', value)}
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
                          max={MOST_PAGES}
                          placeholder="no limit"
                          disabled={isRunning}
                          onChange={(value) => set('maxPagesPerHost', value)}
                        />
                      </>
                    )}
                  </div>
                </Group>
              )}

              <Group
                title="Categories"
                note={[`${chosen.length} of ${allCategories.length}`, categories && `${chosenWeight}% of the score`].filter(Boolean).join(' · ')}
              >
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-0.5">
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
              </Group>

              <Group title="Other">
                <Option
                  label="Staging site"
                  hint="Kept out of search on purpose: crawls past robots.txt and waives its and noindex's score caps, listed with the result."
                  checked={options.staging}
                  disabled={isRunning}
                  onChange={(value) => set('staging', value)}
                />
                <Option
                  label="Check external links again"
                  hint="Asks every outbound link afresh, not from the answers of earlier runs."
                  checked={options.refresh}
                  disabled={isRunning}
                  onChange={(value) => set('refresh', value)}
                />
                <Option
                  label="Save to history"
                  hint="Keeps the result, to open it again and compare it."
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
              </Group>
            </div>
          </Disclosure>
        </div>
      </div>

      {/* Needed once in a while, so behind one button rather than in a column of their own */}
      <ToolbarActions>
        <Popover label="Project settings and command" button={<MoreIcon />} className="toolbar-button" align="right" width={400}>
          {() => (
            <div className="p-2 space-y-5">
              {project && <ProjectSettings project={project} onChange={onProjectChange} />}
              <section aria-label="Same run from the terminal">
                <div className="label mb-2">Same run from the terminal</div>
                {/* The desktop app does not come with the CLI */}
                {getHost() !== 'web' && <p className="mb-2 text-xs text-[var(--color-text-muted)]">With the command line tool, installed separately.</p>}
                <Command parts={commandParts} />
              </section>
            </div>
          )}
        </Popover>
      </ToolbarActions>
    </form>
  );
}

function MoreIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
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

/** Categories a closed row names before it only counts them */
const NAMED_CATEGORIES = 3;

/** A titled part of the open row */
function Group({ id, title, note, children }: { id?: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="mt-3 pt-4 border-t border-[var(--color-border)] min-w-0">
      <h3 className="flex items-baseline gap-2.5 pb-1.5 text-sm font-medium" style={{ color: 'var(--color-text)' }}>
        {title}
        {note && <span className="figure ml-auto text-xs font-normal text-[var(--color-text-muted)]">{note}</span>}
      </h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

/**
 * A row that opens in place. Closed, it names what differs from the default,
 * never cut off, so a setting chosen inside it is never out of sight.
 */
function Disclosure({ title, changes, open, onToggle, children }: { title: string; changes: string[]; open: boolean; onToggle: () => void; children: ReactNode }) {
  const bodyId = useId();
  return (
    <section className="border-b border-[var(--color-border)] min-w-0" aria-label={title}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={onToggle}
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
          <span className="figure ml-auto min-w-0 text-right text-xs text-[var(--color-text-muted)]">
            {changes.length === 0 && 'all at their defaults'}
            {changes.map((change, i) => (
              <Fragment key={change}>
                <strong className="font-medium text-[var(--color-text)]">{change}</strong>
                {/* The dot stays at the end of a line that wraps */}
                {i < changes.length - 1 && '\u00a0· '}
              </Fragment>
            ))}
          </span>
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

/** One of the two things a run can cover: a radio button, its name and what it comes to on one line */
function Choice({ label, hint, checked, disabled, onChoose }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChoose: () => void }) {
  return (
    <label
      className="flex items-start gap-2.5 rounded-[4px] px-2 py-1.5 -mx-2 transition-colors hover:bg-[var(--color-bg-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-accent)]"
      style={{ opacity: disabled ? 0.55 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      <input type="radio" name="audit-scope" checked={checked} disabled={disabled} onChange={onChoose} className="sr-only" />
      <span
        aria-hidden="true"
        className="mt-0.5 shrink-0 w-4 h-4 grid place-items-center rounded-full border transition-colors bg-[var(--color-bg-elevated)]"
        style={{ borderColor: checked ? 'var(--color-accent)' : 'var(--color-border-control)' }}
      >
        {checked && <span className="w-2 h-2 rounded-full bg-[var(--color-accent)]" />}
      </span>
      <span className="min-w-0 sm:flex sm:items-baseline">
        <span className="block sm:w-32 shrink-0 text-sm leading-5 font-medium text-[var(--color-text)]">{label}</span>
        {/* Said with the button, not after it */}
        <span className="sr-only">, </span>
        <span className="block text-[13px] leading-5 text-[var(--color-text-secondary)]">{hint}</span>
      </span>
    </label>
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
  note,
  checked,
  disabled,
  disabledReason,
  onChange,
}: {
  label: string;
  hint: string;
  /** What it comes to in this run */
  note?: string;
  checked: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className="flex items-start gap-2.5 rounded-[4px] px-2 py-1.5 -mx-2 transition-colors hover:bg-[var(--color-bg-hover)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-accent)]"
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
        <span className="block text-xs leading-snug mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
          {disabled && disabledReason ? disabledReason : hint}
        </span>
        {note && <span className="block text-xs leading-snug mt-0.5 text-[var(--color-text-secondary)]">{note}</span>}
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
  /** How many of `value` make one of what is typed: 3,600 for hours of a value in seconds */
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
  // Half a name is not a mistake yet
  const [typing, setTyping] = useState(false);
  const wrong = value.find((host) => hostPatternProblem(host) !== null);
  const hintId = useId();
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
          setTyping(true);
          onChange(event.target.value.split(/[\s,]+/).filter(Boolean));
        }}
        onBlur={() => setTyping(false)}
        aria-invalid={wrong !== undefined || undefined}
        aria-describedby={wrong !== undefined && !typing ? hintId : undefined}
        className="w-full h-8 px-2 rounded-[4px] border border-[var(--color-border-control)] bg-[var(--color-bg-elevated)] font-mono text-[13px] focus:outline-none focus:border-[var(--color-text)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text)_12%,transparent)] disabled:cursor-not-allowed"
        style={{ color: 'var(--color-text)' }}
      />
      {wrong !== undefined && !typing && (
        <span id={hintId} className="block mt-1 text-[11px] text-[var(--color-fail)] [overflow-wrap:anywhere]">
          "{wrong}" {hostPatternProblem(wrong)}
        </span>
      )}
    </label>
  );
}
