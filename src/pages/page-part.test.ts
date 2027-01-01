import { expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { landmarkRegionsRule } from '../rules/a11y/landmark-regions.js';
import { mainLandmarkRule } from '../rules/a11y/main-landmark.js';
import { skipLinkRule } from '../rules/a11y/skip-link.js';

const PART = '<h2>Privacy notice</h2><p>Text a script shows in a window.</p>';
const run = (html: string, path: string) => mainLandmarkRule.run(createTestContext(html, { url: `https://shop.test${path}` }));

it('asks no landmark of a piece of HTML from a service address', async () => {
  for (const path of ['/srv/service/content/notice', '/ajax/cart', '/api/v1/notice']) expect(await run(PART, path), path).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
});

it('asks it of an old page without those tags, and of a whole page in such a folder', async () => {
  expect((await run(PART, '/files/interview.php')).status).toBe('fail');
  expect((await run(`<html><body>${PART}</body></html>`, '/api/reference')).status).toBe('fail');
  expect((await run(`<title>Notice</title>${PART}`, '/services/notice')).status).toBe('fail');
  // The last part names the page itself
  expect((await run(PART, '/services')).status).toBe('fail');
});

it('the rules on regions and skip links answer alike', async () => {
  const at = (html: string, path: string) => createTestContext(html, { url: `https://shop.test${path}` });
  const links = `<nav>${'<a href="/x">Item</a>'.repeat(12)}</nav>${PART}`;
  for (const rule of [landmarkRegionsRule, skipLinkRule]) {
    expect(await rule.run(at(links, '/ajax/menu')), rule.id).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await rule.run(at(links, '/files/interview.php'))).status, rule.id).toBe('warn');
  }
});
