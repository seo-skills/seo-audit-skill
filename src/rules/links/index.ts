/**
 * Links Rules
 *
 * This module exports all links related audit rules and registers them.
 */

import { registerRule } from '../registry.js';

import { brokenInternalRule } from './broken-internal.js';
import { externalValidRule } from './external-valid.js';
import { externalRedirectRule } from './external-redirect.js';
import { internalPresentRule } from './internal-present.js';
import { nofollowAppropriateRule } from './nofollow-appropriate.js';
import { anchorTextRule } from './anchor-text.js';
import { depthRule } from './depth.js';
import { deadEndPagesRule } from './dead-end-pages.js';
import { httpsDowngradeRule } from './https-downgrade.js';
import { externalCountRule } from './external-count.js';
import { invalidLinksRule } from './invalid-links.js';
import { malformedHrefRule } from './malformed-href.js';
import { telMailtoRule } from './tel-mailto.js';
import { redirectChainsRule } from './redirect-chains.js';
import { avoidableRedirectRule } from './avoidable-redirect.js';
import { orphanPagesRule } from './orphan-pages.js';
import { localhostRule } from './localhost.js';
import { localFileRule } from './local-file.js';
import { brokenFragmentRule } from './broken-fragment.js';
import { excessiveRule } from './excessive.js';
import { onclickRule } from './onclick.js';
import { whitespaceHrefRule } from './whitespace-href.js';
import { nonHttpProtocolRule } from './non-http-protocol.js';
import { inboundAllNofollowRule } from './inbound-all-nofollow.js';
import { inboundMixedFollowRule } from './inbound-mixed-follow.js';
import { inboundLowQualityRule } from './inbound-low-quality.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { nofollowInternalRule } from './nofollow-internal.js';
import { weakInboundRule } from './weak-inbound.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { unreachablePagesRule } from './unreachable-pages.js';

// Export all rules
export {
  brokenInternalRule,
  externalValidRule,
  internalPresentRule,
  nofollowAppropriateRule,
  anchorTextRule,
  depthRule,
  deadEndPagesRule,
  httpsDowngradeRule,
  externalCountRule,
  invalidLinksRule,
  telMailtoRule,
  redirectChainsRule,
  orphanPagesRule,
  localhostRule,
  localFileRule,
  brokenFragmentRule,
  excessiveRule,
  onclickRule,
  whitespaceHrefRule,
  nonHttpProtocolRule,
  inboundAllNofollowRule,
  inboundMixedFollowRule,
  inboundLowQualityRule,
  inboundAnchorTextRule,
  nofollowInternalRule,
  weakInboundRule,
  chromeInboundRule,
  unreachablePagesRule,
};

// Register all rules
registerRule(brokenInternalRule);
registerRule(externalValidRule);
registerRule(externalRedirectRule);
registerRule(internalPresentRule);
registerRule(nofollowAppropriateRule);
registerRule(anchorTextRule);
registerRule(depthRule);
registerRule(deadEndPagesRule);
registerRule(httpsDowngradeRule);
registerRule(externalCountRule);
registerRule(invalidLinksRule);
registerRule(malformedHrefRule);
registerRule(telMailtoRule);
registerRule(redirectChainsRule);
registerRule(avoidableRedirectRule);
registerRule(orphanPagesRule);
registerRule(localhostRule);
registerRule(localFileRule);
registerRule(brokenFragmentRule);
registerRule(excessiveRule);
registerRule(onclickRule);
registerRule(whitespaceHrefRule);
registerRule(nonHttpProtocolRule);
registerRule(inboundAllNofollowRule);
registerRule(inboundMixedFollowRule);
registerRule(inboundLowQualityRule);
registerRule(inboundAnchorTextRule);
registerRule(nofollowInternalRule);
registerRule(weakInboundRule);
registerRule(chromeInboundRule);
registerRule(unreachablePagesRule);
