import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { addressChanges } from './script-redirects.js';
import { javascriptRedirectRule } from './javascript.js';

const run = (script: string) => javascriptRedirectRule.run(createTestContext(`<html><head><script>${script}</script></head><body></body></html>`));

/** A news site's header search, shortened */
const SEARCH_FORM = `
document.addEventListener('DOMContentLoaded', function () {
  const searchForm = document.getElementById('search-form');
  const errorElement = document.getElementById('error');
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const trimmedValue = searchInput.value.trim();
    if (trimmedValue.length < 3) { errorElement.textContent = 'Arama yapmak için en az 3 harf girmelisiniz.'; return; }
    window.location.href = "/arama?term=" + trimmedValue;
  });
  searchInput.addEventListener('input', () => { errorElement.classList.add('hidden'); });
});`;

describe('an address changed only when the visitor acts is no redirect', () => {
  it.each([
    ['a search form', SEARCH_FORM],
    ['jQuery, delegated', `$(document).on('click', '.card', function () { location.href = $(this).data('url'); });`],
    ['jQuery, by its short name', `$('#lang').change(function () { window.location = this.value; });`],
    ['an on-property', `document.getElementById('b').onclick = function () { location.assign('/x'); };`],
    ['an arrow without braces', `b.addEventListener('click', () => location.href = '/x');`],
    ['a function only a click calls', `function go(u) { window.location.href = u; } b.addEventListener('click', function () { go('/x'); });`],
    ['a method nothing here calls', `var app = { open: function (u) { location.href = u; }, close(u) { location.replace(u); } };`],
  ])('%s', async (_, script) => {
    const result = await run(script);
    expect(result).toMatchObject({ status: 'pass' });
    expect(result.details?.onAction).toBeGreaterThan(0);
  });

  it.each([
    ['reading it', `var q = window.location.search; if (window.location.hash === '#a') show(); if (location.href == '/x') hide();`],
    ['its fragment', `window.location.hash = 'tab-2';`],
    ['words in a string, a comment and a pattern', `var s = "window.location.href = '/x'"; // location.href = '/x'\nvar r = /location.href = "x"/; /* location.replace('/x') */`],
    ['a variable of that name', `const location = useLocation(); shop.location = 'Izmir';`],
  ])('nor is %s', async (_, script) => {
    expect(addressChanges(script)).toEqual({ onLoad: [], later: 0 });
  });
});

describe('an address changed as the page loads is still found', () => {
  it.each([
    ['at the top', `window.location.href = "https://example.com/new";`],
    ['under a condition', `if (/iPhone/.test(navigator.userAgent)) { location.replace('https://m.example.com/'); }`],
    ['in a function that runs at once', `(function () { document.location = '/new'; })();`],
    ['in an arrow function that runs at once', `(() => { location.assign('/new') })()`],
    ['after a timeout', `setTimeout(function () { window.location = '/new'; }, 3000);`],
    ['after a timeout, an arrow without braces', `setTimeout(() => location.href = '/new', 0);`],
    ['on load', `window.addEventListener('load', function () { location.href = '/new'; });`],
    ['on window.onload', `window.onload = function () { location.href = '/new'; };`],
    ['when jQuery is ready', `$(document).ready(function () { location.href = '/new'; });`],
    ['in a function called below', `function go() { window.location.href = '/new'; }\ngo();`],
    ['in a function handed to a timeout', `function go() { window.location.href = '/new'; }\nsetTimeout(go, 500);`],
    ['in a function handed to load', `function go() { window.location.href = '/new'; }\nwindow.addEventListener('load', go);`],
    ['beside a form that does it later', `${SEARCH_FORM}\nif (!document.cookie) { window.location.href = '/welcome'; }`],
    ['after a template literal and a pattern', 'var a = `x ${b ? `{` : "}"} y`; var c = /[/{]/.test(a); location.href = "/new";'],
  ])('%s', async (_, script) => {
    expect(await run(script)).toMatchObject({ status: 'warn', details: { inlineScriptCount: 1 } });
  });
});

describe('an address changed for a #fragment', () => {
  it.each([
    ['an old section', `const old = ['#team']; const f = location.hash; if (old.includes(f) && !document.getElementById(f.slice(1))) { location.replace('/about' + f); }`, 0],
    ['no braces', `if (location.hash === '#team') location.href = '/team';`, 0],
    ['a hash-bang address', `if (window.location.hash.startsWith('#!')) { window.location = '/x'; }`, 0],
    ['any fragment', `var h = location.hash.slice(1); if (h) { location.replace('/' + h); }`, 0],
    ['no fragment', `if (!location.hash) { location.replace('/start'); }`, 1],
    ['an empty fragment', `if (location.hash === '') { location.replace('/start'); }`, 1],
    ['a fragment or not', `if (location.hash === '#a' || innerWidth < 600) { location.replace('/m'); }`, 1],
    ['the other branch', `if (location.hash) { show(); } else { location.replace('/start'); }`, 1],
    ['after the condition', `if (location.hash) { show(); } location.replace('/start');`, 1],
    ['another condition', `const f = location.hash; if (innerWidth < 600) { location.replace('/m' + f); }`, 1],
  ])('%s', (_what, script, onLoad) => {
    expect(addressChanges(script).onLoad).toHaveLength(onLoad);
  });
});
