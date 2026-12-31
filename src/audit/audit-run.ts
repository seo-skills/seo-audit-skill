/**
 * What belongs to one run of an `Auditor`: made when the run starts, read by
 * the getters once it is over.
 */
import { CustomRunner } from '../custom/custom-checks.js';
import { currentReplay } from '../net/replay.js';
import type { UrlService } from '../net/url-service.js';
import type { ExternalLinksExtras } from '../site/external-links.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import { PhaseClock } from './crawl-phases.js';
import type { SiteFiles } from './page-context.js';
import type { RuleSelection } from './rule-selection.js';
import { RunFiles } from './run-files.js';
import { RunImages } from './run-images.js';
import { RunRecords } from './run-records.js';

export interface AuditRun {
  /** The run's URL requests; absent before a run and after it */
  urls: UrlService | undefined;
  /** When the run started: every page's `context.now` */
  readonly startedAt: number;
  readonly custom: CustomRunner;
  readonly phases: PhaseClock;
  readonly images: RunImages;
  readonly files: RunFiles;
  readonly records: RunRecords;
  /** The run's external link report, for `extras.externalLinks` */
  externalLinks?: ExternalLinksExtras;
  siteFiles?: SiteFiles;
  /** Pages scored so far that are a shell a script fills, unrendered */
  shellPages: number;
}

/** @param urls - Left out for the state of an auditor that has not run yet */
export function newAuditRun(options: ResolvedAuditorOptions, rules: RuleSelection, urls?: UrlService): AuditRun {
  return {
    urls,
    startedAt: currentReplay()?.startedAt ?? options.startedAt ?? Date.now(),
    custom: new CustomRunner((urls && options.custom) ?? {}),
    phases: new PhaseClock(),
    images: new RunImages(rules, options),
    files: new RunFiles(rules, options),
    records: new RunRecords(options),
    shellPages: 0,
  };
}
