import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { mistypedHttpScheme } from '../../crawler/mistyped-scheme.js';
import { agree, counted } from '../count.js';

const SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/i;

const ALLOWED_SCHEMES = new Set(['http', 'https', 'tel', 'mailto', 'javascript']);

export const nonHttpProtocolRule = defineRule({
  id: 'links-non-http-protocol',
  name: 'No Non-HTTP Protocol Links',
  description:
    'Checks for anchor links using protocols other than HTTP(S), tel: or mailto: (e.g. ftp:, file:, intent:)',
  category: 'links',
  weight: 4,
  run: (context: AuditContext) => {
    const found: Array<{ href: string; protocol: string; text: string }> = [];
    let javascript = 0;
    let misspelt = 0;

    context.$('a[href]').each((_i, el) => {
      const node = context.$(el);
      const href = node.attr('href') || '';
      const match = SCHEME_PATTERN.exec(href.trim());
      if (!match) return;

      const protocol = match[1].toLowerCase();
      if (protocol === 'javascript') javascript++;
      if (ALLOWED_SCHEMES.has(protocol)) return;
      // `ttps://` is https misspelt, which links-invalid names: no program opens it
      if (mistypedHttpScheme(href) !== null) {
        misspelt++;
        return;
      }

      const text = (node.text().trim() || node.attr('title') || '').slice(0, 200);
      found.push({ href, protocol, text });
    });

    if (found.length > 0) {
      const protocols = [...new Set(found.map((f) => f.protocol))];

      return warn(
        'links-non-http-protocol',
        `Found ${counted(found.length, 'link')} using non-HTTP ${agree(protocols.length, 'protocol', 'protocols')}: ${protocols.join(', ')}`,
        {
          nonHttpLinkCount: found.length,
          protocols,
          nonHttpLinks: found.slice(0, 10),
          recommendation:
            'Review links using non-HTTP protocols; browsers hand them to external handlers, so prefer HTTP(S) URLs unless the protocol is intentional',
        }
      );
    }

    const elsewhere = [
      ...(javascript > 0 ? [counted(javascript, 'javascript: link is', 'javascript: links are')] : []),
      ...(misspelt > 0 ? [counted(misspelt, 'address with http(s) misspelt is', 'addresses with http(s) misspelt are')] : []),
    ];
    return pass(
      'links-non-http-protocol',
      elsewhere.length > 0
        ? `No link uses a protocol another program opens; ${elsewhere.join(', and ')} for links-invalid`
        : 'All links use HTTP(S), tel: or mailto: protocols',
      {
        totalLinksChecked: context.$('a[href]').length,
        ...(javascript > 0 && { javascriptLinks: javascript }),
        ...(misspelt > 0 && { misspeltLinks: misspelt }),
      }
    );
  },
});
