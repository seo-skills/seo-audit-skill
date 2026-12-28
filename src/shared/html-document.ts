/**
 * Whether what `/robots.txt` or `/sitemap.xml` answered is a web page. A
 * single-page app serves its shell, with status 200, at every address it does
 * not know, and an app behind a login sends every address to its sign-in page.
 */
export function isHtmlDocument(body: string): boolean {
  return /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)[\s>]/i.test(body);
}
