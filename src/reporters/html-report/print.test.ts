// @vitest-environment jsdom
/** On paper nothing can be opened: the report opens its fixes for print, in light colours, and puts all back after */
import { expect, it } from 'vitest';
import { generateScript } from './script.js';

it('opens the fix and the pages of each finding for print, and only for print', () => {
  document.documentElement.setAttribute('data-theme', 'dark');
  document.body.innerHTML = `
    <button class="theme-toggle"></button>
    <details class="rule-fix" id="fix"></details>
    <details class="rule-fix" id="read" open></details>
    <details class="pages-toggle" id="pages"></details>
    <details class="quiet-rules" id="quiet"></details>`;
  window.matchMedia = (() => ({ matches: false })) as never;
  Object.assign(globalThis, { IntersectionObserver: class { observe() {} } });
  const store = { getItem: () => 'dark', setItem: () => {} };
  new Function('localStorage', generateScript([]))(store);
  const open = () => [...document.querySelectorAll('details[open]')].map(({ id }) => id);

  window.dispatchEvent(new Event('beforeprint'));
  expect(open()).toEqual(['fix', 'read', 'pages']);
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  window.dispatchEvent(new Event('afterprint'));
  expect(open()).toEqual(['read']);
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});
