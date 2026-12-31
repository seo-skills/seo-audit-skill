import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { legalHubLink } from './legal-link.js';

const hub = (text: string) => legalHubLink(createTestContext(`<footer><a href="/p/12">${text}</a></footer>`, { url: 'https://www.example.com/shoes' }))?.text;

it('knows the page for all legal texts, on one page with the contact too', () => {
  for (const text of ['Legal', 'Mentions légales', 'Mentions légales et contact', 'Aviso legal y contacto', 'Contact & legal notice']) expect(hub(text), text).toBe(text);
});

it('takes no department for one', () => {
  for (const text of ['Legal and tax', 'Legal & compliance', 'Illegal contact']) expect(hub(text), text).toBeUndefined();
});
