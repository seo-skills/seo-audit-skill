import type { AssetInfo, AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { assetContentLength, partitionBySizeKnown, unsizedReason } from './asset-size.js';
import { judgeExternalFromText, MIN_SAVINGS_BYTES } from './minify-external.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';
import { isPageData } from './page-data.js';

const THRESHOLDS = {
  minBytesToCheck: 500,
  whitespaceRatio: 0.15,
  /** Comments under this share are a licence line or a marker in minified code */
  commentRatio: 0.02,
};

/**
 * Thresholds for the external-script heuristic, used when the render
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

/**
 * Characters in the block comments of one script. Given one script at a time:
 * a comment cannot run from one into the next, and a slash and a star in a string
 * ("/assets/*") would else pair with the end of a later script's comment.
 */
function countBlockCommentBytes(script: string): number {
  let total = 0;
  for (let start = script.indexOf('/*'); start !== -1; ) {
    const end = script.indexOf('*/', start + 2);
    if (end === -1) break;
    total += end + 2 - start;
    start = script.indexOf('/*', end + 2);
  }
  return total;
}

function findCandidateScripts(assets: AssetInfo[]): AssetInfo[] {
  return assets.filter(
    (a) =>
      a.resourceType === 'script' &&
      a.statusCode >= 200 &&
      a.statusCode < 300 &&
      !a.url.split('?')[0].toLowerCase().includes('.min.')
  );
}

function checkInlineJs(context: AuditContext): RuleResult {
  const { $ } = context;

  let totalInlineJs = '';
  let scriptTagCount = 0;
  let blockCommentBytes = 0;

  $('script:not([src])').each((_, el) => {
    const content = $(el).html() || '';
    const type = $(el).attr('type') || '';
    if (type && type !== 'text/javascript' && type !== 'module' && type !== 'application/javascript') {
      return;
    }
    if (content.trim().length > 0) {
      totalInlineJs += content;
      // In a framework's page data a comment is part of a text, which no minifier can drop
      if (!isPageData(content)) blockCommentBytes += countBlockCommentBytes(content);
      scriptTagCount++;
    }
  });

  const totalBytes = Buffer.byteLength(totalInlineJs, 'utf8');

  const details: Record<string, unknown> = {
    scriptTagCount,
    totalBytes,
    thresholds: THRESHOLDS,
  };

  if (totalBytes <= THRESHOLDS.minBytesToCheck) {
    return pass(
      'perf-minify-js',
      scriptTagCount === 0
        ? 'No inline JavaScript found'
        : `Inline JavaScript is minimal (${totalBytes} bytes across ${counted(scriptTagCount, '<script> tag')})`,
      details
    );
  }

  const whitespaceRatio = calculateWhitespaceRatio(totalInlineJs);

  details.whitespaceRatio = Math.round(whitespaceRatio * 1000) / 1000;
  details.blockCommentBytes = blockCommentBytes;

  const hasBlockComments = blockCommentBytes / totalBytes > THRESHOLDS.commentRatio;
  const isUnminified = whitespaceRatio > THRESHOLDS.whitespaceRatio || hasBlockComments;

  if (isUnminified) {
    const reasons: string[] = [];
    if (whitespaceRatio > THRESHOLDS.whitespaceRatio) {
      reasons.push(`~${Math.round(whitespaceRatio * 100)}% whitespace`);
    }
    if (hasBlockComments) {
      reasons.push(`${blockCommentBytes} bytes in block comments`);
    }
    const estimatedSavings = Math.round(totalBytes * whitespaceRatio) + blockCommentBytes;
    // The limit an external file's saving has to pass
    if (estimatedSavings <= MIN_SAVINGS_BYTES) {
      return pass(
        'perf-minify-js',
        `Inline JavaScript is not minified, but that would save only ~${estimatedSavings} of its ${totalBytes} bytes`,
        { ...details, estimatedSavingsBytes: estimatedSavings }
      );
    }
    return warn(
      'perf-minify-js',
      `Inline JavaScript appears unminified (${totalBytes} bytes, ${reasons.join(', ')}) — minification could save ~${estimatedSavings} bytes`,
      { ...details, estimatedSavingsBytes: estimatedSavings }
    );
  }

  return pass(
    'perf-minify-js',
    `Inline JavaScript is minified (${totalBytes} bytes, ${Math.round(whitespaceRatio * 100)}% whitespace)`,
    details
  );
}

/**
 * Inline JavaScript is checked directly (whitespace and block comments).
 * External scripts are judged from their own text when the render collected
 * coverage (see `minify-external.ts`). A render without coverage leaves only
 * the heuristic: large external scripts served from URLs without a `.min.`
 * marker are flagged as suspects.
 */
export const minifyJsRule = defineRule({
  id: 'perf-minify-js',
  name: 'Minify Inline JS',
  description:
    'Checks if inline JavaScript in <script> tags appears to be minified, and whether external scripts are (from their text when the render read it)',
  category: 'perf',
  weight: 5,
  run: (context: AuditContext) => {
    const inlineResult = checkInlineJs(context);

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
              ? 'External scripts were not measured: they are read from a browser render, and this page was not rendered'
              : `External scripts were not measured. ${notRecorded('the files the page loads')}`,
        },
      };
    }

    // The files' own text, judged while the page was in memory; the URL
    // heuristic below is for a render that collected no coverage
    if (context.coverage) {
      return judgeExternalFromText(
        'perf-minify-js',
        'js',
        'script',
        inlineResult,
        context.coverage.js,
        finalUrlOf(context),
        assets,
        context.resourceLedger?.byType['script']
      );
    }

    const { sized, unsized } = partitionBySizeKnown(findCandidateScripts(assets));
    const suspects = sized.filter(
      (a) => (assetContentLength(a) ?? 0) > EXTERNAL_THRESHOLDS.minBytesToCheck
    );

    if (suspects.length === 0) {
      if (unsized.length > 0 && inlineResult.status === 'pass') {
        return notMeasured(
          'perf-minify-js',
          `Could not check external script minification — ${unsizedReason(unsized.length, 'script')}. ${inlineResult.message}`,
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
      `${counted(suspects.length, 'external script')} ${agree(suspects.length, 'appears', 'appear')} unminified ` +
      `(heuristic: >${EXTERNAL_THRESHOLDS.minBytesToCheck} bytes and URL lacks ".min." — asset bodies are not inspected): ` +
      `${listed.join(', ')}${suffix}` +
      (unsized.length > 0 ? `; additionally, ${unsizedReason(unsized.length, 'script')}` : '');
    const details = {
      ...inlineResult.details,
      externalSuspects: suspects.map((a) => a.url),
      unsizedCount: unsized.length,
    };

    if (inlineResult.status !== 'pass') {
      return warn('perf-minify-js', `${inlineResult.message} — additionally, ${suspectMessage}`, details);
    }
    return warn('perf-minify-js', suspectMessage, details);
  },
});
