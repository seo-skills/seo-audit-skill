/** Template syntax a page explains, or fills in before a visitor sees it */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { placeholderTextRule } from './placeholder-text.js';
const run = (body: string) => placeholderTextRule.run(createTestContext(`<html lang="en"><body>${body}</body></html>`));

describe('content-placeholder-text', () => {
  it.each([
    ['a box under a condition of Angular', '<p ng-if="error">{{error.message}}</p>'],
    ['a box an inline style hides', '<div style="display:none">{{ row.title }}</div>'],
    ["a slider's counter", '<div>{{current_slide_index}} / {{total_slide_count}}</div>'],
    ['a box named for code', '<div class="CodeEditor"><div>{{CUSTOMER_ID}}</div></div>'],
    ['a program in plain boxes', "<div>await api.payouts.create({ account: '{{ACCOUNT_ID}}' })</div>"],
    ['a tag the code of the page has too', '<h2>{{ gallery }}</h2><pre>{{ gallery limit=3 }}</pre>'],
    ['a sentence about tags', '<p>Put the tag {{name}} where the name should stand.</p>'],
    ['a list after such words', '<p>Available tags:</p><ul><li>{{name}}</li><li>{{email}}</li></ul>'],
    ['a name a report quotes', '<p>The link to the Profile page in the menu is named “{{ username }} {{ email }}”; there it is “Profile.”</p>'],
    ['a quoted error', '<p>The label reads “[object Object]” after the update.</p>'],
    ['words about a note', '<p>Simply add a // TODO: comment above the line.</p>'],
  ])('passes %s', async (_, body) => {
    expect((await run(body)).status).toBe('pass');
  });

  it.each([
    ['a tag in a greeting', '<p>Hello {{name}}</p>', 'fail'],
    ['a quotation that was not filled in', '<p>“{{ review.text }}”</p>', 'fail'],
    ['a label with its value missing', '<p>Tags: {{ post.tags }}</p>', 'fail'],
    ['a list after other words', '<p>Our team:</p><ul><li>{{name}}</li></ul>', 'fail'],
    ['a stringified object', '<p>Price: [object Object]</p>', 'fail'],
    ['a note', '<p>TODO: write this part</p>', 'warn'],
  ])('still reports %s', async (_, body, status) => {
    expect((await run(body)).status).toBe(status);
  });
});
