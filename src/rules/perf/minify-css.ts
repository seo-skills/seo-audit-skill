import type { AssetInfo, AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { assetContentLength, partitionBySizeKnown, unsizedReason } from './asset-size.js';
import { judgeExternalFromText, MIN_SAVINGS_BYTES } from './minify-external.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

const THRESHOLDS = {
  minBytesToCheck: 500,
  whitespaceRatio: 0.15,
};

/**
 * Thresholds for the external-stylesheet heuristic, used when the render
 * collected no coverage: without the file's text, minification is inferred
 * from size and the absence of a `.min.` marker in the URL.
 */
const EXTERNAL_THRESHOLDS = {
  minBytesToCheck: 2048,
  maxListed: 5,
};

function calculateWhitespaceRatio(text: string): number {
  if (text.length === 0) return 0;

  const newlineCount = (text.match(/\n/g) || []).length;
  const extraSpaces = (text.match(/ {2,}/g) || []).reduce((sum, m) => sum + m.length - 1, 0);
  const tabCount = (text.match(/\t/g) || []).length;

  const wastedChars = newlineCount + extraSpaces + tabCount;
  return wastedChars / text.length;
}

function findCandidateStylesheets(assets: AssetInfo[]): AssetInfo[] {
  return assets.filter(
    (a) =>
      a.resourceType === 'stylesheet' &&
      a.statusCode >= 200 &&
      a.statusCode < 300 &&
      !a.url.split('?')[0].toLowerCase().includes('.min.')
  );
}

function checkInlineCss(context: AuditContext): RuleResult {
  const { $ } = context;

  let totalInlineCss = '';
  let styleTagCount = 0;

  $('style').each((_, el) => {
    const content = $(el).html() || '';
    if (content.trim().length > 0) {
      totalInlineCss += content;
      styleTagCount++;
    }
  });

  const totalBytes = Buffer.byteLength(totalInlineCss, 'utf8');

  const details: Record<string, unknown> = {
    styleTagCount,
    totalBytes,
    thresholds: THRESHOLDS,
  };

  if (totalBytes <= THRESHOLDS.minBytesToCheck) {
    return pass(
      'perf-minify-css',
      styleTagCount === 0
        ? 'No inline CSS found'
        : `Inline CSS is minimal (${totalBytes} bytes across ${counted(styleTagCount, '<style> tag')})`,
      details
    );
  }

  const whitespaceRatio = calculateWhitespaceRatio(totalInlineCss);

  details.whitespaceRatio = Math.round(whitespaceRatio * 1000) / 1000;

  if (whitespaceRatio > THRESHOLDS.whitespaceRatio) {
    const estimatedSavings = Math.round(totalBytes * whitespaceRatio);
    // The limit an external file's saving has to pass
    if (estimatedSavings <= MIN_SAVINGS_BYTES) {
      return pass(
        'perf-minify-css',
        `Inline CSS is not minified, but that would save only ~${estimatedSavings} of its ${totalBytes} bytes`,
        { ...details, estimatedSavingsBytes: estimatedSavings }
      );
    }
    return warn(
      'perf-minify-css',
      `Inline CSS appears unminified (${totalBytes} bytes, ~${Math.round(whitespaceRatio * 100)}% whitespace) — minification could save ~${estimatedSavings} bytes`,
      { ...details, estimatedSavingsBytes: estimatedSavings }
    );
  }

  return pass(
    'perf-minify-css',
    `Inline CSS is minified (${totalBytes} bytes, ${Math.round(whitespaceRatio * 100)}% whitespace)`,
    details
  );
}

/**
 * Inline CSS is checked directly (whitespace ratio). External stylesheets
 * are judged from their own text when the render collected coverage (see
 * `minify-external.ts`). A render without coverage leaves only the
 * heuristic: large external stylesheets served from URLs without a `.min.`
 * marker are flagged as suspects.
 */
export const minifyCssRule = defineRule({
  id: 'perf-minify-css',
  name: 'Minify Inline CSS',
  description:
    'Checks if inline CSS in <style> tags appears to be minified, and whether external stylesheets are (from their text when the render read it)',
  category: 'perf',
  weight: 5,
  run: (context: AuditContext) => {
    const inlineResult = checkInlineCss(context);

    const { assets } = context;
    // External files are read from the render's asset list; without one the
    // verdict is the inline one alone, and says why: no render, or a
    // renderer that reports no files (the desktop app's)
    if (!assets) {
      return {
        ...inlineResult,
        details: {
          ...inlineResult.details,
          externalNotMeasured:
            context.renderedHtml === undefined
              ? 'External stylesheets were not measured: they are read from a browser render, and this page was not rendered'
              : `External stylesheets were not measured. ${notRecorded('the files the page loads')}`,
        },
      };
    }

    // The files' own text, judged while the page was in memory; the URL
    // heuristic below is for a render that collected no coverage
    if (context.coverage) {
      return judgeExternalFromText(
        'perf-minify-css',
        'css',
        'stylesheet',
        inlineResult,
        context.coverage.css,
        finalUrlOf(context),
        assets,
        context.resourceLedger?.byType['stylesheet']
      );
    }

    const { sized, unsized } = partitionBySizeKnown(findCandidateStylesheets(assets));
    const suspects = sized.filter(
      (a) => (assetContentLength(a) ?? 0) > EXTERNAL_THRESHOLDS.minBytesToCheck
    );

    if (suspects.length === 0) {
      if (unsized.length > 0 && inlineResult.status === 'pass') {
        return notMeasured(
          'perf-minify-css',
          `Could not check external stylesheet minification — ${unsizedReason(unsized.length, 'stylesheet')}. ${inlineResult.message}`,
          { ...inlineResult.details, unsizedCount: unsized.length, unsized: unsized.map((a) => a.url) }
        );
      }
      return inlineResult;
    }

    const listed = suspects.slice(0, EXTERNAL_THRESHOLDS.maxListed).map((a) => a.url);
    const suffix =
      suspects.length > EXTERNAL_THRESHOLDS.maxListed
        ? `, and ${suspects.length - EXTERNAL_THRESHOLDS.maxListed} more`
        : '';
    const suspectMessage =
      `${counted(suspects.length, 'external stylesheet')} ${agree(suspects.length, 'appears', 'appear')} unminified ` +
      `(heuristic: >${EXTERNAL_THRESHOLDS.minBytesToCheck} bytes and URL lacks ".min." — asset bodies are not inspected): ` +
      `${listed.join(', ')}${suffix}` +
      (unsized.length > 0 ? `; additionally, ${unsizedReason(unsized.length, 'stylesheet')}` : '');
    const details = {
      ...inlineResult.details,
      externalSuspects: suspects.map((a) => a.url),
      unsizedCount: unsized.length,
    };

    if (inlineResult.status !== 'pass') {
      return warn('perf-minify-css', `${inlineResult.message} — additionally, ${suspectMessage}`, details);
    }
    return warn('perf-minify-css', suspectMessage, details);
  },
});
