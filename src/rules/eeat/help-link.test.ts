/** A help center reaches the owner of a site; a page that takes donations under the same word does not */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contactPageRule } from './contact-page.js';

const judge = (links: string) => contactPageRule.run(createTestContext(`<html><body><main><p>Text</p></main>${links}</body></html>`, { url: 'https://example.com/a' }));

describe('a host named after help', () => {
  it.each([
    ['https://help.example.com/', 'Help Center'],
    ['https://support.example.com/', 'Example Support'],
    ['https://support.example.com/', 'Customer care'],
    ['https://support.example.com/hc/requests/new', 'Submit a request'],
    ['https://support.example.com/', 'support.example.com'],
    ['https://support.example.com/', 'Hilfe & Service'],
    ['https://support.example.com/', "Centre d'aide"],
    ['https://ayuda.example.com/', 'Centro de ayuda'],
    ['https://support.example.com/', 'Assistenza clienti'],
    ['https://support.example.com/', 'Central de ajuda'],
    ['https://destek.example.com/', 'Destek Merkezi'],
    ['https://destek.example.com/', 'Müşteri Hizmetleri'],
    ['https://yardim.example.com/', 'Yardım ve İletişim'],
    ['https://support.example.com/', 'お問い合わせ'],
    ['https://support.example.com/', 'Помощь'],
    ['https://support.example.com/', 'Служба поддержки и контакты'],
    ['https://support.example.com/', 'Поддержка'],
    ['https://support.example.com/', 'Βοήθεια'],
    ['https://support.example.com/', 'Member support'],
    ['https://support.example.com/', 'Membership help'],
    ['https://destek.example.com/', 'Destekle Görüş'],
  ])('%s called "%s" is a way to reach the site', async (href, text) => {
    expect((await judge(`<a href="${href}">${text}</a>`)).status).toBe('pass');
  });

  it('is read from the name of an icon too', async () => {
    expect((await judge('<a href="https://support.example.com/" aria-label="Help"><svg></svg></a>')).status).toBe('pass');
  });

  it.each([
    ['https://support.example.com/', 'Learn more'],
    ['https://support.example.com/', ''],
    ['https://support.example.com/articles/17-sync', 'How sync can help'],
    ['https://support.example.com/returns', 'Return policy'],
    ['https://iletisim.example.com/', 'İletişim Fakültesi'],
    ['https://shop.example.com/', 'Help yourself to a discount'],
    ['https://support.other.test/', 'Help Center'],
  ])('%s called "%s" is not', async (href, text) => {
    expect((await judge(`<a href="${href}">${text}</a>`)).status).toBe('warn');
  });
});

describe('a link that asks for support', () => {
  it.each([
    'Support us',
    'Support our newsroom',
    'Support Example',
    'Support independent reporting',
    'Donate',
    'Become a member',
    'Destek ol',
    'Bizi destekleyin',
    'Bağış yap',
    'Spenden',
    'Unterstützen Sie uns',
    'Soutenez-nous',
    'Faire un don',
    'Apóyanos',
    'Sostienici',
    'Apoie',
    'Steun ons',
    'Поддержать',
  ])('"%s" reaches nobody', async (text) => {
    expect((await judge(`<a href="https://support.example.com/">${text}</a>`)).status).toBe('warn');
    expect((await judge(`<a href="/support">${text}</a>`)).status).toBe('warn');
  });

  it('settles what a second link to the same address means', async () => {
    const plain = '<a href="https://support.example.com/?from=menu">Support</a>';
    expect((await judge(plain)).status).toBe('pass');
    expect((await judge(`${plain}<a href="https://support.example.com/">Support our newsroom</a>`)).status).toBe('warn');
    // One part of that page asks for a donation
    expect((await judge('<a href="/help">Get help</a><a href="/help#donate">Donate</a>')).status).toBe('pass');
    // A donation elsewhere says nothing of the help center
    expect((await judge(`${plain}<a href="/donate">Donate</a>`)).status).toBe('pass');
  });

  it('leaves a link that says "contact" what it is', async () => {
    expect((await judge('<a href="/support">Support us</a><a href="/support">Contact us</a>')).status).toBe('pass');
  });

  it('is told by its address', async () => {
    expect((await judge('<a href="https://support.example.com/donate">Support</a>')).status).toBe('warn');
  });
});
