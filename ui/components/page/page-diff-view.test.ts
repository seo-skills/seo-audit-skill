/** The side-by-side view: what it says in words, and that a change is not coloured good or bad */
import { describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DiffAnswer } from './PageDiffView.js';
import { diffPages, type PageDiffOptions } from '../../../src/diff/page-diff.js';
import type { DiffSide } from '../../../src/diff/stored.js';

const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const URL_ = 'https://x.test/a';
const side = (auditId: string, url: string | null = URL_, html: DiffSide['html'] = 'stored'): DiffSide => ({ auditId, startedAt: '2026-12-01T00:00:00Z', status: 'completed', url, html });
const filler = (from: number, n: number) => Array.from({ length: n }, (_, i) => `<p>Line ${from + i}</p>`).join('');
const html = (words: string, hash: string) => `<script src="/main-${hash}.js"></script>${filler(0, 700)}<h1>${words}</h1>${filler(700, 9)}`;
const view = (options: PageDiffOptions = {}, a = html('Old words', 'aB3dE5fG'), b = html('New words', 'zY8xW6vU')) =>
  draw(createElement(DiffAnswer, {
    url: URL_, onRaw: () => {}, onMore: () => {},
    answer: { url: URL_, document: 'source', before: side('a'), after: side('b'), unavailable: null, diff: diffPages(a, b, options) },
  }));

describe('two versions side by side', () => {
  it('marks the words, and offers the unchanged lines around them', () => {
    const page = view();
    expect(page).toContain('<del>Old</del>');
    expect(page).toContain('<ins>New</ins>');
    expect(page).toContain('1 block of text changed. 709 the same.');
    expect(page).toContain('Show 500 of 697 unchanged blocks of text');
    expect(page).toContain('Show 6 unchanged blocks of text');
    expect(page).not.toMatch(/--color-(pass|fail)/);
  });

  it('says what it hid as build noise, and how to see it', () => {
    const page = view({ view: 'html' });
    expect(page).toContain('1 difference hidden as build noise: hashed file names 1.');
    expect(page).toContain('Show everything');
    expect(view({ view: 'html', raw: true })).toContain('Hide build noise');
  });

  it('says that nothing changed', () => {
    const same = html('Same', 'aB3dE5fG');
    expect(view({}, same, same)).toContain('The two files are the same, byte for byte.');
    expect(view({}, same, html('Same', 'zY8xW6vU'))).toContain('The visible text is the same; the HTML differs.');
  });

  it('counts the rows it does not draw, and never shows a false gap for them', () => {
    const page = view({ maxRows: 2 });
    expect(page).toContain('Show more rows');
    expect(page).not.toContain('Show 6 unchanged blocks of text');
  });

  it('says why a side is missing, and links to the side that is there', () => {
    const page = draw(createElement(DiffAnswer, {
      url: URL_, onRaw: () => {}, onMore: () => {},
      answer: { url: URL_, document: 'source', before: side('a', null, 'removed'), after: side('b'), diff: null, unavailable: 'HTML was removed to free space.' },
    }));
    expect(page).toContain('HTML was removed to free space.');
    expect(page).toContain('/audits/b/page/html?url=');
    expect(page).not.toContain('/audits/a/');
  });
});
