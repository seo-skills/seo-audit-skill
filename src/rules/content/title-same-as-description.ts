import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export const titleSameAsDescriptionRule = defineRule({
  id: 'content-title-same-as-description',
  name: 'Title Same as Meta Description',
  description:
    'Checks if the title tag and meta description contain identical text (they should differ)',
  category: 'content',
  weight: 4,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const title = visibleText($(DOCUMENT_TITLE).first().text());
    const description = ($('meta[name="description" i]').attr('content') || '').trim();

    if (!title || !description) {
      return pass(
        'content-title-same-as-description',
        'Title or meta description is missing (handled by other rules)',
        {
          title: title || null,
          description: description || null,
          reason: 'skipped',
        }
      );
    }

    if (normalizeText(title) === normalizeText(description)) {
      return warn(
        'content-title-same-as-description',
        'Title tag and meta description are identical',
        {
          title,
          description,
          impact:
            'Identical title and description waste the SERP snippet and give searchers no additional context',
          recommendation:
            'Write a distinct meta description that expands on the title and encourages clicks from search results',
        }
      );
    }

    return pass(
      'content-title-same-as-description',
      'Title tag and meta description are different',
      { title, description }
    );
  },
});
