import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { ssrCheckRule } from './ssr-check.js';

const NOTE = '<noscript>You need to enable JavaScript to run this app.</noscript>';
const page = (root: string, beside = '') => createTestContext(`<html><body>${NOTE}${root}${beside}<script src="/app.js"></script></body></html>`);
const words = (characters: number) => 'The names of the editors. '.repeat(40).slice(0, characters);

describe('a note that asks for JavaScript beside a root the server filled', () => {
  it('is no sign that a script writes the page', async () => {
    for (const id of ['__next', 'root', 'app']) {
      const context = page(`<div id="${id}"><style>a{color:red}</style><p>${words(400)}</p></div>`);
      expect((await ssrCheckRule.run(context)).status, id).toBe('pass');
      expect(isUnrenderedScriptShell(context), id).toBe(false);
    }
  });

  it.each([
    ['with next to no text in the root', page(`<div id="root"><p>${words(120)}</p><i></i><i></i></div>`, `<p>${words(200)}</p>`)],
    ['with styles alone in the root', page(`<div id="root"><style>${'a{color:red}'.repeat(40)}</style><p>${words(60)}</p><i></i></div>`, `<p>${words(200)}</p>`)],
    ['without a root', page(`<p>${words(400)}</p>`)],
    ['with an empty root', page('<div id="root"></div>', `<p>${words(300)}</p>`)],
  ])('is one %s', async (_, context) => {
    expect((await ssrCheckRule.run(context)).status).toBe('warn');
    expect(isUnrenderedScriptShell(context)).toBe(true);
  });
});
