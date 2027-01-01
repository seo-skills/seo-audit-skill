import type { AuditContext, AuditRule, RuleOptionValues, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured, readRuleOptions } from '../define-rule.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import type { AxeResult, AxeViolation } from '../../render/axe.js';
import { contrastPairsOf, describePair } from '../../shared/contrast-pairs.js';
import { counted } from '../count.js';

/**
 * axe rules a static SEOmator rule also answers. Accessibility rules whose
 * HTML check tests the same thing as their axe ids score axe's verdict when a
 * render ran axe (see `withAxeVerdict`, `axeVerdict` and `AXE_VERDICT_IDS`);
 * the rest keep their own verdict, read from the HTML. The grouped rules
 * report those others' rendered violations too, at most as a warning,
 * because a problem a script put in the page never reaches the static rule.
 */
export const AXE_STATIC_EQUIVALENTS: Record<string, string> = {
  accesskeys: 'a11y-accesskey-unique',
  'aria-hidden-body': 'a11y-aria-hidden-body',
  'aria-hidden-focus': 'a11y-aria-hidden-focusable',
  'aria-required-children': 'a11y-aria-required',
  'aria-required-parent': 'a11y-aria-required',
  'aria-roles': 'a11y-aria-valid',
  'aria-valid-attr': 'a11y-aria-valid',
  'aria-command-name': 'a11y-aria-labels',
  'aria-input-field-name': 'a11y-aria-labels',
  'aria-toggle-field-name': 'a11y-aria-labels',
  'link-name': 'a11y-aria-labels',
  'autocomplete-valid': 'a11y-autocomplete',
  'button-name': 'a11y-button-name',
  'input-button-name': 'a11y-button-name',
  'color-contrast': 'a11y-color-contrast',
  'duplicate-id-aria': 'a11y-duplicate-id',
  'empty-heading': 'a11y-empty-heading',
  'form-field-multiple-labels': 'a11y-form-multiple-labels',
  'heading-order': 'a11y-heading-order',
  'identical-links-same-purpose': 'a11y-identical-links-purpose',
  'frame-title': 'a11y-iframe-title',
  'input-image-alt': 'a11y-input-image-alt',
  label: 'a11y-form-labels',
  'select-name': 'a11y-form-labels',
  'label-content-name-mismatch': 'a11y-label-name-mismatch',
  'landmark-one-main': 'a11y-main-landmark',
  list: 'a11y-list-structure',
  listitem: 'a11y-list-structure',
  'object-alt': 'a11y-object-alt',
  'presentation-role-conflict': 'a11y-presentation-role-conflict',
  'image-redundant-alt': 'a11y-redundant-alt',
  'skip-link': 'a11y-skip-link',
  bypass: 'a11y-skip-link',
  'svg-img-alt': 'a11y-svg-img-alt',
  'th-has-data-cells': 'a11y-table-headers',
  'td-headers-attr': 'a11y-table-headers',
  'target-size': 'a11y-touch-targets',
  'valid-lang': 'a11y-valid-lang-element',
  'video-caption': 'a11y-video-captions',
  'html-xml-lang-mismatch': 'a11y-xml-lang-mismatch',
  'meta-viewport': 'a11y-zoom-disabled',
  'meta-viewport-large': 'a11y-zoom-disabled',
  'image-alt': 'images-alt-present',
  'document-title': 'core-title-present',
  'html-has-lang': 'i18n-lang-attribute',
  'page-has-heading-one': 'core-h1-present',
  'meta-refresh': 'redirect-meta-refresh',
  'meta-refresh-no-exceptions': 'redirect-meta-refresh',
  tabindex: 'a11y-tabindex-positive',
};

/** The grouped rules, by WCAG area. An axe id in none of them goes to "other". */
const GROUPS: Array<{ key: string; name: string; area: string; ids: string[] }> = [
  { key: 'names', name: 'Accessible Names (axe)', area: 'names and labels', ids: ['area-alt', 'role-img-alt', 'summary-name', 'label-title-only', 'aria-dialog-name', 'aria-meter-name', 'aria-progressbar-name', 'aria-tooltip-name', 'aria-treeitem-name', 'aria-tab-name'] },
  { key: 'landmarks', name: 'Landmarks (axe)', area: 'landmarks', ids: ['region', 'landmark-banner-is-top-level', 'landmark-contentinfo-is-top-level', 'landmark-main-is-top-level', 'landmark-no-duplicate-banner', 'landmark-no-duplicate-contentinfo', 'landmark-no-duplicate-main', 'landmark-unique'] },
  { key: 'keyboard', name: 'Keyboard and Focus (axe)', area: 'keyboard and focus', ids: ['scrollable-region-focusable', 'nested-interactive', 'frame-focusable-content'] },
  { key: 'tables', name: 'Tables (axe)', area: 'tables', ids: ['empty-table-header', 'scope-attr-valid', 'table-duplicate-name'] },
  { key: 'lists', name: 'Lists (axe)', area: 'lists', ids: ['definition-list', 'dlitem'] },
  { key: 'media', name: 'Media and Motion (axe)', area: 'media and motion', ids: ['no-autoplay-audio', 'blink', 'marquee'] },
  { key: 'frames', name: 'Frames (axe)', area: 'frames', ids: ['frame-tested', 'frame-title-unique'] },
  { key: 'aria', name: 'ARIA Validity (axe)', area: 'ARIA validity', ids: ['aria-allowed-attr', 'aria-allowed-role', 'aria-braille-equivalent', 'aria-conditional-attr', 'aria-deprecated-role', 'aria-prohibited-attr', 'aria-required-attr', 'aria-valid-attr-value', 'aria-text'] },
  { key: 'language', name: 'Document Language (axe)', area: 'document language', ids: ['html-lang-valid'] },
  { key: 'other', name: 'Other Accessibility (axe)', area: 'other', ids: [] },
];

const GROUPED = new Set(GROUPS.flatMap((g) => g.ids));
const SERIOUS = new Set(['serious', 'critical']);

/**
 * Accessibility rules that score axe's verdict on their axe ids when a render
 * ran axe, with the area their messages name.
 *
 * axe-core evaluates the page users get, with computed names, visibility and
 * focus, and its stated aim is "zero false positives" (axe-core README); a
 * check of the HTML source guesses. Lighthouse scores these same axe ids
 * directly. So where the HTML check tests exactly what its axe ids test, a
 * rendered page gets axe's answer, and the HTML check's answer stays in the
 * details with whether the two agreed. A rule whose HTML check covers more
 * than its axe ids (html as well as body, buttons as well as links, a
 * transcript as well as captions, a skip link where axe accepts any way to
 * bypass, duplicate ids axe no longer checks) keeps its own verdict: taking
 * axe's would drop what only it tests. Rules outside accessibility that own
 * an axe id (images, title, h1, lang, meta refresh) judge a search harm and
 * keep theirs too. a11y-color-contrast and a11y-touch-targets read axe
 * through `axeVerdict` themselves.
 *
 * Every axe id listed here must be one axe can report as a violation, since
 * the probe keeps violations, and of the "needs review" results two others only. `form-field-multiple-labels` and
 * `identical-links-same-purpose` are not: axe-core reports two visible
 * labels, and same-text links to different pages, as "needs review" and
 * never as violations, so taking axe's verdict would pass every page.
 * a11y-form-multiple-labels and a11y-identical-links-purpose keep their HTML
 * check.
 */
const AXE_VERDICT_AREAS: Record<string, string> = {
  'a11y-accesskey-unique': 'accesskey',
  'a11y-aria-hidden-focusable': 'aria-hidden focus',
  'a11y-aria-required': 'required ARIA parent and child',
  'a11y-aria-valid': 'ARIA role and attribute name',
  'a11y-empty-heading': 'empty heading',
  'a11y-heading-order': 'heading order',
  'a11y-iframe-title': 'frame title',
  'a11y-input-image-alt': 'image button name',
  'a11y-label-name-mismatch': 'label and name mismatch',
  'a11y-object-alt': 'object text alternative',
  'a11y-presentation-role-conflict': 'presentation role',
  'a11y-svg-img-alt': 'SVG image name',
  'a11y-valid-lang-element': 'lang attribute',
  'a11y-xml-lang-mismatch': 'lang and xml:lang',
  'a11y-zoom-disabled': 'zoom',
  'a11y-tabindex-positive': 'tabindex',
};

/** The axe ids a static rule owns */
function axeIdsOf(ruleId: string): string[] {
  return Object.entries(AXE_STATIC_EQUIVALENTS)
    .filter(([, owner]) => owner === ruleId)
    .map(([axeId]) => axeId);
}

/** axe ids whose static rule reports axe's own verdict when a render ran */
export const AXE_VERDICT_IDS: ReadonlySet<string> = new Set([
  'color-contrast',
  'target-size',
  ...Object.keys(AXE_VERDICT_AREAS).flatMap(axeIdsOf),
]);

/**
 * The group that shows each statically covered axe id's rendered
 * violations, by WCAG area; an id not listed shows under "other".
 */
const STATIC_ID_GROUP: Record<string, string> = {
  'aria-command-name': 'names',
  'aria-input-field-name': 'names',
  'aria-toggle-field-name': 'names',
  'link-name': 'names',
  'button-name': 'names',
  'input-button-name': 'names',
  'input-image-alt': 'names',
  label: 'names',
  'select-name': 'names',
  'label-content-name-mismatch': 'names',
  'form-field-multiple-labels': 'names',
  'object-alt': 'names',
  'svg-img-alt': 'names',
  'image-alt': 'names',
  'image-redundant-alt': 'names',
  'landmark-one-main': 'landmarks',
  accesskeys: 'keyboard',
  'aria-hidden-focus': 'keyboard',
  'skip-link': 'keyboard',
  bypass: 'keyboard',
  tabindex: 'keyboard',
  'th-has-data-cells': 'tables',
  'td-headers-attr': 'tables',
  list: 'lists',
  listitem: 'lists',
  'video-caption': 'media',
  'frame-title': 'frames',
  'aria-hidden-body': 'aria',
  'aria-required-children': 'aria',
  'aria-required-parent': 'aria',
  'aria-roles': 'aria',
  'aria-valid-attr': 'aria',
  'duplicate-id-aria': 'aria',
  'presentation-role-conflict': 'aria',
  'valid-lang': 'language',
  'html-xml-lang-mismatch': 'language',
  'html-has-lang': 'language',
};

/** The group a statically covered axe id's violations show under */
function staticGroupOf(axeId: string): string {
  return STATIC_ID_GROUP[axeId] ?? 'other';
}

/**
 * Whether bot protection answered the browser in place of the site: axe then
 * read the page of the service. Its scripts can stand on the site's own pages
 * too, which have a heading or a link, and a check of the browser has neither.
 */
function isProtectionRender({ rendered$, renderedHtml, headers }: AuditContext): boolean {
  if (!rendered$ || !renderedHtml || rendered$('h1, a[href]').length > 0) return false;
  // The status of the browser's own request is not kept, so one that such a page is sent with stands in for it
  const { 'cf-mitigated': _, 'x-amzn-waf-action': __, ...others } = headers;
  return isBotProtection({ statusCode: 403, headers: others, html: renderedHtml });
}

function axeResult(context: AuditContext): AxeResult | undefined {
  if (isProtectionRender(context)) return undefined;
  const axe = context.probes?.['axe'] as AxeResult | undefined;
  return axe && Array.isArray(axe.violations) ? axe : undefined;
}

/** Level AAA alone, such as 7:1 contrast: WCAG does not recommend it as a rule for whole sites */
const isEnhanced = (v: AxeViolation): boolean => v.tags.some((tag) => /^wcag2\d?aaa$/.test(tag));

/** A finding from axe violations: serious or critical fails, the rest warn, as does what only level AAA asks for */
function fromViolations(ruleId: string, version: string, area: string, violations: AxeViolation[]): RuleResult {
  if (violations.length === 0) {
    return pass(ruleId, `axe ${version} found no ${area} problems in the rendered page`, { engine: `axe-core ${version}` });
  }
  // What a site can choose to meet comes after what it is expected to
  const ordered = [...violations].sort((a, b) => Number(isEnhanced(a)) - Number(isEnhanced(b)));
  const findings = ordered.map((v) => ({ axeRule: v.id, impact: v.impact, wcag: v.tags, help: v.help, helpUrl: v.helpUrl, elements: v.nodes, ...(v.colors && { colors: v.colors }), examples: v.targets }));
  const message = `axe found ${area} problems: ${ordered.map((v) => `${v.id} (${v.impact ?? 'unrated'}${isEnhanced(v) ? ', beyond WCAG AA: level AAA' : ''}, ${v.nodes} element${v.nodes === 1 ? '' : 's'})`).join('; ')}`;
  const details = { engine: `axe-core ${version}`, violations: findings };
  return violations.some((v) => v.impact && SERIOUS.has(v.impact) && !isEnhanced(v)) ? fail(ruleId, message, details) : warn(ruleId, message, details);
}

/**
 * Add the rendered violations of axe rules a static rule also covers.
 *
 * They raise a group to a warning at most: the verdict from the group's own
 * violations stands (a serious one still fails), so a `fail_ci` gate on a
 * group fails only where it did before. The static rule's verdict is its own
 * business. The message names the first affected element, because an agent
 * reading the findings list never sees the details.
 */
function withStaticViolations(result: RuleResult, area: string, violations: AxeViolation[]): RuleResult {
  if (violations.length === 0) return result;
  const listed = violations.map((v) => ({
    axeRule: v.id,
    staticRule: AXE_STATIC_EQUIVALENTS[v.id],
    impact: v.impact,
    wcag: v.tags,
    help: v.help,
    helpUrl: v.helpUrl,
    elements: v.nodes,
    examples: v.targets,
  }));
  const named = violations
    .map((v) => `${v.id} (${v.nodes} element${v.nodes === 1 ? '' : 's'}${v.targets[0] ? `, first ${v.targets[0]}` : ''})`)
    .join('; ');
  const details = { ...result.details, staticRuleViolations: listed };
  if (result.status === 'pass') {
    return warn(result.ruleId, `axe found ${area} problems in the rendered page, of kinds the HTML checks look for too: ${named}`, details);
  }
  return { ...result, message: `${result.message}; also, of kinds the HTML checks look for too: ${named}`, details };
}

/** What a check found that a person has to confirm, in words for each */
const REVIEW: Record<string, string> = {
  'frame-title-unique': 'frames with the same title: give each its own where what they show differs',
  'no-autoplay-audio': 'media that plays by itself for over 3 seconds with no controls: check whether it has sound',
};

/** Add what axe leaves to a person's judgement. It raises a group to a warning at most */
function withReview(result: RuleResult, reviews: AxeViolation[]): RuleResult {
  if (reviews.length === 0) return result;
  const named = reviews
    .map((v) => `${v.id} (${v.nodes} element${v.nodes === 1 ? '' : 's'}${v.targets[0] ? `, first ${v.targets[0]}` : ''}), ${REVIEW[v.id] ?? v.help}`)
    .join('; ');
  const details = {
    ...result.details,
    needsReview: reviews.map((v) => ({ axeRule: v.id, impact: v.impact, wcag: v.tags, help: v.help, helpUrl: v.helpUrl, elements: v.nodes, examples: v.targets })),
  };
  if (result.status === 'pass') return warn(result.ruleId, `axe asks for a look at the rendered page: ${named}`, details);
  return { ...result, message: `${result.message}; also, for a look: ${named}`, details };
}

/**
 * axe's answer for a static rule, when a render ran axe; null otherwise, so
 * the rule falls back to its own heuristic. The heuristic reads the source
 * and guesses; axe reads computed styles and layout.
 */
export function axeVerdict(context: AuditContext, ruleId: string, axeId: string, area: string): RuleResult | null {
  const axe = axeResult(context);
  if (!axe) return null;
  const result = fromViolations(ruleId, axe.version, area, axe.violations.filter((v) => v.id === axeId));
  const [first, ...others] = contrastPairsOf(result.details);
  if (!first) return result;
  return { ...result, message: `${result.message}; colours: ${describePair(first)}${others.length > 0 ? ` and ${counted(others.length, 'more pair')}` : ''}` };
}

/**
 * Wrap an accessibility rule so that, when a render ran axe, it scores axe's
 * verdict on the axe ids it owns (any serious or critical violation fails,
 * others warn) and keeps its own HTML check in `details.staticCheck`, with
 * `details.staticAgrees`. Without axe it answers from the HTML, as before.
 *
 * Its `disable_axe_rules` option leaves known exceptions out of axe's
 * verdict, as the grouped rules' option of the same name does there; with
 * every axe id it owns left out, it answers from the HTML.
 */
export function withAxeVerdict(rule: AuditRule): AuditRule {
  const area = AXE_VERDICT_AREAS[rule.id];
  const ids = axeIdsOf(rule.id);
  if (!area || ids.length === 0) throw new Error(`${rule.id} does not take axe's verdict`);
  const wrapped: AuditRule = {
    ...rule,
    options: {
      ...rule.options,
      disable_axe_rules: {
        type: 'string[]',
        default: [],
        description: `axe rule ids (${ids.join(', ')}) to leave out of axe's verdict, for known exceptions; with all of them left out, the HTML check decides`,
      },
    },
    run: async (context: AuditContext, options?: RuleOptionValues) => {
      const axe = axeResult(context);
      const disabled = new Set(readRuleOptions(wrapped, options).disable_axe_rules as string[]);
      const judged = ids.filter((id) => !disabled.has(id));
      if (!axe || judged.length === 0) return rule.run(context, options);
      let staticCheck: { status: RuleResult['status']; message: string };
      try {
        const own = await rule.run(context, options);
        staticCheck = { status: own.status, message: own.message };
      } catch (error) {
        staticCheck = { status: 'not-measured', message: `The HTML check failed to run: ${error instanceof Error ? error.message : 'Unknown error'}` };
      }
      const measured = fromViolations(rule.id, axe.version, area, axe.violations.filter((v) => judged.includes(v.id)));
      return {
        ...measured,
        details: { ...measured.details, staticCheck, staticAgrees: staticCheck.status === measured.status },
      };
    },
  };
  return wrapped;
}

/** `<blink>` and `<marquee>` move what they hold: with nothing in any of them on the page, nothing moves */
function movesNothing({ rendered$, $ }: AuditContext, axeId: string): boolean {
  if (axeId !== 'blink' && axeId !== 'marquee') return false;
  const page = rendered$ ?? $;
  const found = page(axeId).toArray();
  return found.length > 0 && found.every((el) => page(el).text().trim() === '' && page(el).children().length === 0);
}

function groupRule(group: (typeof GROUPS)[number]): AuditRule {
  const id = `a11y-axe-${group.key}`;
  const rule: AuditRule = defineRule({
    id,
    name: group.name,
    description:
      group.key === 'other'
        ? 'Accessibility problems axe-core finds in the rendered page outside the other groups'
        : `Accessibility problems with ${group.area}, found by axe-core in the rendered page`,
    category: 'a11y',
    weight: 3,
    advisory: true,
    requiresRender: true,
    options: {
      disable_axe_rules: {
        type: 'string[]',
        default: [],
        description: 'axe rule ids to leave out, for known exceptions',
      },
    },
    run: (context: AuditContext, options?: RuleOptionValues) => {
      const axe = axeResult(context);
      if (!axe && isProtectionRender(context)) {
        return notMeasured(id, 'Bot protection answered the browser in place of the site, so its pages were not checked', undefined, 'could-not-verify');
      }
      if (!axe) {
        return notMeasured(id, 'The accessibility engine did not run in this render', undefined, 'probe-failed');
      }
      const disabled = new Set(readRuleOptions(rule, options).disable_axe_rules as string[]);
      const mine = axe.violations.filter((v) => {
        if (disabled.has(v.id) || AXE_STATIC_EQUIVALENTS[v.id] || movesNothing(context, v.id)) return false;
        return group.key === 'other' ? !GROUPED.has(v.id) : group.ids.includes(v.id);
      });
      const alsoStatic = axe.violations.filter(
        (v) =>
          !disabled.has(v.id) &&
          AXE_STATIC_EQUIVALENTS[v.id] !== undefined &&
          !AXE_VERDICT_IDS.has(v.id) &&
          staticGroupOf(v.id) === group.key
      );
      const toReview = (axe.needsReview ?? []).filter((v) => group.ids.includes(v.id) && !disabled.has(v.id));
      return withReview(withStaticViolations(fromViolations(id, axe.version, group.area, mine), group.area, alsoStatic), toReview);
    },
  });
  return rule;
}

export const axeGroupRules: AuditRule[] = GROUPS.map(groupRule);
