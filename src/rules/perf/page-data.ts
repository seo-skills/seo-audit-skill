/**
 * A script that only hands the page's data to its framework: React Server
 * Components' payload (Next.js), the loader data React Router and Remix write
 * or stream, and the data SvelteKit starts the page with. It differs from page
 * to page, so no file could hold it, and what looks like a comment in it is
 * text in a string.
 */
const PAGE_DATA =
  /^\s*\(?\s*(?:(?:self|window)\.)?(?:__next_f\b|__(?:reactRouter|remix)Context\.streamController\.enqueue\(|__remixContext(?:\s*=|\.[rp]\())/;
const SVELTEKIT = /^\s*\{\s*__sveltekit_\w+\s*=/;

export const isPageData = (script: string): boolean => PAGE_DATA.test(script) || (SVELTEKIT.test(script) && /\bkit\.start\([^)]*\bdata\s*:/.test(script));
