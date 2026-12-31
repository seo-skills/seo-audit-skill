/**
 * A rule, its options, and the result it returns for one page.
 */
import type { AuditContext } from './audit-context.js';

/**
 * Rule execution status.
 *
 * `not-measured` is a real status rather than a sentinel. It used to be encoded
 * as `status: 'warn'` with `weight: 0`, recovered by testing the weight — so
 * every consumer that branched on status alone (the markdown and LLM reporters
 * among them) reported checks that never ran as genuine warnings.
 *
 * Note for anyone reading stored history: three encodings exist in the
 * database. See `isNotMeasured()`.
 */
export type RuleStatus = 'pass' | 'warn' | 'fail' | 'not-measured';

/**
 * Every address a finding counted, where its details list only the first few:
 * stored so that two audits can be compared address by address. A symbol, so no
 * report, JSON document or agent gets the longer list.
 */
export const ALL_ADDRESSES: unique symbol = Symbol('all addresses');

/**
 * Result returned by an individual audit rule
 */
export interface RuleResult {
  /** Rule identifier */
  ruleId: string;
  /** Pass/warn/fail status */
  status: RuleStatus;
  /** Human-readable result message */
  message: string;
  /** Additional details about the result */
  details?: Record<string, unknown>;
  /** Status score: 100 for pass, 50 for warn, 0 for fail */
  score: number;
  /**
   * The declared weight of the rule that produced this result, used to weight
   * the category average. Injected by the Auditor from `AuditRule.weight`;
   * results built by hand fall back to weight 1.
   */
  weight?: number;
  /**
   * Set when `[rules.override]` named this rule. Changes ranking, report
   * placement and CI gating; never `status`, `score` or `weight`.
   */
  overridden?: RuleOverrideMark;
  /** Why a `not-measured` result took no reading; see {@link NotMeasuredReason} */
  reason?: NotMeasuredReason;
  /** From an advisory rule: reported, not counted in the score */
  advisory?: boolean;
  /** See {@link ALL_ADDRESSES}; set with `withAllAddresses()` */
  [ALL_ADDRESSES]?: readonly string[];
}

/** Where an overridden finding ranks; `ignore` hides it from reports but not from JSON */
export type OverridePriority = 'high' | 'normal' | 'low' | 'ignore';

/** What `[rules.override]` changed about one rule's results */
export interface RuleOverrideMark {
  priority?: OverridePriority;
  /** A `fail` from this rule exits 1 whatever the score */
  failCi?: boolean;
}

/**
 * Definition of an audit rule
 */
export interface AuditRule {
  /** Unique rule identifier */
  id: string;
  /** Human-readable rule name */
  name: string;
  /** Description of what this rule checks */
  description: string;
  /** Category this rule belongs to */
  category: string;
  /** Weight within the category (0-100) */
  weight: number;
  /**
   * Options this rule reads, set per project under `rule_options."<id>"`.
   * Declared here so the config can be checked against them and `explain`
   * can list them; a key the rule does not declare is a config error.
   */
  options?: Record<string, RuleOptionSpec>;
  /**
   * Shown in every report, with an "Advisory" chip, but not counted in the
   * score yet. New rules start advisory and are promoted once their
   * verdicts have been checked on real sites.
   */
  advisory?: boolean;
  /**
   * An advisory rule that stays advisory: a note about the page, reported
   * and never counted in the score, rather than a new check waiting to be
   * promoted. `explain` and the report chips say so instead of "not counted
   * yet". Only meaningful with `advisory: true`.
   */
  informational?: boolean;
  /**
   * Needs a browser render (`--cwv`). Without one the auditor reports the
   * rule not measured, reason `needs-render`, without running it, and the
   * console says how many checks a render would add.
   */
  requiresRender?: boolean;
  /**
   * Judged only on a run that renders, and optional: a run that did
   * not ask for a render reports the rule not measured, reason
   * `not-requested`, without running it (a CI gate treats that as nothing to
   * find and names the rule in `gate.skipped`). A render that was asked for
   * and failed is `could-not-verify`, as for `requiresRender`.
   */
  renderOptional?: boolean;
  /**
   * Function that executes the rule and returns a result. The Auditor
   * always passes `options`: the rule's declared options, defaults merged
   * with the project's `rule_options`. A direct call (a test) may leave it
   * out, so a rule reads it through `readRuleOptions`.
   */
  run: (context: AuditContext, options?: RuleOptionValues) => RuleResult | Promise<RuleResult>;
}

/** One option a rule declares */
export interface RuleOptionSpec {
  type: 'number' | 'string' | 'boolean' | 'string[]';
  default: number | string | boolean | string[];
  /** Inclusive bounds, for numbers */
  min?: number;
  max?: number;
  description: string;
}

/** A rule's effective options: declared defaults merged with `rule_options` */
export type RuleOptionValues = Readonly<Record<string, number | string | boolean | readonly string[]>>;

/**
 * Why a check took no reading.
 *
 * - `not-applicable`: nothing to check on this page (the pattern is absent).
 * - `not-compared`: a cross-page check skipped this page on purpose
 *   (noindex, canonicalised elsewhere, paginated).
 * - `needs-render`: needs a browser render that this run did not do.
 * - `not-requested`: an optional reading this run did not ask for
 *   (`perf-http2`, judged only on a rendered run). Unlike `needs-render`, the
 *   check had a heuristic stand-in that is no longer scored; nothing is missing.
 * - `could-not-verify`: an outside resource could not be fetched reliably.
 * - `probe-failed`: the in-page script that measures it failed.
 * - `disabled`: turned off in the config.
 * - `unsupported`: the engine running this audit cannot do it.
 * - `rule-error`: the check itself crashed.
 *
 * `not-applicable`, `not-compared` and `not-requested` mean "nothing was
 * wrong to find"; the rest mean "could not look", which a CI gate must not
 * read as a pass. A gate satisfied by `not-requested` is still named, in
 * `gate.skipped`, so the pass is never silent.
 */
export type NotMeasuredReason =
  | 'not-applicable'
  | 'not-compared'
  | 'needs-render'
  | 'not-requested'
  | 'needs-crawl'
  | 'could-not-verify'
  | 'probe-failed'
  | 'disabled'
  | 'unsupported'
  | 'rule-error';
