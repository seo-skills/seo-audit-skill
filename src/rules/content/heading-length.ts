import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { headingText } from './utils/heading-text.js';

const MAX_LENGTH = 70;

interface HeadingLengthInfo {
  level: number;
  text: string;
  length: number;
  issue?: 'too-long';
}

/**
 * Rule: Check headings aren't too long (>70 chars)
 *
 * A short heading is not a fault: "Pricing" or a plan's name says all it has to
 */
export const contentLengthRule = defineRule({
  id: 'content-heading-length',
  name: 'Heading Content Length',
  description: `Checks that headings are at most ${MAX_LENGTH} characters`,
  category: 'content',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const headingsInfo: HeadingLengthInfo[] = [];
    const issues: HeadingLengthInfo[] = [];

    $('h1, h2, h3, h4, h5, h6').each((_, el) => {
      const tagName = el.tagName?.toLowerCase() || '';
      const level = parseInt(tagName.replace('h', ''), 10);
      const text = headingText($, el);
      // Not a heading of the page yet: a script copies it out, or writes its words where `{{ }}` stands
      if (inTemplate(el) || /\{\{.*\}\}/.test(text)) return;
      const length = text.length;

      const info: HeadingLengthInfo = { level, text, length };

      if (length > MAX_LENGTH) {
        info.issue = 'too-long';
        issues.push(info);
      }

      headingsInfo.push(info);
    });

    if (headingsInfo.length === 0) {
      return pass('content-heading-length', 'No headings found to check', {
        headingCount: 0,
      });
    }

    if (issues.length > 0) {

      return warn(
        'content-heading-length',
        `${counted(issues.length, 'heading')} ${agree(issues.length, 'is', 'are')} longer than ${MAX_LENGTH} characters`,
        {
          headingCount: headingsInfo.length,
          issueCount: issues.length,
          tooLong: issues.length,
          issues: issues.map((i) => ({
            level: i.level,
            text: i.text.substring(0, 80) + (i.text.length > 80 ? '...' : ''),
            length: i.length,
            issue: i.issue,
          })),
          maxLength: MAX_LENGTH,
        }
      );
    }

    return pass(
      'content-heading-length',
      `All ${headingsInfo.length} headings have appropriate length`,
      {
        headingCount: headingsInfo.length,
        maxLength: MAX_LENGTH,
      }
    );
  },
});
