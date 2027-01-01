/**
 * Whether a page holds a sign-in form of its own. The address alone does not
 * say so: `/books/giris` is the introduction of a book as well.
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../types.js';
import { DIALOG, NOT_ON_PAGE } from '../rules/a11y/visible-text.js';
import { DOCUMENT_TITLE } from '../rules/document-title.js';
import { SIGN_IN_HEADING } from '../rules/local-phrases.js';
import { fold, titleSegments } from './error-screen.js';

/** Where a shop keeps the sign-in box and the newsletter form of every page */
const OF_EVERY_PAGE = `header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"], ${DIALOG}, ${NOT_ON_PAGE}`;

/** A password field, one that a site's own element draws included */
const PASSWORD = '[type="password" i]';

/** The name asked for first, where the password comes on the next screen or by email */
const WHO = ['[type="email" i]', '[autocomplete~="username" i]', '[name*="email" i]', '[name*="user" i]'].map((field) => `form input${field}:not([type="hidden" i])`).join(', ');

const HEADINGS = new Set(SIGN_IN_HEADING.map(fold));
/** "Sign in to your account": the phrase goes on to what the form opens */
const SIGN_IN_TO = /^(?:sign|log) ?in to\s/;

/** Whether the title or the H1 calls the page a sign-in form */
function isCalledSignIn($: CheerioAPI): boolean {
  const said = [$(DOCUMENT_TITLE).first().text(), $('h1').first().text()].flatMap(titleSegments).map(fold);
  return said.some((segment) => HEADINGS.has(segment) || SIGN_IN_TO.test(segment));
}

function holdsForm($: CheerioAPI): boolean {
  const own = (selector: string): boolean => $(selector).toArray().some((field) => $(field).closest(OF_EVERY_PAGE).length === 0);
  // A newsletter form asks for an email too, so that field needs the page's name beside it
  return own(PASSWORD) || (own(WHO) && isCalledSignIn($));
}

/** Whether the page has a password field, or a form that asks who signs in, as served or in the browser */
export function hasSignInForm({ $, rendered$ }: Pick<AuditContext, '$' | 'rendered$'>): boolean {
  return holdsForm($) || (rendered$ !== undefined && holdsForm(rendered$));
}
