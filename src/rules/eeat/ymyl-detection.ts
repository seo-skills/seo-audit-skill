import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule } from '../define-rule.js';
import type { CheerioAPI } from 'cheerio';
import { DOCUMENT_TITLE } from '../document-title.js';
import { extractMainContent } from '../content/utils/text-extractor.js';

/**
 * YMYL (Your Money Your Life) content categories and detection patterns
 */
export const YMYL_CATEGORIES = {
  health: {
    name: 'Health & Medical',
    patterns: [
      /\b(symptoms?|diagnos(?:is|es|ed)|medications?|dosages?|prescriptions?|diseases?|illness(?:es)?|surgery|medical|doctors?|physicians?|nurses?|hospitals?|clinics?|patients?|(?<!\b(?:window|surface|floor|wall|wood|water|heat)\s)treatments?|remed(?:y|ies)|therap(?:y|ies)|vaccines?|infections?)\b/gi,
      /\b(cancer|diabetes|blood\s*pressure|cholesterol|depression|anxiety|mental\s*health|autis(?:m|tic)|disorders?|syndromes?|addiction|pregnancy|fertility|weight\s*loss|nutrition|diets?|supplements?|vitamins?)\b/gi,
    ],
    threshold: 5, // Minimum pattern matches
  },
  financial: {
    name: 'Financial',
    patterns: [
      /\b(invest(?:ing|ment|ments|or|ors)|stocks|mutual\s*funds?|retirement|401k|pensions?|mortgages?|loans?|debts|(?:credit\s*card|consumer|student|household|personal|medical|mortgage|national|public|government)\s*debt|debt\s*(?:consolidation|relief|collect(?:ion|ors?)|settlement|repayments?|management\s*plans?)|(?:in|into|out\s*of|pay(?:ing)?(?:\s*off)?(?:\s*your)?)\s*debt|credit\s*(?:scores?|reports?)|savings\s*accounts?|banking|interest\s*rates?|dividends?|capital\s*gains?)\b/gi,
      /\b(tax(?:es)?|tax\s*deductions?|irs|financial\s*advis[eo]rs?|estate\s*planning|insurance|bankruptcy|foreclosure)\b/gi,
      /\b(crypto(?:currenc(?:y|ies)|s)?|bitcoin|ethereum|forex|stock\s*(?:brokers?|market|trading)|bonds|(?:day|swing|options?|futures|crypto)\s*trad(?:ing|ers?))\b/gi,
      // The plural and the act: "no credit card required" and "invest in your
      // team" are on ordinary software pages
      /\b(credit\s*cards|annual\s*percentage\s*rate|down\s*payments?|refinanc(?:e|ing)|invest\s+in\s+(?:stocks?|shares|funds?|bonds|gold|property|real\s*estate|crypto\w*|bitcoin))\b/gi,
    ],
    threshold: 4,
    // An incoterm names insurance too: alone it is no advice about money
    notAlone: /^insurance$/i,
    // A calculator or a comparison says little beside its headline
    thresholdWhenTitled: 3,
  },
  legal: {
    name: 'Legal',
    patterns: [
      /\b(attorneys?|lawyers?|legal\s*advice|lawsuits?|litigation|court|jury|verdict|negligence)\b/gi,
      /\b(divorce|child\s*custody|alimony|probate|power\s*of\s*attorney|criminal\s*(?:law|charges?|defen[cs]e)|felony|misdemeanor|parole|immigration|asylum)\b/gi,
    ],
    threshold: 4,
    // A test and a review end in a verdict too
    notAlone: /^verdict$/i,
  },
  safety: {
    name: 'Safety & Security',
    patterns: [
      /\b(evacuation|natural\s*disasters?|earthquakes?|hurricanes?|fire\s*safety|first\s*aid|cpr|heimlich|poison(?:ing)?|toxic|emergency\s*(?:kit|plan|preparedness))\b/gi,
      /\b(self[-\s]?defense|home\s*security|identity\s*theft|scams?|phishing)\b/gi,
    ],
    threshold: 3,
  },
  news: {
    name: 'News & Current Events',
    patterns: [
      /\b(breaking\s*news|elections?|legislation|congress|senate|government|political|prime\s*minister|geopolitical)\b/gi,
      /\b(pandemic|outbreak|public\s*health|emergency\s*declaration)\b/gi,
    ],
    threshold: 3,
  },
};

export interface YMYLDetectionResult {
  isYMYL: boolean;
  categories: string[];
  confidence: 'high' | 'medium' | 'low' | 'none';
  /** Whether the title or the H1 names one of the topics, not the description alone */
  inHeadline: boolean;
  details: Record<string, { matches: number; threshold: number }>;
}

/** A tool on a subject says one word of it: "Mortgage calculator" */
const TOOL = /\bcalculators?\b/i;

/** "Therapies" and "therapy", "taxes" and "tax" are one word */
const oneForm = (term: string): string => term.toLowerCase().replace(/\s+/g, ' ').replace(/ies$/, 'y').replace(/(x|s)es$/, '$1').replace(/([^s])s$/, '$1').replace(/^autistic$/, 'autism');

/**
 * Detect YMYL content in a page
 * Exported for use by other rules (disclaimers, etc.)
 *
 * A page is about a topic when its title, description or H1 names it and its
 * text keeps using the topic's own words, more than one of them: the reference
 * of a module named "crypto" says that word 400 times. Words with an everyday or business
 * meaning ("will", "trust", "contract", "premium", "claim", "policy") are not
 * in the lists: they made ordinary software pages read as legal or financial.
 */
export function detectYMYL($: CheerioAPI): YMYLDetectionResult {
  // Get main content text (exclude nav, footer, sidebar)
  const main = $('main, article, [role="main"], .content, .post-content, .entry-content').first();
  // The state a framework ships in a script inside <main> is not what the page says
  const code = main.find('script, style, noscript, template');
  const mainContent = code.length > 0 ? main.clone().find('script, style, noscript, template').remove().end().text() : main.text();
  // Without one, the menu and the footer are left out: "Material Technologies" in a menu is no subject of the page
  const bodyText = mainContent || extractMainContent($);

  // Also check title and meta description
  const title = $(DOCUMENT_TITLE).first().text() || '';
  const metaDesc = $('meta[name="description" i]').attr('content') || '';
  const topic = `${title} ${metaDesc} ${$('h1').first().text()}`;
  const fullText = `${topic} ${bodyText}`;

  const headline = `${title} ${$('h1').first().text()}`;
  const detectedCategories: string[] = [];
  let inHeadline = false;
  const details: Record<string, { matches: number; threshold: number }> = {};

  for (const [key, category] of Object.entries(YMYL_CATEGORIES)) {
    let totalMatches = 0;
    const notAlone = 'notAlone' in category ? category.notAlone : null;
    let hasOwnTerm = false;
    const terms = new Set<string>();

    for (const pattern of category.patterns) {
      const matches = fullText.match(pattern);
      if (matches) {
        totalMatches += matches.length;
        for (const term of matches) terms.add(oneForm(term));
        hasOwnTerm ||= matches.some((term) => !notAlone?.test(term));
      }
    }

    const titled = category.patterns.some((pattern) => headline.search(pattern) !== -1);
    const threshold =
      'thresholdWhenTitled' in category && titled
        ? category.thresholdWhenTitled
        : category.threshold;
    details[key] = { matches: totalMatches, threshold };

    const named = category.patterns.some((pattern) => topic.search(pattern) !== -1);
    if (named && hasOwnTerm && (terms.size >= 2 || TOOL.test(headline)) && totalMatches >= threshold) {
      detectedCategories.push(category.name);
      inHeadline ||= titled;
    }
  }

  // Determine confidence level
  let confidence: 'high' | 'medium' | 'low' | 'none' = 'none';
  const maxMatches = Math.max(...Object.values(details).map((d) => d.matches));

  if (detectedCategories.length >= 2 || maxMatches >= 15) {
    confidence = 'high';
  } else if (detectedCategories.length === 1 && maxMatches >= 8) {
    confidence = 'medium';
  } else if (detectedCategories.length === 1) {
    confidence = 'low';
  }

  return {
    isYMYL: detectedCategories.length > 0,
    categories: detectedCategories,
    confidence,
    inHeadline,
    details,
  };
}

/**
 * Rule: Detect YMYL (Your Money Your Life) content
 *
 * YMYL content requires higher E-E-A-T standards according to Google's
 * Quality Rater Guidelines. This rule identifies pages that may contain
 * YMYL topics so other E-E-A-T checks can be weighted appropriately.
 *
 * @see https://developers.google.com/search/docs/fundamentals/creating-helpful-content
 */
export const ymylDetectionRule = defineRule({
  id: 'eeat-ymyl-detection',
  name: 'YMYL Detection',
  description: 'Tells whether a page covers YMYL topics such as health, finance, law or safety',
  category: 'eeat',
  weight: 5,
  // It never warns: scored, it would only add points
  advisory: true,
  informational: true,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const result = detectYMYL($);

    if (result.isYMYL) {
      return {
        ruleId: 'eeat-ymyl-detection',
        status: 'pass',
        score: 100, // YMYL detection is informational, not a problem
        message: `YMYL content detected: ${result.categories.join(', ')} (${result.confidence} confidence)`,
        details: {
          isYMYL: true,
          categories: result.categories,
          confidence: result.confidence,
          categoryDetails: result.details,
          recommendation: 'YMYL content requires strong E-E-A-T signals: author credentials, citations, disclaimers',
        },
      };
    }

    return {
      ruleId: 'eeat-ymyl-detection',
      status: 'pass',
      score: 100,
      message: 'No YMYL content detected',
      details: {
        isYMYL: false,
        categories: [],
        confidence: 'none',
      },
    };
  },
});
