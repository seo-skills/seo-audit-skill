import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { counted } from '../count.js';

const CORRECT_INITIAL_SCALE = 1;

export const viewportContentRule = defineRule({
  id: 'mobile-viewport-content',
  name: 'Viewport Meta Content',
  description: 'Checks the viewport meta tag for width, initial-scale, and minimum-scale directives',
  category: 'mobile',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;

    const viewport = $('meta[name="viewport" i]').first().attr('content');

    if (!viewport) {
      return notMeasured(
        'mobile-viewport-content',
        'No viewport meta tag present; content directives cannot be checked (handled by viewport-present rule)',
        { viewportFound: false },
        'not-applicable'
      );
    }

    const directives = new Map<string, string>();
    for (const part of viewport.split(',')) {
      const [key, ...rest] = part.split('=');
      const name = key?.trim().toLowerCase();
      if (name) {
        directives.set(name, rest.join('=').trim());
      }
    }

    const issues: string[] = [];

    if (!directives.has('width')) {
      issues.push('width directive is missing');
    }

    const initialScale = directives.get('initial-scale');
    // width=device-width alone gives the same layout: a browser derives a scale
    // of 1 from it (CSS Viewport, "Parsing algorithm")
    if (initialScale === undefined) {
      if (!directives.has('width')) issues.push('initial-scale directive is missing');
    } else {
      const value = parseFloat(initialScale);
      if (Number.isNaN(value) || value !== CORRECT_INITIAL_SCALE) {
        issues.push(`initial-scale is set to "${initialScale}" instead of 1`);
      }
    }

    if (directives.has('minimum-scale')) {
      issues.push('minimum-scale is set, limiting how far users can zoom out');
    }

    if (issues.length === 0) {
      return pass(
        'mobile-viewport-content',
        'Viewport meta tag sets the width and does not limit the scale',
        { viewportContent: viewport }
      );
    }

    return warn(
      'mobile-viewport-content',
      `Viewport meta tag has ${counted(issues.length, 'content issue')}: ${issues.join('; ')}`,
      {
        viewportContent: viewport,
        issues,
        recommendation: 'Use <meta name="viewport" content="width=device-width, initial-scale=1">',
      }
    );
  },
});
