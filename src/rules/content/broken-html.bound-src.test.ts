import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { brokenHtmlRule } from './broken-html.js';

it.each([':src="a.url"', 'v-bind:src="a.url"', 'x-bind:src="url"', 'ng-src="{{url}}"', '[src]="url"', ':srcset="set"'])('takes <img %s> for an image a script gives its file', async (attribute) => {
  expect((await brokenHtmlRule.run(createTestContext(`<body><img ${attribute} alt=""></body>`))).status).toBe('pass');
});

it('reports an image with no source at all', async () => {
  expect((await brokenHtmlRule.run(createTestContext('<body><img alt="" :class="big"></body>'))).status).toBe('warn');
});
