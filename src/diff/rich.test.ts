/** What the diff screen draws from: block kinds, link targets, places of changes, and that plain answers stay as they were */
import { describe, expect, it } from 'vitest';
import { diffPages, pageLines, type DiffCell, type DiffRow, type PageDiff, type PageDiffOptions } from './page-diff.js';

const URL_ = 'https://shop.test/a/page';
const rich = (before: string, after: string, options: PageDiffOptions = {}) =>
  diffPages(before, after, { rich: true, addresses: { before: URL_, after: URL_ }, ...options });
const rowsOf = (diff: PageDiff): DiffRow[] => diff.hunks.flatMap((hunk) => hunk.rows);
/** Every block of one page */
const cells = (html: string): DiffCell[] => rowsOf(rich(html, html, { range: { from: 0, count: 1000 } })).map((row) => row.after!);
const paragraphs = (n: number, edit: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => edit[i] ?? `<p>Paragraph number ${i}</p>`).join('\n');

describe('the kind of a block', () => {
  it('is read from the elements around it', () => {
    const html = `<h1>Title</h1><p>Text</p>loose<div><a href="/x">Only a link</a></div><blockquote><p>Said</p></blockquote><pre>code</pre>
      <ul><li>One<ol start="4"><li><p>Deep</p><p>more</p></li><li>Next</li></ol></li></ul>
      <table><tr><th>Plan</th><th>Price</th></tr><tr><td>Pro</td><td><p>$9</p></td></tr></table>
      <div><img src="/i.png" alt=" A  popup "><img src="/no-alt.png"></div>`;
    expect(cells(html).map(({ text, block }) => [text, block])).toEqual([
      ['Title', { kind: 'heading', level: 1 }],
      ['Text', { kind: 'paragraph' }],
      ['loose', { kind: 'text' }],
      ['Only a link', { kind: 'link' }],
      ['Said', { kind: 'quote' }],
      ['code', { kind: 'code' }],
      ['One', { kind: 'list-item', list: { ordered: false, depth: 1, first: true } }],
      ['Deep', { kind: 'list-item', list: { ordered: true, depth: 2, number: 4, first: true } }],
      ['more', { kind: 'list-item', list: { ordered: true, depth: 2, number: 4, first: false } }],
      ['Next', { kind: 'list-item', list: { ordered: true, depth: 2, number: 5, first: true } }],
      ['Plan', { kind: 'table-cell', table: { table: 1, row: 1, column: 1, header: true } }],
      ['Price', { kind: 'table-cell', table: { table: 1, row: 1, column: 2, header: true } }],
      ['Pro', { kind: 'table-cell', table: { table: 1, row: 2, column: 1, header: false } }],
      ['$9', { kind: 'table-cell', table: { table: 1, row: 2, column: 2, header: false } }],
      ['A popup', { kind: 'image', src: 'https://shop.test/i.png' }],
    ]);
  });

  it('comes with the links in it, absolute, by <base> where there is one', () => {
    const block = '<p> See <a href="../plans">our\n <b>plans</b> </a>or <a href="#top">top</a></p>';
    expect(cells(block)[0]).toMatchObject({
      text: 'See our plans or top',
      spans: [{ text: 'See ' }, { text: 'our plans', href: 'https://shop.test/plans' }, { text: ' or ' }, { text: 'top', href: `${URL_}#top` }],
    });
    expect(cells(`<head><base href="https://cdn.test/x/"></head><body><p><a href="y">y</a></p>`)[0]!.spans).toEqual([{ text: 'y', href: 'https://cdn.test/x/y' }]);
  });

  it('is an image after the paragraph it stands in, with the link around it', () => {
    const found = cells('<p>Before <a href="/x"><img alt="Logo" src="data:image/png;base64,AA"></a> after</p>');
    expect(found.map((cell) => [cell.text, cell.block!.kind, cell.spans])).toEqual([
      ['Before after', 'paragraph', undefined],
      ['Logo', 'image', [{ text: 'Logo', href: 'https://shop.test/x' }]],
    ]);
  });
});

describe('a change under the same words', () => {
  const link = (href: string) => paragraphs(20, { 9: `<p>Read <a href="${href}">the guide</a> now</p>` });

  it('of a link target is a change, with the link marked', () => {
    const diff = rich(link('/old'), link('/new'));
    expect(diff).toMatchObject({ changed: true, summary: { changed: 1, added: 0, removed: 0, unchanged: 19 }, words: { added: 0, removed: 0 }, notShown: 0 });
    const [row] = rowsOf(diff).filter((one) => one.type !== 'same');
    expect(row).toMatchObject({ type: 'changed', differs: ['link'], change: 1 });
    expect(row!.before!.spans).toEqual([{ text: 'Read ' }, { text: 'the guide', href: 'https://shop.test/old', hrefChanged: true }, { text: ' now' }]);
    expect(row!.after!.spans![1]).toEqual({ text: 'the guide', href: 'https://shop.test/new', hrefChanged: true });
  });

  it('of a heading level is a change too', () => {
    const [row] = rowsOf(rich('<h2>Plans</h2>', '<h3>Plans</h3>'));
    expect(row).toMatchObject({ type: 'changed', differs: ['heading'], before: { block: { level: 2 } }, after: { block: { level: 3 } } });
  });

  it('of a main heading written anew stays one row, whatever else changed beside it', () => {
    const page = (title: string, intro: string) => `<p>${intro}</p><h1>${title}</h1>`;
    const [before, after] = [page('Product adoption software', 'Old words here'), page('Agentic onboarding', 'Nothing alike there')];
    expect(rowsOf(rich(before, after)).filter((row) => row.before?.block?.level === 1)).toMatchObject([{ type: 'changed', after: { text: 'Agentic onboarding' } }]);
    expect(diffPages(before, after).summary).toEqual({ added: 2, removed: 2, changed: 0, unchanged: 0 });
  });

  it('is counted where rich was not asked for, and the rows stay as they were', () => {
    const diff = diffPages(link('/old'), link('/new'));
    expect(diff).toMatchObject({ rich: false, changed: false, summary: { changed: 0, unchanged: 20 }, hunks: [], changes: [], notShown: 1 });
  });

  it('is found on the right one of several links that read alike', () => {
    const list = (hrefs: string[]) => `<ul>${hrefs.map((href) => `<li><a href="${href}">Read more</a></li>`).join('')}</ul>`;
    const diff = rich(list(['/a', '/b', '/c']), list(['/b', '/c']));
    expect(diff.summary).toEqual({ added: 0, removed: 1, changed: 0, unchanged: 2 });
    expect(rowsOf(diff)[0]).toMatchObject({ type: 'removed', before: { line: 1 } });
  });

  it('is noise when a request made it, unless raw', () => {
    const [a, b] = [link('/cart?sid=81f2'), link('/cart?sid=99c0')];
    const diff = rich(a, b);
    expect(diff).toMatchObject({ changed: false, summary: { changed: 0 }, noise: { hidden: 1, kinds: { 'cache-buster': 1 } } });
    expect(diff.noise.samples[0]!.before).toContain('sid=81f2');
    expect(rich(a, b, { raw: true })).toMatchObject({ changed: true, summary: { changed: 1 }, noise: { hidden: 0 } });
  });
});

describe('an edited block', () => {
  it('has its changed words and its links in one list of runs', () => {
    const [row] = rowsOf(rich('<p>Free for <a href="/t">14 days</a></p>', '<p>Free for <a href="/t">30 days</a></p>'));
    expect(row!.differs).toEqual(['text']);
    expect(row!.after!.spans).toEqual([
      { text: 'Free for ' },
      { text: '30', href: 'https://shop.test/t', changed: true },
      { text: ' days', href: 'https://shop.test/t' },
    ]);
    expect(row!.after!.parts!.map((part) => part.text).join('')).toBe(row!.after!.text);
  });

  it('is never paired with an image that reads like it', () => {
    const diff = rich('<p>Our logo</p>', '<p>x</p><img src="/l.png" alt="Our logo">');
    expect(rowsOf(diff).some((row) => row.before && row.after?.block?.kind === 'image')).toBe(false);
  });

  it('is given whole up to 20,000 characters, for searching', () => {
    const long = `<p>${'word '.repeat(1500)}`;
    const [row] = rowsOf(rich(`${long}one</p>`, `${long}two</p>`));
    expect(row!.after!.clipped).toBeUndefined();
    expect(row!.after!.spans!.at(-1)).toEqual({ text: 'two', changed: true });
  });

  it('counts the words, also in a block too long to compare by word', () => {
    expect(diffPages('<p>One two don’t</p>', '<p>One three don’t</p><p>Quite new words</p>').words).toEqual({ added: 4, removed: 1 });
    const long = 'word '.repeat(5000);
    expect(diffPages(`<p>${long}one</p>`, `<p>${long}two three</p>`).words).toEqual({ added: 2, removed: 1 });
  });
});

describe('the places of changes', () => {
  const before = paragraphs(100);
  const after = paragraphs(100, { 10: '<p>Paragraph number ten</p>', 11: '<p>Paragraph number eleven</p>', 60: '', 80: '<p>Paragraph number 80</p><p>Quite new</p>' });

  it('are numbered in order, one for neighbouring rows, with the size of the page', () => {
    const diff = rich(before, after);
    expect(diff.totals).toEqual({ rows: 101, before: 100, after: 100 });
    expect(diff.changes).toEqual([
      { id: 'row-10', ordinal: 1, type: 'changed', from: 10, rows: 2, added: 0, removed: 0, changed: 2, before: { line: 11, count: 2 }, after: { line: 11, count: 2 } },
      { id: 'row-60', ordinal: 2, type: 'removed', from: 60, rows: 1, added: 0, removed: 1, changed: 0, before: { line: 61, count: 1 }, after: { line: 60, count: 0 } },
      { id: 'row-81', ordinal: 3, type: 'added', from: 81, rows: 1, added: 1, removed: 0, changed: 0, before: { line: 81, count: 0 }, after: { line: 81, count: 1 } },
    ]);
    for (const hunk of diff.hunks) {
      hunk.rows.forEach((row, i) => {
        const change = diff.changes.find((one) => hunk.from + i >= one.from && hunk.from + i < one.from + one.rows);
        expect(row.change).toBe(change?.ordinal);
      });
    }
  });

  it('stay the same however much is folded, cut or asked for', () => {
    const { changes, totals, words } = rich(before, after);
    for (const options of [{}, { context: 0 }, { context: 100_000, maxRows: 0 }, { maxRows: 1 }, { range: { from: 60, count: 5 } }]) {
      expect(rich(before, after, options)).toMatchObject({ changes, totals, words });
    }
    expect(rowsOf(rich(before, after, { range: { from: 60, count: 1 } }))[0]).toMatchObject({ type: 'removed', change: 2 });
  });

  it('come with the source view as well', () => {
    const diff = rich(before, after, { view: 'html' });
    expect(diff).toMatchObject({ rich: false, notShown: 0, changes: { length: 3 }, totals: { before: 100, after: 100 } });
    expect(diff.changes[0]!.before).toEqual({ line: 11, count: 2 });
  });

  it('unfold to the whole page', () => {
    const folded = rich(before, after, { context: 1 });
    const range = (from: number, count: number) => rowsOf(rich(before, after, { range: { from, count } }));
    const whole = folded.hunks.flatMap((hunk) => [...range(hunk.from - hunk.skipped, hunk.skipped), ...hunk.rows]);
    whole.push(...range(folded.totals.rows - folded.skippedAfter, folded.skippedAfter));
    expect(whole).toEqual(rowsOf(rich(before, after, { context: 100_000, maxRows: 0 })));
    expect(whole).toHaveLength(101);
  });
});

describe('an answer without rich', () => {
  it('has the rows it always had, and only new fields beside them', () => {
    const page = (words: string, href: string) => `<h1>${words}</h1><p><a href="${href}">Go</a></p><img alt="Logo" src="/l.png">`;
    const { totals, changes, words, rich: asked, notShown, ...old } = diffPages(page('Old words', '/a'), page('New words', '/b'));
    expect(old).toEqual({
      view: 'text',
      raw: false,
      identical: false,
      changed: true,
      summary: { added: 0, removed: 0, changed: 1, unchanged: 1 },
      noise: { hidden: 0, differences: 0, kinds: {}, samples: [] },
      hunks: [
        {
          skipped: 0,
          from: 0,
          rows: [
            {
              type: 'changed',
              before: { line: 1, tag: 'h1', text: 'Old words', parts: [{ text: 'Old', changed: true }, { text: ' words', changed: false }] },
              after: { line: 1, tag: 'h1', text: 'New words', parts: [{ text: 'New', changed: true }, { text: ' words', changed: false }] },
            },
            { type: 'same', before: { line: 2, tag: 'p', text: 'Go' }, after: { line: 2, tag: 'p', text: 'Go' } },
          ],
        },
      ],
      skippedAfter: 0,
      omittedRows: 0,
      granularity: 'line',
      notice: null,
    });
    expect({ totals, changes: changes.length, words, asked, notShown }).toEqual({ totals: { rows: 2, before: 2, after: 2 }, changes: 1, words: { added: 1, removed: 1 }, asked: false, notShown: 1 });
  });
});

describe('the whole page at once', () => {
  const long = 'x'.repeat(30_000);

  it('is every row in one hunk, with the same changes', () => {
    const [before, after] = [paragraphs(50), paragraphs(50, { 20: '<p>Another thing entirely</p>' })];
    const [whole, folded] = [rich(before, after, { whole: true, context: 0, maxRows: 1 }), rich(before, after)];
    expect(whole).toMatchObject({ omittedRows: 0, skippedAfter: 0, notice: null, changes: folded.changes, summary: folded.summary, hunks: [{ skipped: 0, from: 0 }] });
    expect(rowsOf(whole)).toHaveLength(whole.totals.rows);
  });

  it('comes also when nothing changed', () => {
    const [page, other] = [paragraphs(12), `${paragraphs(12)}<!-- built today -->`];
    expect(rowsOf(rich(page, page, { whole: true }))).toHaveLength(12);
    expect(rowsOf(rich(page, other, { whole: true }))).toHaveLength(12);
    expect(rowsOf(rich(page, other))).toHaveLength(0);
  });

  it('has its lines uncut, and marks the change in a long one', () => {
    const line = (word: string) => `<p data-x="${'a'.repeat(5000)}">${word}</p>`;
    const [row] = rowsOf(diffPages(line('old'), line('new'), { view: 'html', whole: true }));
    expect(row!.after!.text).toBe(line('new'));
    expect(row!.after!.clipped).toBeUndefined();
    expect(row!.after!.parts).toContainEqual({ text: 'new', changed: true });
    expect(rowsOf(rich(`<p>${long}</p>`, `<p>${long}y</p>`, { whole: true }))[0]!.after!.text).toHaveLength(30_001);
  });

  it('is there for one page alone too: blocks, links and uncut lines', () => {
    const html = `<h2>Plans</h2><p>See <a href="/all">all</a></p><img src="/a.png" alt="Logo"><p>${long}</p>`;
    const { lines, total } = pageLines(html, { rich: true, address: URL_ });
    expect(total).toBe(4);
    expect(lines[0]).toMatchObject({ text: 'Plans', block: { kind: 'heading', level: 2 } });
    expect(lines[1]!.spans).toEqual([{ text: 'See ' }, { text: 'all', href: 'https://shop.test/all' }]);
    expect(lines[2]).toMatchObject({ text: 'Logo', block: { kind: 'image', src: 'https://shop.test/a.png' } });
    expect(lines[3]!.text).toHaveLength(30_000);
    expect(pageLines(html).lines[2]!.clipped).toBe(28_000);
    expect(pageLines(`<p title="${long}">`, { view: 'html', rich: true }).lines[0]).toEqual({ line: 1, text: `<p title="${long}">` });
  });
});
