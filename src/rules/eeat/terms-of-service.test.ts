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
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it.each([
    ['a cart and a price', '<a class="cart-link" href="/cart"></a><span class="product-price">1.299,90 TL</span>'],
    ['a cart and a button that buys', '<a href="/sepet">Sepetim</a><button class="add-to-cart">Add to cart</button>'],
    ['an offer in its data and a checkout', '<script type="application/ld+json">{"@type":"Product","name":"Chair","offers":{"@type":"Offer","price":"5"}}</script><form action="/checkout"></form>'],
    ['a group of products with an offer, and the wallets of a checkout', '<script type="application/ld+json">{"@type":"ProductGroup","name":"Chair","offers":{"@type":"AggregateOffer","lowPrice":"5"}}</script><script src="/cdn/shopifycloud/storefront/assets/shopify_pay/storefront.js"></script><a href="/chairs">Chairs</a>'],
    ['a cart and the price of the product it shares', '<a class="cart-link" href="/cart"></a><meta property="product:price:amount" content="24.90">'],
    ['a button for an account and a sign-in', '<a class="btn-register" href="/account/new">Create an account</a><a href="/giris">Giriş Yap</a>'],
    ['an account on another host of the site', '<a class="login" href="https://app.example.com/">Log in</a><a href="https://app.example.com/signup">Start</a>'],
    ['comments and a registration', '<a href="/register">Join</a><div class="comments-area"><ol><li class="comment">Nice</li></ol></div>'],
  ])('still asks a site with %s', async (_, body) => {
    expect((await run(body)).status).toBe('warn');
  });

  it.each([
    ['a cart', '<a class="cart-link" href="/cart"></a>', ['cart']],
    ['a cart and its icon', '<a class="cart-link" href="/cart"></a><i class="icon-cart"></i><svg class="basket"></svg>', ['cart']],
    ['a button that buys a ticket', '<button class="buy-now">Buy now</button>', ['purchase button']],
    ['the wallets of a checkout', '<shop-pay-button></shop-pay-button>', ['payment button']],
    ['a card service, which takes donations too', '<script src="https://js.stripe.com/v3/"></script><a href="/cart" class="cart-link"></a>', ['cart']],
    ['a price', '<span class="product-price">$5</span>', ['product price']],
    ['a product without an offer', '<script type="application/ld+json">{"@type":"Product","name":"Chair"}</script><span class="product-price">$5</span>', ['product price']],
    ['a sign-in for the owner, beside comments', '<a href="/wp-login.php" class="login">Log in</a><ol><li class="comment">Nice</li></ol>', ['sign-in', 'visitor replies']],
    ['a sign-in to reply', '<div class="comments-area"><ol><li class="comment">Nice</li></ol><a class="login" href="/login">Log in to reply</a><a class="register" href="/register">Register</a></div>', ['visitor replies']],
  ])('does not ask on the strength of %s alone', async (_, body, evidence) => {
    expect(await run(body)).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { evidence } });
  });

  it('is advice, and moves no score', () => {
    expect(termsOfServiceRule.advisory).toBe(true);
  });

  it('says what it saw, and shows the link that comes closest', async () => {
    const result = await run('<a href="/cart" class="cart-link"></a><span class="product-price">$5</span><footer><a href="/legal/conditions-of-sale">Conditions of sale</a></footer>');
    expect(result.message).toBe('No link on this page has a name this check knows for a terms of service page; the closest is "Conditions of sale" (/legal/conditions-of-sale); the page shows cart and product price, so visitors may look for them');
    expect(result.details?.recommendation).not.toContain('Conditions');
  });

  it.each(['Privacy &amp; terms', 'Datenschutz und AGB', 'Privacidade e termos'])('accepts one page for both texts: %s', async (text) => {
    expect((await run(`<a class="login" href="/login">Log in</a><a href="/legal/x">${text}</a>`)).message).toMatch(/link found/);
  });
});
