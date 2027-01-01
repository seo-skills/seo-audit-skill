import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { urlStructureRule } from '../technical/url-structure.js';
import { underscoresRule } from './underscores.js';
import { uppercaseRule } from './uppercase.js';

const at = (path: string, head = '') => createTestContext(`<html><head>${head}</head><body><h1>x</h1></body></html>`, { url: `https://example.com${path}` });
const status = async (rule: AuditRule, path: string, head = '') => (await rule.run(at(path, head))).status;
const author = (fields: object) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', author: { '@type': 'Person', ...fields } })}</script>`;

describe('a user name in an address', () => {
  it.each([
    ['/@lamp_fan/posts', ''],
    ['/users/lamp_fan', ''],
    ['/u/lamp_fan/items/1', ''],
    ['/pt-BR/users/lamp_fan', ''],
    ['/lamp_fan', "<title>@lamp_fan's page - Site</title>"],
    ['/lamp_fan', '<meta property="og:title" content="Posts by @lamp_fan">'],
    ['/lamp_fan/items/c218', author({ name: 'Lamp', identifier: 'lamp_fan' })],
    ['/lamp_fan/items/c218', author({ name: 'lamp_fan' })],
  ])('%s keeps its underscore', async (path, head) => {
    expect(await underscoresRule.run(at(path, head))).toMatchObject({ status: 'pass', details: { keptNames: [expect.stringContaining('lamp_fan')] } });
    expect((await urlStructureRule.run(at(path, head))).message).not.toContain('underscores');
  });

  it('keeps its capitals', async () => {
    expect(await uppercaseRule.run(at('/authors/LampFan', author({ name: 'LampFan' })))).toMatchObject({ status: 'pass', details: { keptNames: ['LampFan'] } });
  });

  it.each([
    ['/lamp_fan', ''],
    ['/blue_lamps', '<title>Blue lamps, sold by @lamp_fan</title>'],
    ['/blue_lamps', '<title>Mail us at shop@blue_lamps</title>'],
    ['/blue_lamps', author({ name: 'Blue Lamps' })],
    ['/members/annual_meeting', ''],
    ['/blue_lamps', '<title>blue_lamps</title>'],
    ['/user/first_steps.html', ''],
    ['/docs/user/first_steps', ''],
    ['/users/sign_in', ''],
    ['/users/forgot_password', ''],
    ['/authors/ada_lovelace', ''],
    ['/blue_lamps', '<script type="application/ld+json">{"@type":"Product","name":"blue_lamps"}</script>'],
  ])('%s is words where nothing says that it is one', async (path, head) => {
    expect(await status(underscoresRule, path, head)).toBe('warn');
    expect(await status(urlStructureRule, path, head)).toBe('fail');
  });

  it('is left as it is in the advice about the rest', async () => {
    const { details } = await underscoresRule.run(at('/users/lamp_fan/blue_lamps'));
    expect(details).toMatchObject({ underscoreCount: 1, fix: 'Replace underscores with hyphens: /users/lamp_fan/blue-lamps' });
  });
});

describe('an identifier in an address', () => {
  it('has the capitals it was made with', async () => {
    expect(await uppercaseRule.run(at('/templates/tplK4vbd7a9R3xwqz'))).toMatchObject({ status: 'pass', details: { keptNames: ['tplK4vbd7a9R3xwqz'] } });
    expect(await uppercaseRule.run(at('/en-US/QrT4W8kBY6ZL'))).toMatchObject({ status: 'pass' });
  });

  it.each(['tplmQ88XKDGZVLT5K', 'tplhRcvmnq4zzPMB7', 'tpl6HtmVKZwo6CPD3'])('%s looks a little like words and is one', async (id) => {
    expect(await status(uppercaseRule, `/templates/plan/${id}`)).toBe('pass');
  });

  it('is left alone where words beside it have some', async () => {
    const { status: is, details } = await uppercaseRule.run(at('/News/About-Us-QrT4W8kBY6ZL'));
    expect(is).toBe('warn');
    expect(details).toMatchObject({ uppercaseCharacters: ['N', 'A', 'U'], uppercaseCount: 3 });
    expect(details?.fix).toBe('Change URL to lowercase: /news/about-us-QrT4W8kBY6ZL (leave QrT4W8kBY6ZL as written: in a name or an identifier the case may count)');
  });

  it('is a signed token as a whole, with the separators in it', async () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzaG9wIjoibGFtcCJ9.Qw7-Er4Ty_Ui8Op';
    expect(await uppercaseRule.run(at(`/en-US/${token}/products/lamp`))).toMatchObject({ status: 'pass', details: { keptNames: [token] } });
    expect(await status(underscoresRule, `/${token}/lamp`)).toBe('pass');
  });

  it.each(['/Lamp60D.html', '/Best10Lamps', '/Lamp19update', '/eLamp12Pro', '/Lamp3Shade', '/A%2Fb3c', '/BlueCardboard.html', '/product/LAMPXY11A', '/Q4-Results-2016', '/LaMP2018-speech', '/a%2Fb3c-D'])('%s is none', async (path) => {
    expect(await status(uppercaseRule, path)).toBe('warn');
  });

  it('leaves the underscores of the words around it', async () => {
    expect(await status(underscoresRule, '/blue_lamps/QrT4W8kBY6ZL')).toBe('warn');
  });
});
