/**
 * Runs rules over one page: category by category, telling the caller as it goes.
 */
import { ALL_ADDRESSES, type AuditContext, type AuditRule, type CategoryResult, type RuleResult } from '../types.js';
import { redactUserinfo, redactUserinfoDeep, stripUserinfo } from '../crawler/url-filter.js';
import { replayScope } from '../net/replay.js';
import { isBotProtection } from '../pages/bot-protection.js';
import { ERROR_PAGE_RULES, isErrorPage } from '../pages/error-pages.js';
import { instantRefreshTarget, NOT_ASKED_OF_REFRESH } from '../pages/refresh-pages.js';
import { runOnPage } from './rendered-verdict.js';
import { isVerificationFile } from '../pages/verification-file.js';
import { isBareShell, NOT_KNOWN_OF_SHELL } from '../pages/script-shell.js';
import { notMeasured, RENDER_NOT_REQUESTED } from '../rules/define-rule.js';
import { getRulesByCategory } from '../rules/registry.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { rethrowIfAborted, throwIfAborted } from '../shared/errors.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { RuleSelection } from './rule-selection.js';
import { pageOnlyViews, SITE_RULES } from './site-rules.js';

/**
 * Which of a page's rules to run: all of them, only those that read the page
 * alone (while the crawl runs), or those left for when it is over. The second
 * notes what is `left`, and says how long its rules computed.
 */
export type RulePhase =
  | { kind: 'all' }
  | { kind: 'page'; left: Set<string>; onComputed: (ms: number) => void }
  | { kind: 'site'; left: ReadonlySet<string> };

/** Let the event loop answer what is waiting before more computing */
export const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export class RuleRunner {
  constructor(
    private readonly rules: RuleSelection,
    private readonly options: Pick<
      ResolvedAuditorOptions,
      'measureCwv' | 'signal' | 'onCategoryStart' | 'onCategoryComplete' | 'onRuleComplete'
    >
  ) {}

  /** Run the audited categories' rules on a page, one category after another */
  async runCategories(context: AuditContext, phase: RulePhase): Promise<CategoryResult[]> {
    const results: CategoryResult[] = [];
    const views = phase.kind === 'page' ? pageOnlyViews(context) : undefined;
    let busyMs = 0;

    for (const category of this.rules.categories) {
      throwIfAborted(this.options.signal);

      const enabled = this.rules.enabledIn(category.id);
      // An answer that is an error is judged as one, not as a page of content,
      // and so is a protection page, which may come with 202
      const isError = isErrorPage(context) || isBotProtection(context);

      // A category with every rule filtered out is not a category that scored
      // zero. calculateCategoryScore([]) returns 0, so keeping it would drag
      // the overall score down and report a narrower audit as a catastrophic
      // one. Dropping it lets calculateOverallScore renormalise over the
      // categories that actually ran.
      // Advisory rules do not count toward the score, so a category with
      // nothing else in it would score 0 at its full weight: dropped the same
      // way, so adding an advisory rule never moves the overall score.
      const runs = enabled.length > 0 && !enabled.every((rule) => rule.advisory);
      // Told once a page: a page scored in two parts reports its categories
      // when the first part runs
      const announce = phase.kind !== 'site';
      if (announce) this.options.onCategoryStart(category.id, category.name);
      if (!runs) continue;

      const rules = enabled.filter((rule) => {
        if (isError && !ERROR_PAGE_RULES.has(rule.id)) return false;
        if (phase.kind === 'all') return true;
        if (phase.kind === 'site') return phase.left.has(rule.id);
        if (!SITE_RULES.has(rule.id)) return true;
        phase.left.add(rule.id);
        return false;
      });
      if (rules.length === 0 && (isError || phase.kind === 'site')) continue;

      // A category's rules run together: they read the context and never
      // write it, and their requests share the run's limits. Results keep
      // the rules' order whatever order they finish in.
      const started = performance.now();
      const ruleResults = (
        await Promise.all(
          rules.map(async (rule) => {
            const result = await this.runRule(rule, context, views?.());
            if (!result && phase.kind === 'page') phase.left.add(rule.id);
            return result;
          })
        )
      ).filter((result) => result !== undefined);
      busyMs += performance.now() - started;

      // Build category result
      const categoryResult = buildCategoryResult(category.id, ruleResults);
      results.push(categoryResult);

      // Notify complete
      if (announce) this.options.onCategoryComplete(category.id, category.name, categoryResult);

      // Between categories everything else gets its turn: during a crawl a
      // response that waits for a whole page's rules would be timed late, and
      // after it the desktop window and the dashboard would not answer until
      // every page is scored
      await nextTurn();
    }

    if (phase.kind === 'page') phase.onComputed(busyMs);
    return results;
  }

  /**
   * Run one rule on one page; a crash is a not-measured result, a cancel is
   * thrown. Given a page-only `watch` (see `site-rules.ts`), a rule that
   * reached for site data returns undefined: it has to run again at the end.
   */
  private async runRule(rule: AuditRule, context: AuditContext): Promise<RuleResult>;
  private async runRule(
    rule: AuditRule,
    context: AuditContext,
    watch: ReturnType<ReturnType<typeof pageOnlyViews>> | undefined
  ): Promise<RuleResult | undefined>;
  private async runRule(
    rule: AuditRule,
    context: AuditContext,
    watch?: ReturnType<ReturnType<typeof pageOnlyViews>>
  ): Promise<RuleResult | undefined> {
    // A render-only rule on a page with no render: not measured, without
    // running it, and the same answer from every such rule
    // A render-optional rule likewise, except that a run which did not ask
    // for a render has nothing missing: its reason is `not-requested`
    if ((rule.requiresRender || rule.renderOptional) && context.renderedHtml === undefined) {
      const requested = this.options.measureCwv === true;
      const result: RuleResult = {
        ...notMeasured(
          rule.id,
          requested
            ? (context.renderProblem?.message ?? 'The browser render failed for this page')
            : rule.requiresRender
              ? 'Needs a browser render: rerun with --render'
              : RENDER_NOT_REQUESTED,
          { pageUrl: stripUserinfo(context.url) },
          requested ? 'could-not-verify' : rule.requiresRender ? 'needs-render' : 'not-requested'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, result);
      return result;
    }
    // A page that only sends the reader on has no reader of its own
    const goesTo = NOT_ASKED_OF_REFRESH.has(rule.id) ? instantRefreshTarget(context) : undefined;
    if (goesTo !== undefined) {
      const result: RuleResult = {
        ...notMeasured(
          rule.id,
          redactUserinfo(`This page only redirects, by an instant refresh to ${goesTo}; redirect-meta-refresh reports it`),
          { pageUrl: stripUserinfo(context.url) },
          'not-applicable'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, result);
      return result;
    }
    if (NOT_ASKED_OF_REFRESH.has(rule.id) && isVerificationFile(context)) {
      const result: RuleResult = {
        ...notMeasured(
          rule.id,
          'This is the file that proves to Google who owns the site, not a page for readers',
          { pageUrl: stripUserinfo(context.url) },
          'not-applicable'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, result);
      return result;
    }
    // Nor is what is missing from the body known before a script fills it
    if (NOT_KNOWN_OF_SHELL.has(rule.id) && isBareShell(context)) {
      const result: RuleResult = {
        ...notMeasured(
          rule.id,
          'The HTML is a shell that a script fills, and it was not rendered, so what its body holds is not known: rerun with --render',
          { pageUrl: stripUserinfo(context.url) },
          'needs-render'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, result);
      return result;
    }
    // Under replay, a rule whose request had no recording took no reading
    const scope = replayScope('rule');
    try {
      const run = () => runOnPage(rule, watch?.view ?? context, this.rules.optionsFor(rule));
      const result = await (scope ? scope.run(run) : run());
      if (watch?.touchedSite()) return undefined;
      if (scope?.missed) return this.notRecorded(rule, context, scope.missed);
      // Inject ruleId, weight and page URL for consistent tracking.
      // A result that set its own weight keeps it — that is how
      // notMeasured() opts a result out of scoring with weight 0.
      // Results carry a display URL: what was requested, with any
      // `user:password@` dropped. A message or detail naming a linked URL
      // that carries credentials is cleaned the same way, so none reaches
      // the database, a report or an agent.
      const resultWithMeta: RuleResult = {
        ...result,
        message: redactUserinfo(result.message),
        ruleId: rule.id,
        weight: result.weight ?? rule.weight,
        ...(rule.advisory && { advisory: true }),
        ...(result[ALL_ADDRESSES] && { [ALL_ADDRESSES]: redactUserinfoDeep(result[ALL_ADDRESSES]) }),
        details: {
          ...redactUserinfoDeep(result.details),
          pageUrl: stripUserinfo(context.url),
        },
      };
      this.options.onRuleComplete(rule.id, rule.name, resultWithMeta);
      return resultWithMeta;
    } catch (error) {
      // A cancelled run is not a rule failure: stop rather than scoring
      // 332 rules as "execution failed".
      rethrowIfAborted(error, this.options.signal);
      if (watch?.touchedSite()) return undefined;
      if (scope?.missed) return this.notRecorded(rule, context, scope.missed);

      // A check that crashed took no reading. Scoring it as a weighted
      // fail blamed the site for the engine's bug, and let any thrown
      // network or parse error drag the score down.
      const errorResult: RuleResult = {
        ...notMeasured(
          rule.id,
          redactUserinfo(`The check failed to run: ${error instanceof Error ? error.message : 'Unknown error'}`),
          { pageUrl: stripUserinfo(context.url) },
          'rule-error'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, errorResult);
      return errorResult;
    }
  }

  /** A rule that read a request the recordings had no answer for */
  private notRecorded(rule: AuditRule, context: AuditContext, url: string): RuleResult {
    const result: RuleResult = {
      ...notMeasured(rule.id, `Not measured: ${url} has no recording to replay (replay-miss)`, { pageUrl: context.url }, 'could-not-verify'),
      ...(rule.advisory && { advisory: true }),
    };
    this.options.onRuleComplete(rule.id, rule.name, result);
    return result;
  }

  /**
   * Score a URL that is a redirect and no page: the rules that judge the
   * redirect alone, so it counts in the redirect category and nowhere else
   */
  async runRedirectRules(context: AuditContext, ids: ReadonlySet<string>): Promise<CategoryResult[]> {
    const rules = getRulesByCategory('redirect').filter((rule) => ids.has(rule.id) && this.rules.willRun(rule.id));
    if (rules.length === 0) return [];
    return [buildCategoryResult('redirect', await Promise.all(rules.map((rule) => this.runRule(rule, context))))];
  }
}
