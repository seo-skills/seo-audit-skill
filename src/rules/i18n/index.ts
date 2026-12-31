/**
 * Internationalization (i18n) Rules
 *
 * This module exports all internationalization audit rules and registers them.
 * Covers language declarations, hreflang validation, and multi-region support.
 */

import { registerRule } from '../registry.js';

import { langAttributeRule } from './lang-attribute.js';
import { hreflangRule } from './hreflang.js';
import { hreflangReturnLinksRule } from './hreflang-return-links.js';
import { hreflangToNoindexRule } from './hreflang-to-noindex.js';
import { hreflangToNonCanonicalRule } from './hreflang-to-non-canonical.js';
import { hreflangToBrokenRule } from './hreflang-to-broken.js';
import { hreflangToRedirectRule } from './hreflang-to-redirect.js';
import { hreflangConflictingRule } from './hreflang-conflicting.js';
import { hreflangRelativeUrlRule } from './hreflang-relative-url.js';
import { hreflangXDefaultRule } from './hreflang-x-default.js';
import { hreflangXDefaultMissingRule } from './hreflang-x-default-missing.js';
import { hreflangLangMismatchRule } from './hreflang-lang-mismatch.js';
import { hreflangMultipleMethodsRule } from './hreflang-multiple-methods.js';
import { hreflangIncomingInvalidRule } from './hreflang-incoming-invalid.js';
import { hreflangRegionRule } from './hreflang-region.js';

// Export all rules
export {
  langAttributeRule,
  hreflangRule,
  hreflangReturnLinksRule,
  hreflangToNoindexRule,
  hreflangToNonCanonicalRule,
  hreflangToBrokenRule,
  hreflangToRedirectRule,
  hreflangConflictingRule,
  hreflangRelativeUrlRule,
  hreflangXDefaultRule,
  hreflangXDefaultMissingRule,
  hreflangLangMismatchRule,
  hreflangMultipleMethodsRule,
  hreflangIncomingInvalidRule,
  hreflangRegionRule,
};

// Register all rules
registerRule(langAttributeRule);
registerRule(hreflangRule);
registerRule(hreflangReturnLinksRule);
registerRule(hreflangToNoindexRule);
registerRule(hreflangToNonCanonicalRule);
registerRule(hreflangToBrokenRule);
registerRule(hreflangToRedirectRule);
registerRule(hreflangConflictingRule);
registerRule(hreflangRelativeUrlRule);
registerRule(hreflangXDefaultRule);
registerRule(hreflangXDefaultMissingRule);
registerRule(hreflangLangMismatchRule);
registerRule(hreflangMultipleMethodsRule);
registerRule(hreflangIncomingInvalidRule);
registerRule(hreflangRegionRule);
