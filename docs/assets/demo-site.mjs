// An invented shop on this computer, for the README's pictures and examples.
// It answers as a proxy, for any host name, so an audit of https://shop.test
// reaches it although no such site exists, and nothing leaves the computer.
//
//   node docs/assets/demo-site.mjs [host]      # shop.test when none is given
//
// prints the variables to export before `seomator`, and serves until Ctrl-C.
// The shop has two versions: POST http://127.0.0.1:<port>/version/2 switches,
// so that two audits have something to compare. Needs openssl on PATH.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WORDS = 'clay glaze kiln handle bowl mug plate saucer rim foot studio potter wheel slip fired stoneware porcelain matte gloss speckled cream blue green dishwasher oven gift set small large every day table morning coffee tea soup bread'.split(' ');
/** The same words for the same page on every run */
function text(seed, length) {
  let state = [...seed].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);
  return Array.from({ length }, () => WORDS[(state = (state * 1103515245 + 12345) >>> 0) % WORDS.length]).join(' ');
}

const PRODUCTS = ['blue-mug', 'cream-mug', 'speckled-mug', 'soup-bowl', 'salad-bowl', 'dinner-plate', 'side-plate', 'espresso-cup', 'tea-pot', 'milk-jug', 'egg-cup', 'fruit-bowl'];
const POSTS = ['how-a-mug-is-made', 'care-for-stoneware', 'choosing-a-glaze', 'our-new-kiln', 'gift-guide', 'visiting-the-studio'];
const title = (slug) => slug.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

/** Every page of a version, by path */
function pagesOf(version, origin) {
  const pages = new Map();
  const add = (path, page) => pages.set(path, { words: 420, description: `${page.title}. Handmade in our studio in small batches and sent within two days.`, ...page });
  add('/', { title: 'Shop Test: handmade ceramics', words: 380 });
  add('/shop', { title: 'All ceramics', words: 260 });
  add('/blog', { title: 'Notes from the studio', words: 240 });
  add('/about', { title: 'About the studio' });
  add('/contact', { title: 'Contact us', words: 90 });
  add('/help/delivery', { title: 'Delivery and returns', words: version === 1 ? 640 : 320 });
  add('/help/care', { title: 'Delivery and returns' });
  add('/basket', { title: 'Your basket', words: 30, noindex: true });
  PRODUCTS.forEach((slug, i) =>
    add(`/shop/${slug}`, {
      title: i % 4 === 3 ? 'Handmade bowl' : `${title(slug)}, handmade stoneware`,
      ...(version === 1 && i < 5 && { description: '' }),
      product: { price: i === 2 ? undefined : `${18 + i * 4}.00`, image: i % 3 !== 0 },
      body: `<a href="/shop/${PRODUCTS[(i + 1) % PRODUCTS.length]}">Next: ${title(PRODUCTS[(i + 1) % PRODUCTS.length])}</a>`,
    }));
  POSTS.forEach((slug, i) =>
    add(`/blog/${slug}`, {
      title: title(slug),
      words: 700,
      body: [
        '<a href="/shop/blue-cup">The blue cup</a>', // redirects
        `<a href="/${version === 1 ? 'sale' : 'spring-sale'}">The sale</a>`, // broken, another one in version 2
        i % 2 ? '<a href="https://partner.test/clay">Our clay</a>' : '<a href="https://partner.test/gone">The fair</a>',
      ].join(' '),
    }));
  if (version === 2) add('/shop/gift-card', { title: 'Gift card' });
  return { pages, origin };
}

function render({ pages, origin }, path) {
  const { title: name, description, words, noindex, product, body = '' } = pages.get(path);
  const links = ['/', '/shop', '/blog', '/about', '/contact', '/help/delivery', '/help/care', '/basket'].map((to) => `<a href="${to}">${pages.get(to).title}</a>`).join(' ');
  const under = [...pages].filter(([one]) => path !== '/' && one.startsWith(`${path}/`)).map(([one, page]) => `<li><a href="${one}">${page.title}</a></li>`).join('');
  const data = product && { '@context': 'https://schema.org', '@type': 'Product', name, ...(product.image && { image: `${origin}/img/product.png` }), offers: { '@type': 'Offer', price: product.price, priceCurrency: 'EUR' } };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">${description ? `<meta name="description" content="${description}">` : ''}${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${origin}${path}"><link rel="stylesheet" href="/css/site.css"><script src="/js/shop.js" defer></script>
${data ? `<script type="application/ld+json">${JSON.stringify(data)}</script>` : ''}</head>
<body><header><nav>${links}</nav></header><main><h1>${name}</h1>
<img src="/img/${product ? 'product' : 'studio'}.png" width="600" height="400"${product ? '' : ' alt="The studio"'}>${path === '/about' ? '<img src="/img/team.png" alt="The team">' : ''}
<p>${text(path, words)}.</p>${under ? `<ul>${under}</ul>` : ''}${body}</main>
<footer><a href="/privacy">Privacy</a> <a href="/contact">Contact</a></footer></body></html>`;
}

/** @returns the variables that send `seomator` here, and how to change the version or stop */
export async function startDemoSite(host = 'shop.test') {
  const work = mkdtempSync(join(tmpdir(), 'seomator-demo-site-'));
  const [key, cert] = [join(work, 'key.pem'), join(work, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '90', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host},DNS:www.${host},DNS:partner.test`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
  let version = 1;
  const origin = `https://${host}`;
  const picture = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(420_000)]);

  const answer = (request, response) => {
    // A request through a proxy names the whole address
    const { hostname, pathname, protocol } = new URL(request.url, `${request.socket.encrypted ? 'https' : 'http'}://${request.headers.host}`);
    const send = (status, type, body, headers = {}) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'max-age=3600', ...headers });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    if (request.method === 'POST' && hostname === '127.0.0.1') return (version = Number(pathname.split('/').at(-1)) || 1), send(200, 'text/plain', `version ${version}\n`);
    if (hostname === 'partner.test') return pathname === '/clay' ? send(200, 'text/html', '<title>Clay</title>') : send(404, 'text/html', '<title>Gone</title>');
    if (hostname !== host && hostname !== `www.${host}`) return send(404, 'text/plain', 'Not a host of the demo');
    if (protocol === 'http:' || hostname !== host) return send(301, 'text/plain', '', { location: `${origin}${pathname}` });
    const site = pagesOf(version, origin);
    if (pathname === '/robots.txt') return send(200, 'text/plain', `User-agent: *\n${version === 1 ? '' : 'Disallow: /basket\n'}Sitemap: ${origin}/sitemap.xml\n`);
    if (pathname === '/sitemap.xml') return send(200, 'application/xml', `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...site.pages.keys(), '/shop/blue-cup'].map((path) => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`);
    if (pathname === '/shop/blue-cup') return send(301, 'text/plain', '', { location: '/shop/blue-mug' });
    if (pathname === '/css/site.css') return send(200, 'text/css', 'body{max-width:60rem;margin:auto;font:1rem sans-serif;color:#222}');
    if (pathname === '/js/shop.js') return send(200, 'text/javascript', `// ${text('shop.js', 9000)}\n`);
    if (/^\/img\/(product|studio)\.png$/.test(pathname)) return send(200, 'image/png', picture);
    return site.pages.has(pathname) ? send(200, 'text/html; charset=utf-8', render(site, pathname)) : send(404, 'text/html', '<!doctype html><title>Not found</title><h1>Not found</h1>');
  };

  const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));
  const secure = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, answer);
  const securePort = await listen(secure);
  const proxy = createServer(answer);
  proxy.on('connect', (_request, socket, head) => {
    const inside = connect(securePort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      inside.write(head);
      inside.pipe(socket).pipe(inside);
    });
    inside.on('error', () => socket.destroy());
    socket.on('error', () => inside.destroy());
  });
  const port = await listen(proxy);
  return {
    port,
    env: { HTTP_PROXY: `http://127.0.0.1:${port}`, HTTPS_PROXY: `http://127.0.0.1:${port}`, NO_PROXY: '127.0.0.1', NODE_EXTRA_CA_CERTS: cert, SEOMATOR_NO_UPDATE_CHECK: '1' },
    setVersion: (next) => void (version = next),
    close: () => [proxy, secure].forEach((server) => (server.close(), server.closeAllConnections())),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { env } = await startDemoSite(process.argv[2]);
  for (const [name, value] of Object.entries(env)) console.log(`export ${name}=${value}`);
}
