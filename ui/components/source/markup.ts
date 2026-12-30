/** Light colouring of one line of HTML: names, attributes, values and comments. Anything else is plain text. */

export type MarkupKind = 'tag' | 'attribute' | 'value' | 'comment';

export interface MarkupRun {
  from: number;
  to: number;
  kind: MarkupKind;
}

const TAG = /<!--[\s\S]*?(?:-->|$)|<[/!?]?[a-zA-Z][^\s/>]*/g;
/** Inside a tag: its end, or an attribute with its value */
const ATTRIBUTE = /\s*(?:(\/?>)|([^\s=/>]+)(\s*=\s*)?|\/)/y;
const VALUE = /"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]+/y;

export function markup(text: string): MarkupRun[] {
  const runs: MarkupRun[] = [];
  // A piece of a script or a style sheet is not markup, though it can hold a `<`
  if (!/^\s*</.test(text)) return runs;
  const add = (from: number, to: number, kind: MarkupKind) => void runs.push({ from, to, kind });
  TAG.lastIndex = 0;
  for (let tag = TAG.exec(text); tag; tag = TAG.exec(text)) {
    let at = tag.index + tag[0].length;
    if (tag[0].startsWith('<!--')) {
      add(tag.index, at, 'comment');
      continue;
    }
    add(tag.index, at, 'tag');
    while (at < text.length) {
      ATTRIBUTE.lastIndex = at;
      const found = ATTRIBUTE.exec(text);
      if (!found || found[0] === '') break;
      const [whole, end, name, equals] = found;
      const from = at + whole.length - (end ?? `${name ?? ''}${equals ?? ''}`).length;
      at += whole.length;
      if (end) {
        add(from, at, 'tag');
        break;
      }
      if (!name) continue;
      add(from, from + name.length, 'attribute');
      if (!equals) continue;
      VALUE.lastIndex = at;
      const value = VALUE.exec(text);
      if (!value) continue;
      add(at, at + value[0].length, 'value');
      at += value[0].length;
    }
    TAG.lastIndex = at;
    // What follows a script's own tag is code until the tag that ends it
    if (/^<(?:script|style)$/i.test(tag[0])) {
      const end = text.toLowerCase().indexOf(`</${tag[0].slice(1).toLowerCase()}`, at);
      if (end === -1) break;
      TAG.lastIndex = end;
    }
  }
  return runs;
}
