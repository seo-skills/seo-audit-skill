import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { oncePerDocument } from '../../../pages/page-document.js';
import { withDescendants } from './nesting.js';

/**
 * What a box that shows code calls itself, where it is no `<pre>` or `<code>`:
 * `CodeEditor`, `code-block__line`, `hljs`. A `coupon-code` is no such box.
 */
const NAMES_CODE =
  /(?:^|[-_])(?:code-?(?:editor|block|snippet|graphic|lines?|sample|example|mirror|window|wrapper|container)|hljs|prism|shiki|torchlight)(?=$|[-_])/i;

const kebab = (name: string): string => name.replace(/([a-z])([A-Z])/g, '$1-$2');

/** Every node inside a box named for code */
export const inCodeBoxes = oncePerDocument(($: CheerioAPI): ReadonlySet<AnyNode> =>
  withDescendants(
    $('[class*="code" i], [data-js-target*="code" i], [class*="hljs" i], [class*="prism" i], [class*="shiki" i], [class*="torchlight" i]')
      .toArray()
      .filter((el) => !/^(?:html|body|main|article)$/.test(el.name))
      .filter(({ attribs }) => `${attribs['class'] ?? ''} ${attribs['data-js-target'] ?? ''}`.split(/[\s.]+/).some((name) => NAMES_CODE.test(kebab(name))))
  )
);
