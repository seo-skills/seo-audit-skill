import { describe, expect, it } from 'vitest';
import { imageFileName, imageFormat, originalImage } from './image-proxy.js';

describe('the file and format behind an image service', () => {
  it.each([
    ['https://a.test/_next/image?url=%2Fimg%2F2.jpg&w=640&q=75', '2.jpg', 'auto'],
    ['https://a.test/_next/image?url=%2Fimg%2Fbag.svg&w=640&q=75', 'bag.svg', 'svg'],
    ['https://a.test/_vercel/image?url=https%3A%2F%2Fb.test%2Fshoe.png&w=640', 'shoe.png', 'auto'],
    ['https://a.test/.netlify/images?url=/shoe.png&w=640', 'shoe.png', 'auto'],
    ['https://a.test/_image?href=%2F_astro%2Fshoe.B1.png&w=640&f=webp', 'shoe.B1.png', 'webp'],
    ['https://wsrv.nl/?url=b.test/shoe.png&output=webp', 'shoe.png', 'webp'],
    ['https://a.test/cdn-cgi/image/width=80,format=auto/https://b.test/shoe.png', 'shoe.png', 'auto'],
    ['https://a.test/cdn-cgi/image/width=80/uploads/shoe.png', 'shoe.png', 'png'],
    ['https://a.test/image/https%3A%2F%2Fb.test%2Fx%2FUntitled.png?table=block', 'Untitled.png', 'png'],
    ['https://miro.medium.com/v2/resize:fit:640/format:webp/1*ab.png', '1*ab.png', 'webp'],
    ['https://res.cloudinary.com/x/image/upload/f_auto,q_auto/shoe.jpg', 'shoe.jpg', 'auto'],
    ['https://x.imgix.net/shoe.jpg?auto=format,compress', 'shoe.jpg', 'auto'],
    ['https://a.test/shoe.JPG?v=2#top', 'shoe.JPG', 'jpg'],
    ['https://a.test/shoe.webp?url=https://b.test/page', 'shoe.webp', 'webp'],
    ['https://a.test/image?id=5', 'image', ''],
    ['https://a.test/100%25-cotton%.png', '100%25-cotton%.png', 'png'],
  ])('%s', (address, name, format) => {
    expect([imageFileName(address), imageFormat(address)]).toEqual([name, format]);
  });

  it('is the address itself when no service is in between', () => {
    expect(originalImage('/a.png')).toBe('/a.png');
    expect(originalImage('https://a.test/_next/image?url=%2F_next%2Fimage%3Furl%3D%252Fa.png')).toBe('/a.png');
  });
});
