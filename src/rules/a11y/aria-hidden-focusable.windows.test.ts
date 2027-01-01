import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { ariaHiddenFocusableRule } from './aria-hidden-focusable.js';

const status = async (html: string) => (await ariaHiddenFocusableRule.run(createTestContext(`<html><body>${html}</body></html>`))).status;
const box = (attributes: string, inside = '<button>Close</button>') => `<div ${attributes} aria-hidden="true">${inside}</div>`;

describe('a11y-aria-hidden-focusable and closed windows', () => {
  it.each(['exit-modal__shade', 'modal fade', 'newsletter-popup', 'lightbox', 'modal-header modal', 'modal" data-state="closed'])('leaves class="%s" to a render', async (name) => {
    expect(await status(box(`class="${name}"`))).toBe('not-measured');
  });

  it.each([
    ['is shown', box('class="modal show"')],
    ['is shown, in Bootstrap 3', box('class="modal fade in"')],
    ['is open by its modifier', box('class="popup popup--open"')],
    ['is visible', box('class="lightbox is-visible"')],
    ['is displayed inline', box('class="modal" style="display: block"')],
    ['is an open <dialog>', '<dialog open class="modal" aria-hidden="true"><button>Close</button></dialog>'],
    ['is a part of an open <dialog>', `<dialog open>${box('class="modal__shade"')}</dialog>`],
    ['has the state "open"', box('class="modal" data-state="open"')],
    ['holds the hidden part and is open', `<div class="exit-modal is-open">${box('class="exit-modal__shade"')}</div>`],
  ])('fails for a window that %s', async (_, html) => {
    expect(await status(html)).toBe('fail');
  });

  it.each([
    ['a gallery', box('class="lightbox-gallery"')],
    ['a part of a window', box('class="modal-header"')],
    ['what opens a window', box('class="card popup__trigger"')],
    ['a slide of a carousel', box('class="slick-slide"')],
    ['text for screen readers', box('class="visually-hidden"')],
    ['a slide on a page that has lightboxes', `<div class="lightbox-gallery">${box('class="slide"')}</div>`],
    ['the page behind an open window', `<div class="modal-open">${box('class="page"')}</div>`],
  ])('fails for %s', async (_, html) => {
    expect(await status(html)).toBe('fail');
  });
});
