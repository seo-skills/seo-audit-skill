/**
 * Technical SEO Rules
 *
 * This module exports all technical SEO audit rules and registers them.
 */

import { registerRule } from '../registry.js';

import { robotsTxtExistsRule } from './robots-txt-exists.js';
import { robotsTxtRedirectsRule } from './robots-txt-redirects.js';
import { robotsTxtValidRule } from './robots-txt-valid.js';
import { sitemapExistsRule } from './sitemap-exists.js';
import { sitemapValidRule } from './sitemap-valid.js';
import { urlStructureRule } from './url-structure.js';
import { trailingSlashRule } from './trailing-slash.js';
import { wwwRedirectRule } from './www-redirect.js';
import { fourOhFourPageRule } from './404-page.js';
import { soft404Rule } from './soft-404.js';
import { serverErrorRule } from './server-error.js';
import { fourXxNon404Rule } from './4xx-non-404.js';
import { timeoutRule } from './timeout.js';
import { badContentTypeRule } from './bad-content-type.js';
import { emptyHtmlRule } from './empty-html.js';
import { formGetMethodRule } from './form-get-method.js';
import { duplicateGtmRule } from './duplicate-gtm.js';
import { duplicateGaRule } from './duplicate-ga.js';
import { consentModeRule } from './consent-mode.js';
import { ampPairingRule } from './amp-pairing.js';

// Export all rules
export {
  robotsTxtExistsRule,
  robotsTxtValidRule,
  robotsTxtRedirectsRule,
  sitemapExistsRule,
  sitemapValidRule,
  urlStructureRule,
  trailingSlashRule,
  wwwRedirectRule,
  fourOhFourPageRule,
  soft404Rule,
  serverErrorRule,
  fourXxNon404Rule,
  timeoutRule,
  badContentTypeRule,
  emptyHtmlRule,
  formGetMethodRule,
  duplicateGtmRule,
  duplicateGaRule,
  consentModeRule,
};

// Register all rules
registerRule(robotsTxtExistsRule);
registerRule(robotsTxtValidRule);
registerRule(robotsTxtRedirectsRule);
registerRule(sitemapExistsRule);
registerRule(sitemapValidRule);
registerRule(urlStructureRule);
registerRule(trailingSlashRule);
registerRule(wwwRedirectRule);
registerRule(fourOhFourPageRule);
registerRule(soft404Rule);
registerRule(serverErrorRule);
registerRule(fourXxNon404Rule);
registerRule(timeoutRule);
registerRule(badContentTypeRule);
registerRule(emptyHtmlRule);
registerRule(formGetMethodRule);
registerRule(duplicateGtmRule);
registerRule(duplicateGaRule);
registerRule(consentModeRule);
registerRule(ampPairingRule);
