/**
 * An address is drawn spelled out and cut to its column. What is copied from
 * the page is the address itself, whole, whatever part of it was selected.
 */

/** Rows and cells keep their table around them, or their text would run together */
function around(range: Range): HTMLElement {
  const box = document.createElement('div');
  const inside = range.commonAncestorContainer;
  const element = inside instanceof Element ? inside : inside.parentElement;
  const tags = { TABLE: ['table'], THEAD: ['table', 'thead'], TBODY: ['table', 'tbody'], TR: ['table', 'tbody', 'tr'] }[element?.tagName ?? ''] ?? [];
  let into: HTMLElement = box;
  for (const tag of tags) into = into.appendChild(document.createElement(tag));
  into.append(range.cloneContents());
  return box;
}

export function onCopy(event: ClipboardEvent): void {
  const selection = document.getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed || selection.rangeCount === 0) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  const range = selection.getRangeAt(0);
  const within = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-url]');
  const [from, to] = [within(range.startContainer), within(range.endContainer)];
  let box: HTMLElement;
  if (from && from === to) {
    // Part of an address in a sentence is that part; one cut to a line has no parts to choose from
    if (!from.matches('.url-text') && String(selection).trim() !== from.textContent) return;
    box = document.createElement('div');
    box.textContent = from.dataset.url!;
  } else {
    box = around(range);
    const urls = box.querySelectorAll<HTMLElement>('[data-url]');
    if (urls.length === 0) return;
    for (const one of urls) one.textContent = one.dataset.url!;
  }
  // Only what is in the document has its text laid out
  box.style.cssText = 'position:fixed;left:-99999px;top:0';
  document.body.append(box);
  const text = box.innerText ?? box.textContent ?? '';
  box.remove();
  box.removeAttribute('style');
  event.preventDefault();
  event.clipboardData.setData('text/plain', text);
  event.clipboardData.setData('text/html', box.innerHTML);
}

/** For the life of the window */
export function copyWholeUrls(): () => void {
  document.addEventListener('copy', onCopy);
  return () => document.removeEventListener('copy', onCopy);
}
