import { expect, it } from 'vitest';
import { withScheme } from './typed-address.js';

it('adds https, and http where a development server answers', () => {
  expect(['example.com', ' shop.test/a ', 'example.com:8443', '8.8.8.8', '100.64.0.1', '10.example.com', 'localhost.example.com'].map(withScheme)).toEqual([
    'https://example.com', 'https://shop.test/a', 'https://example.com:8443', 'https://8.8.8.8', 'https://100.64.0.1', 'https://10.example.com', 'https://localhost.example.com',
  ]);
  expect(['localhost', 'localhost:3000/a?b=1', '127.0.0.1:8791', '[::1]:3000', 'app.localhost', '192.168.1.20', '10.0.0.4:80', '172.16.3.1', '172.32.3.1'].map(withScheme)).toEqual([
    'http://localhost', 'http://localhost:3000/a?b=1', 'http://127.0.0.1:8791', 'http://[::1]:3000', 'http://app.localhost', 'http://192.168.1.20', 'http://10.0.0.4:80', 'http://172.16.3.1', 'https://172.32.3.1',
  ]);
});

it('sends an address with a scheme, or none at all, as it is', () => {
  expect(['https://127.0.0.1:8791', 'ftp://example.com', 'HTTP://x.test', '', '  '].map(withScheme)).toEqual(['https://127.0.0.1:8791', 'ftp://example.com', 'HTTP://x.test', '', '']);
});
