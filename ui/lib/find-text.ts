/** Where a text is on the screen: what the desktop app's Find looks through, as a browser's would */

export interface Piece {
  text: string;
  /** Pieces of one block read as one run of text; a match does not cross into the next */
  block: unknown;
}

export interface Match {
  from: { piece: number; at: number };
  to: { piece: number; at: number };
}

export function findMatches(pieces: readonly Piece[], query: string): Match[] {
  const wanted = query.toLowerCase();
  if (!wanted.trim()) return [];
  // A letter that grows in lower case ("İ") would shift every place after it
  const lower = (text: string) => [...text].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
  const matches: Match[] = [];
  for (let first = 0; first < pieces.length; ) {
    let last = first;
    const starts = [0];
    let text = lower(pieces[first]!.text);
    while (last + 1 < pieces.length && pieces[last + 1]!.block === pieces[first]!.block) {
      starts.push(text.length);
      text += lower(pieces[++last]!.text);
    }
    const place = (at: number, end: boolean) => {
      let i = starts.length - 1;
      while (i > 0 && (end ? starts[i]! >= at : starts[i]! > at)) i--;
      return { piece: first + i, at: at - starts[i]! };
    };
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
      matches.push({ from: place(at, false), to: place(at + wanted.length, true) });
    }
    first = last + 1;
  }
  return matches;
}

const BLOCKS = 'p, li, td, th, h1, h2, h3, h4, dt, dd, summary, button, label, pre, div, section, header';

/** Every place `query` is drawn inside `root`, in reading order */
export function rangesOf(root: Element, query: string): Range[] {
  const nodes: Text[] = [];
  const pieces: Piece[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || !node.data.trim() || !parent.checkVisibility({ visibilityProperty: true }) || parent.closest('.sr-only, svg')) continue;
    nodes.push(node);
    pieces.push({ text: node.data, block: parent.closest(BLOCKS) });
  }
  return findMatches(pieces, query).map(({ from, to }) => {
    const range = document.createRange();
    range.setStart(nodes[from.piece]!, from.at);
    range.setEnd(nodes[to.piece]!, to.at);
    return range;
  });
}
