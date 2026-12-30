import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { termsOfServiceRule } from './terms-of-service.js';

const run = (body: string) => termsOfServiceRule.run(createTestContext(`<html><body><main>${body}</main></body></html>`, { url: 'https://example.com/a' }));

describe('eeat-terms-of-service: which sites need terms', () => {
  it.each([
    ['a caption', '<div class="col image-comment">4 May 1921, a newspaper</div>'],
    ['the stars of a testimonial', '<div class="testimonial-review-wrap"><img class="testimonial-review-star" alt=""></div>'],
    ['a count of no comments', '<li class="meta-comment"><a href="/post">No Comments</a></li>'],
    ['a book sold in another shop', '<a class="buy-now" href="https://shop.test/book">Buy now</a>'],
    ['a webinar on another service', '<a class="btn btn-register" href="https://meet.test/w/1">Register</a><a href="https://meet.test/w/1">Sign Up for the webinar</a>'],
    ['a button that only looks like the cart\'s', '<a class="button cart" href="#form">Join the programme</a>'],
    ['a list called a register', '<div class="register"><a class="register-row" href="/blog/taste">On good taste</a></div>'],
    ['stars without a review', '<div class="review-flex-wrap"><img class="review-star" alt=""></div>'],
    ['comments that are closed', '<div class="comments-area"><h2>No Comments</h2><p>We have turned off comments.</p></div>'],
    ['letters by e-mail', '<a href="/email-signup">Sign Up for email alerts</a>'],
  ])('leaves out %s', async (_, body) => {
    const result = await run(body);
    expect(result.status).toBe('pass');
    expect(result.message).toMatch(/may not be required/);
  });

  it.each([
    ['a cart', '<a class="cart-link" href="/cart"></a>'],
    ['a button that buys', '<button class="add-to-cart">Add to cart</button>'],
    ['a button for an account', '<a class="btn-register" href="/account/new">Create an account</a>'],
    ['an account on another host of the site', '<a class="login" href="https://app.example.com/">Log in</a>'],
    ['comments', '<div class="comments-area"><ol><li class="comment">Nice</li></ol></div>'],
  ])('still asks a site with %s', async (_, body) => {
    expect((await run(body)).status).toBe('warn');
  });

  it.each(['Privacy &amp; terms', 'Datenschutz und AGB', 'Privacidade e termos'])('accepts one page for both texts: %s', async (text) => {
    expect((await run(`<a class="login" href="/login">Log in</a><a href="/legal/x">${text}</a>`)).message).toMatch(/link found/);
  });
});
