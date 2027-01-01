import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { shareButtonsRule } from './share-buttons.js';
import { socialProfilesRule } from './social-profiles.js';

const page = (href: string) => createTestContext(`<html><head><script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script></head><body><article><h1>T</h1><a href="${href}">X</a></article></body></html>`, { url: 'https://example.com/blog/post' });

describe('twitter.com/home?status=', () => {
  const link = 'https://twitter.com/home?status=https://example.com/blog/post';

  it('posts the page and is nobody\'s profile', async () => {
    expect(JSON.stringify((await socialProfilesRule.run(page(link))).details)).not.toContain('Twitter/X');
    expect(JSON.stringify((await shareButtonsRule.run(page(link))).details)).toContain('Twitter/X');
  });

  it('leaves an account whose name begins so', async () => {
    expect(JSON.stringify((await socialProfilesRule.run(page('https://twitter.com/homedesign'))).details)).toContain('Twitter/X');
  });
});
