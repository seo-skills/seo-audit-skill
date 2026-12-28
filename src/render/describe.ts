/**
 * Page JavaScript defining `describe(element)`: a short selector for an
 * element in a probe result, such as `main>div.card>img` or `button#menu`.
 * It stops at an id or after four levels, and keeps the last levels that fit in
 * 160 characters.
 * Interpolated into the probe and collector scripts, which run in the page.
 */
export const DESCRIBE_ELEMENT = `const describe = (node) => {
    const parts = [];
    let el = node;
    while (el && el.nodeType === 1 && parts.length < 4) {
      let part = el.localName;
      if (el.id) {
        parts.unshift(part + '#' + el.id);
        break;
      }
      const classes = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
      if (classes.length) part += '.' + classes.join('.');
      parts.unshift(part);
      if (el.localName === 'body') break;
      el = el.parentElement;
    }
    const text = parts.join('>');
    if (text.length <= 160) return text;
    const end = text.slice(text.length - 160);
    return end.slice(end.indexOf('>') + 1);
  };`;
