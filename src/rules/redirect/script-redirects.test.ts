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
    ['a text that is called location', `var name = slot.location.replace(/\\s+/g, '_'), other = slot.location.replace('_', '-').toLowerCase();`],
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

describe('an address changed on another page than this one', () => {
  const page = 'https://shop.test/pages/app';
  it.each([
    ['another section', `if (window.location.href.includes('/collections/') && !location.search.includes('stock=1')) { location.href += '?stock=1'; }`, 0],
    ['this section', `if (window.location.href.includes('/pages/') && !location.search.includes('stock=1')) { location.href = location.href + '?stock=1'; }`, 1],
    ['a parameter this address has not', `const url = new URL(window.location.href); const params = url.searchParams; if (params.has('page')) { location.replace(url.origin); }`, 0],
    ['a parameter it lacks', `const params = new URLSearchParams(window.location.search); if (!params.has('stock')) { location.search; location.href = '?stock=1'; }`, 1],
    ['a path kept in a variable', `var path = location.pathname; if (path === '/old') location.replace('/new');`, 0],
    ['left at once', `function go() { if (location.pathname.indexOf('/old') === -1) return; location.replace('/new'); } go();`, 0],
    ['left at once, not here', `function go() { if (location.pathname.indexOf('/pages') === -1) { return; } location.replace('/new'); } go();`, 1],
  ])('%s', (_what, script, onLoad) => {
    expect(addressChanges(script, page).onLoad).toHaveLength(onLoad);
  });

  it('an address that is not known proves nothing', () => {
    expect(addressChanges(`if (location.href.includes('/old')) { location.replace('/new'); }`).onLoad).toHaveLength(1);
  });
});

describe('a condition that the script itself answers', () => {
  it.each([
    ['the page in a frame', `if (self !== top) { top.location = self.location; }`, 0],
    ['the page in a frame, by its addresses', `if (window.top.location != window.location) { top.location.href = location.href; }`, 0],
    ['the page not in a frame', `if (self === top) { location.replace('/app'); }`, 1],
    ['a variable the server left empty', `$(function () { var answer = ''; var back = ''; if (answer != '') { if (back.length > 0) { setTimeout(function () { location.href = back; }, 50); } } });`, 0],
    ['a variable the server filled', `var answer = '1'; if (answer != '') { location.href = '/done'; }`, 1],
    ['a variable set again', `var to = ''; if (mobile) { to = '/m'; } if (to) { location.href = to; }`, 1],
    ['a parameter of the same name', `var to = ''; function go(to) { if (to) { location.href = to; } } go('/new');`, 1],
    ['left where nothing was filled in', `function test() { try { let data=''; if (data == '') { return; } pick(data); } catch (e) {} } function pick(d) { location.replace(d); } test();`, 0],
    ['a table looked up by the fragment', `(function () { const map = { a: '/a' }; const target = map[window.location.hash.slice(1)]; if (target) window.location.replace(target); })();`, 0],
    ['a change event named in backticks', 'var e = document.querySelector(`#c`); e?.addEventListener(`change`, () => { window.location.href = e.value });', 0],
    ['a frame that loads again once its form is sent', `var load = 0; document.getElementById('f').onload = function () { load++; if (load === 4) { document.location = '/thanks'; } }`, 0],
    ['a frame that loads the first time', `document.getElementById('f').onload = function () { document.location = '/thanks'; }`, 1],
    ['a countdown', `var n = 0; setInterval(function () { n++; if (n === 4) { document.location = '/thanks'; } }, 1000);`, 1],
  ])('%s', (_what, script, onLoad) => {
    expect(addressChanges(script, 'https://shop.test/').onLoad).toHaveLength(onLoad);
  });
});

describe('an address replaced by one value stays a redirect', () => {
  it.each(["w.location.replace('/new')", 'w.location.replace(pick(a, b))', "window.location.replace('/new',)"])('%s', async (script) => {
    expect((await run(script)).status).toBe('warn');
  });
});

describe('an address changed only for a returning visitor or an old browser', () => {
  const COOKIE = `function getCookie(name) { var all = document.cookie.split(';'); for (var i = 0; i < all.length; i++) { var cookie = all[i]; if (cookie.indexOf(name) === 0) { return cookie.split('=')[1]; } } return null; }`;
  const go = `location.replace('/new');`;
  const reads = (body: string) => `function saved() { ${body} } var back = saved(); if (back) { ${go} }`;
  it.each([
    ['left at once without the cookie, its name also a variable of the reader', `function go() { const cookie = getCookie('region'); if (!cookie) return; ${go} } ${COOKIE} go();`, 0],
    ['a cookie, by the names of common helpers', `if (readCookie('region')) { ${go} } if (Cookies.get('region')) { ${go} }`, 0],
    ['a stored value', `if (localStorage.getItem('back') && innerWidth > 1) { ${go} } if (window.sessionStorage.getItem("back")) ${go}`, 0],
    ['a function that reads storage and ends with nothing', reads(`try { var x = JSON.parse(localStorage.getItem(KEY) || "null"); if (x && x.t) return x; } catch (e) {} return null;`), 0],
    ['Internet Explorer', `if(navigator.userAgent.match(/MSIE|Internet Explorer/i)||navigator.userAgent.match(/Trident\\/7\\..*?rv:11/i)){document.location.href=href+"?old=1"}`, 0],

    ['no cookie yet', `if (!getCookie('welcomed')) { location.href = '/welcome'; } ${COOKIE}`, 1],
    ['no stored value yet', `if (!localStorage.getItem('seen')) { ${go} }`, 1],
    ['the other branch', `if (getCookie('region')) { show(); } else { ${go} }`, 1],
    ['a function that falls back on a value', reads(`var x = localStorage.getItem('lang'); if (x) return x; return 'en';`), 1],
    ['a function that falls back earlier', reads(`var x = localStorage.getItem('lang') || 'en'; if (x) return x; return null;`), 1],
    ['a function that sets the value where there is none', reads(`var x = localStorage.getItem('lang'); if (!x) x = 'en'; if (x) return x; return null;`), 1],
    ['a function that gives something else', reads(`if (localStorage.getItem('closed')) return null; var to = pick(); if (to) return to; return null;`), 1],
    ['a cookie helper with a default', `function getCookie(n) { return document.cookie.split(n)[1] || 'en'; } if (getCookie('lang')) { ${go} }`, 1],
    ['a value with a default', `var lang = localStorage.getItem('lang') || 'en'; if (lang) { ${go} }`, 1],
    ['a cookie set just before, to see that cookies work', `setCookie('test', '1'); if (getCookie('test')) { ${go} }`, 1],
    ['a cookie or a narrow window', `if (getCookie('m') || innerWidth < 600) { ${go} }`, 1],
    ['a phone', `if (navigator.userAgent.match(/iPhone|Android/i)) { ${go} }`, 1],
    ['an old browser or a phone', `if (navigator.userAgent.match(/MSIE|iPhone/i)) { ${go} }`, 1],
    ['every other browser', `if (navigator.userAgent.match(/^(?!.*MSIE)/)) { ${go} }`, 1],
    ['a variable of the same function set twice', `function go() { var c = getCookie('a'); if (innerWidth < 600) { c = '/m'; } if (c) { ${go} } } go();`, 1],
    ['a variable another function changes', `var c = getCookie('a'); function set() { c = '/m'; } set(); if (c) { ${go} }`, 1],
    ['the first visit, in every form', `(function () { ${go} })();`, 1],
  ])('%s', (_what, script, onLoad) => {
    expect(addressChanges(script, 'https://shop.test/').onLoad).toHaveLength(onLoad);
  });
});
