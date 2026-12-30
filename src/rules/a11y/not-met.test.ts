/**
 * Parts of a page nobody meets, and parts that only look like that: beside
 * each stands the nearest real problem, which has to stay a finding.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaHiddenFocusableRule } from './aria-hidden-focusable.js';
import { iframeTitleRule } from './iframe-title.js';
import { videoCaptionsRule } from './video-captions.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message).toMatch(message);
  });

describe('controls the keyboard does not reach', () => {
  const box = (attributes: string, inside = '<a href="/sale">Sale</a>') => `<div aria-hidden="true" ${attributes}>${inside}</div>`;
  check([
    ['an invisible box', ariaHiddenFocusableRule, box('style="visibility:hidden"'), 'pass'],
    ['a part made visible again in one', ariaHiddenFocusableRule, box('style="visibility:hidden"', '<p style="visibility: visible"><a href="/sale">Sale</a></p>'), 'fail'],
    ['an address a script writes out as text', ariaHiddenFocusableRule, box('', '<a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="a1">[email&#160;protected]</a>'), 'pass'],
    ['the controls of a disabled fieldset', ariaHiddenFocusableRule, box('', '<fieldset disabled><input name="a"><button>Send</button></fieldset>'), 'pass'],
    ['a link in a disabled fieldset', ariaHiddenFocusableRule, box('', '<fieldset disabled><input name="a"><a href="/terms">Terms</a></fieldset>'), 'fail'],
    ['a button in its legend', ariaHiddenFocusableRule, box('', '<fieldset disabled><legend><button>Why</button></legend></fieldset>'), 'fail'],
    ['a box named invisible', ariaHiddenFocusableRule, box('class="menu invisible"'), 'not-measured'],
    ['a banner named hidden', ariaHiddenFocusableRule, box('class="tracking tracking--hidden"'), 'not-measured'],
    ['a popover', ariaHiddenFocusableRule, box('class="code-popover"'), 'not-measured'],
    ['a box only the eye does not see', ariaHiddenFocusableRule, box('class="visually-hidden"'), 'fail'],
    ['the same in another spelling', ariaHiddenFocusableRule, box('class="text--visually-hidden u-visually--hidden"'), 'fail'],
  ]);
});

describe('frames', () => {
  check([
    ['one that is not drawn', iframeTitleRule, '<iframe src="https://example.com/likes" style="display:none;"></iframe>', 'pass', /^No visible frames/],
    ['an invisible one', iframeTitleRule, '<iframe src="https://example.com/likes" style="visibility: hidden"></iframe>', 'pass'],
    ['one that waits in a closed window', iframeTitleRule, '<div class="modal" style="display:none"><iframe src="https://video.example/1"></iframe></div>', 'fail'],
    ['a visible one beside a hidden one', iframeTitleRule, '<iframe hidden src="/a"></iframe><iframe src="https://video.example/1"></iframe>', 'fail', /^1 of 1 frame /],
  ]);
});

describe('recordings', () => {
  const audio = '<audio controls src="/1.mp3"></audio>';
  check([
    ['a player no file is named for', videoCaptionsRule, '<audio controls><source src=""></audio>', 'not-measured', /names no file/],
    ['the same beside a real recording', videoCaptionsRule, '<video controls></video><video controls src="/talk.mp4"></video>', 'fail', /^1 video element /],
    ['a file a lazy loader names', videoCaptionsRule, '<video controls data-src="/talk.mp4"></video>', 'fail'],
    ['a muted loop a visitor starts', videoCaptionsRule, '<video controls muted loop src="/demo.mp4"></video>', 'pass'],
    ['a muted video with controls', videoCaptionsRule, '<video controls muted src="/talk.mp4"></video>', 'fail'],
    ["a platform's video in a player", videoCaptionsRule, '<video controls><source src="https://www.youtube.com/watch?v=1" type="video/youtube"></video>', 'not-measured', /embedded player/],
    ['a transcript under its heading', videoCaptionsRule, `<main><div>${audio}</div><h2>Full transcript</h2><p>Hello.</p></main>`, 'pass'],
    ['a transcript of one of two recordings', videoCaptionsRule, `<main><div>${audio}</div><div>${audio}</div><h2>Transcript</h2></main>`, 'warn', /^2 audio/],
    ['a heading about transcripts', videoCaptionsRule, `<main><div>${audio}</div><h2>Why you should publish your transcript</h2></main>`, 'warn'],
  ]);
});
