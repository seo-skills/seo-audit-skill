import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { addressesOf, isDocumentationUrl, listsOtherPages } from '../content/page-kind.js';
import { DISCLAIMER_TEXT, everyLanguage } from '../local-phrases.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { detectYMYL } from './ymyl-detection.js';
import { findItemsByType } from '../schema/utils.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

/**
 * Disclaimer patterns by content type
 */
const DISCLAIMER_PATTERNS = {
  medical: [
    /not\s+(a\s+)?substitute\s+for\s+(professional\s+)?(medical|health)/i,
    /consult\s+(your\s+)?(doctor|physician|healthcare\s+provider)/i,
    /not\s+(intended\s+(as|to\s+be)\s+)?medical\s+advice/i,
    /for\s+informational\s+purposes\s+only/i,
    /seek\s+(professional\s+)?medical\s+(advice|help)/i,
    /does\s+not\s+(constitute|provide)\s+medical\s+advice/i,
  ],
  financial: [
    /not\s+(a\s+)?financial\s+advi(ce|sor)/i,
    /consult\s+(a\s+)?(financial\s+advisor|accountant|tax\s+professional)/i,
    /for\s+(educational|informational)\s+purposes\s+only/i,
    /past\s+performance\s+.{0,30}not\s+.{0,20}(guarantee|indicative)/i,
    /investment\s+risk/i,
    /not\s+investment\s+advice/i,
  ],
  legal: [
    /not\s+(a\s+)?legal\s+advice/i,
    /consult\s+(an?\s+)?(attorney|lawyer|legal\s+professional)/i,
    /does\s+not\s+(create|establish)\s+(an?\s+)?attorney[-\s]client/i,
    /for\s+informational\s+purposes\s+only/i,
    /seek\s+(professional\s+)?legal\s+(advice|counsel)/i,
  ],
  general: [
    /disclaimer/i,
    /we\s+(are|make)\s+no\s+(warranties|guarantees|representations)/i,
    /at\s+your\s+own\s+risk/i,
    /results\s+may\s+vary/i,
    /individual\s+results\s+(may\s+)?vary/i,
    ...everyLanguage(DISCLAIMER_TEXT),
  ],
};

/**
 * Disclaimer location selectors
 */
const DISCLAIMER_SELECTORS = [
  '.disclaimer',
  '.notice',
  '.warning',
  '.legal-notice',
  '.medical-disclaimer',
  '.financial-disclaimer',
  '[class*="disclaimer"]',
  '[class*="notice"]',
  '[id*="disclaimer"]',
  'small',
  '.fine-print',
];

/** NewsArticle and the schema.org types under it */
const NEWS_TYPES = ['NewsArticle', 'AnalysisNewsArticle', 'AskPublicNewsArticle', 'BackgroundNewsArticle', 'OpinionNewsArticle', 'ReportageNewsArticle', 'ReviewNewsArticle'];

/** Whether the page marks itself as a news report; one named inside another node is a teaser */
const isNewsReport = (context: AuditContext): boolean => findItemsByType(context, NEWS_TYPES).some((item) => item.within === undefined);

/**
 * The schema.org types by which a page says that it informs on a subject as a
 * source to act on: a medical page, a loan on offer. An `Article` says nothing of it.
 */
const ADVISES: Record<string, readonly string[]> = {
  healthmedical: [
    'MedicalWebPage', 'HealthTopicContent', 'MedicalCondition', 'MedicalSignOrSymptom', 'MedicalSymptom', 'MedicalTherapy', 'MedicalProcedure', 'TherapeuticProcedure', 'SurgicalProcedure',
    'MedicalTest', 'MedicalGuideline', 'Drug', 'DrugClass', 'DietarySupplement', 'Diet', 'ExercisePlan',
  ],
  financial: ['FinancialProduct', 'LoanOrCredit', 'MortgageLoan', 'CreditCard', 'BankAccount', 'DepositAccount', 'InvestmentOrDeposit', 'InvestmentFund', 'BrokerageAccount', 'PaymentCard', 'CurrencyConversionService'],
  legal: [],
};

/** A tool that answers for the visitor's own case, by its headline */
const CALCULATES = /(?<!\p{L})(?:calculators?|calculadoras?|calculateur|calcolatore|rechner|hesapla(?:ma|yıcı|yici)?)(?!\p{L})|rechner(?!\p{L})/iu;
const TOOL_FIELD = 'input:not([type="hidden"]):not([type="search"]):not([type="email"]):not([type="submit"]), select';

/** The subjects of `categories` the page says it advises on: by its type, or as a calculator. Words on a subject alone are as often a firm's news */
function advisesOn(context: AuditContext, categories: readonly string[]): string[] {
  const { $ } = context;
  const calculates = CALCULATES.test(`${$('title').first().text()} ${$('h1').first().text()}`) && $(TOOL_FIELD).toArray().some((el) => $(el).closest('header, footer, nav').length === 0);
  return categories.filter((category) => calculates || (ADVISES[category]?.length && findItemsByType(context, [...ADVISES[category]!]).some((item) => item.within === undefined || item.within.key === 'mainEntity' || item.within.key === 'about')));
}

/** The languages disclaimers are known in: English and those of `DISCLAIMER_TEXT` */
const READ_LANGUAGES = ['en', ...Object.keys(DISCLAIMER_TEXT)];

/** Sections that show what a firm did for a client or offer a form to copy. The client's trade is their subject, not advice on it */
const SHOWS_WORK = /\/(?:customers?|(?:customer|client|success)-stories|cases?|case-stud(?:y|ies)|portfolio|showcase|(?:[a-z]+-)?templates)\/[^/]/i;

/** A headline about software or its marketing: "Building a Mental Health Chatbot" advises whoever builds one, not a patient */
const ON_SOFTWARE = /\b(?:chatbots?|conversational (?:ai|artificial intelligence)|software|crm|marketing|web ?design)\b/i;

/** Why the words of a subject make no advice of this page, or null */
function advisesNobody(context: AuditContext): string | null {
  const url = finalUrlOf(context);
  if (isDocumentationUrl(url)) return 'it is documentation';
  if (addressesOf(context.$, url).some((address) => SHOWS_WORK.test(new URL(address).pathname))) return 'it shows work for a client or a template';
  if (ON_SOFTWARE.test(context.$('h1').first().text())) return 'its headline is about software or marketing for that field';
  return listsOtherPages(context.$, url) ? 'it lists other pages' : null;
}

/**
 * Checks that YMYL content, such as health or finance advice, carries a disclaimer
 *
 * YMYL (Your Money Your Life) content should include appropriate
 * disclaimers to protect both users and publishers. Asked only of a page that
 * says it advises (`advisesOn`): a dividend or a hospital in the news is no advice.
 */
export const disclaimersRule = defineRule({
  id: 'eeat-disclaimers',
  name: 'Disclaimers',
  description: 'Checks that YMYL content, such as health or finance advice, carries a disclaimer',
  category: 'eeat',
  weight: 4,
  advisory: true,

  run(context: AuditContext): RuleResult {
    const { $ } = context;

    // First, detect if this is YMYL content
    const ymylResult = detectYMYL($);

    // Get all page text for disclaimer detection
    const bodyText = visibleBodyText($);

    // Check disclaimer areas specifically
    let disclaimerAreaText = '';
    for (const selector of DISCLAIMER_SELECTORS) {
      $(selector).each((_, el) => {
        disclaimerAreaText += ' ' + $(el).text();
      });
    }

    const foundDisclaimers: Array<{ type: string; text: string }> = [];

    // Check for disclaimers based on YMYL categories
    const categoriesToCheck = ymylResult.isYMYL
      ? ymylResult.categories.map((c) => c.toLowerCase().replace(/[^a-z]/g, ''))
      : [];

    // Map category names to disclaimer pattern keys
    const categoryToPatternKey: Record<string, keyof typeof DISCLAIMER_PATTERNS> = {
      healthmedical: 'medical',
      financial: 'financial',
      legal: 'legal',
    };

    // Check specific disclaimers for YMYL categories
    for (const category of categoriesToCheck) {
      const patternKey = categoryToPatternKey[category];
      if (patternKey && DISCLAIMER_PATTERNS[patternKey]) {
        for (const pattern of DISCLAIMER_PATTERNS[patternKey]) {
          // Check disclaimer areas first, then full body
          const match = disclaimerAreaText.match(pattern) ?? bodyText.match(pattern);
          if (match) {
            foundDisclaimers.push({
              type: patternKey,
              text: match[0].slice(0, 100),
            });
            break; // One match per category is enough
          }
        }
      }
    }

    // Check for general disclaimers
    for (const pattern of DISCLAIMER_PATTERNS.general) {
      const match = disclaimerAreaText.match(pattern) ?? bodyText.match(pattern);
      if (match) {
        foundDisclaimers.push({
          type: 'general',
          text: match[0].slice(0, 100),
        });
        break;
      }
    }

    // Check for visible disclaimer section
    const hasDisclaimerSection = $(DISCLAIMER_SELECTORS.join(', ')).length > 0;

    // Evaluate results based on YMYL status
    if (!ymylResult.isYMYL) {
      // Non-YMYL content doesn't require disclaimers
      if (foundDisclaimers.length > 0) {
        return {
          ruleId: 'eeat-disclaimers',
          status: 'pass',
          score: 100,
          message: `Disclaimer found (not required for non-YMYL content)`,
          details: {
            isYMYL: false,
            disclaimers: foundDisclaimers,
            hasDisclaimerSection,
          },
        };
      }

      return {
        ruleId: 'eeat-disclaimers',
        status: 'pass',
        score: 100,
        message: 'Non-YMYL content - disclaimers not required',
        details: {
          isYMYL: false,
          disclaimers: [],
        },
      };
    }

    // YMYL content - disclaimers are important
    // A report on a trial or on a bank advises nobody. One on health is read as advice
    const isNews = isNewsReport(context);
    const requiredCategories = categoriesToCheck.filter((c) => categoryToPatternKey[c] && !(isNews && c !== 'healthmedical'));
    const foundCategories = foundDisclaimers.map((d) => d.type).filter((t) => t !== 'general');

    if (foundDisclaimers.length > 0 && foundCategories.length >= requiredCategories.length) {
      return {
        ruleId: 'eeat-disclaimers',
        status: 'pass',
        score: 100,
        message: `Appropriate disclaimers found for YMYL content (${ymylResult.categories.join(', ')})`,
        details: {
          isYMYL: true,
          ymylCategories: ymylResult.categories,
          disclaimers: foundDisclaimers,
          hasDisclaimerSection,
        },
      };
    }

    if (foundDisclaimers.length > 0) {
      return {
        ruleId: 'eeat-disclaimers',
        status: 'pass',
        score: 100,
        message: `Disclaimer found, but may need category-specific disclaimer for ${ymylResult.categories.join(', ')} content`,
        details: {
          isYMYL: true,
          ymylCategories: ymylResult.categories,
          disclaimers: foundDisclaimers,
          hasDisclaimerSection,
          recommendation: `Consider adding specific disclaimers for ${ymylResult.categories.join(', ')} content`,
        },
      };
    }

    // News has no disclaimer of its own to ask for
    if (requiredCategories.length === 0) {
      return {
        ruleId: 'eeat-disclaimers',
        status: 'pass',
        score: 100,
        message: `No disclaimer is customary for this content (${ymylResult.categories.join(', ')})`,
        details: { isYMYL: true, ymylCategories: ymylResult.categories, confidence: ymylResult.confidence, disclaimers: [] },
      };
    }

    const why = advisesNobody(context);
    if (why) {
      return {
        ruleId: 'eeat-disclaimers',
        status: 'pass',
        score: 100,
        message: `The page uses words of ${ymylResult.categories.join(', ')}, but gives no advice: ${why}`,
        details: { isYMYL: true, ymylCategories: ymylResult.categories, confidence: ymylResult.confidence, disclaimers: [] },
      };
    }

    const advised = advisesOn(context, requiredCategories);
    if (advised.length === 0) {
      return notMeasured(
        'eeat-disclaimers',
        `The page uses words of ${ymylResult.categories.join(', ')}, and nothing says that it gives advice: no type of a medical page or a financial product, and no calculator`,
        { isYMYL: true, ymylCategories: ymylResult.categories, confidence: ymylResult.confidence },
        'not-applicable'
      );
    }

    // A few words on a subject that the title does not name do not tell advice from a mention
    if (ymylResult.confidence === 'low' && !ymylResult.inHeadline) {
      return notMeasured(
        'eeat-disclaimers',
        `The page says too little about ${ymylResult.categories.join(', ')} to tell whether it advises on it`,
        { isYMYL: true, ymylCategories: ymylResult.categories, confidence: 'low' },
        'could-not-verify'
      );
    }

    const language = ($('html').attr('lang') ?? 'en').trim().toLowerCase().split(/[-_]/)[0] || 'en';
    if (!READ_LANGUAGES.includes(language)) {
      return notMeasured(
        'eeat-disclaimers',
        `Disclaimers are not known in this page's language (${language}), so whether it has one was not measured`,
        { isYMYL: true, ymylCategories: ymylResult.categories, confidence: ymylResult.confidence },
        'could-not-verify'
      );
    }

    // YMYL content without disclaimers
    return {
      ruleId: 'eeat-disclaimers',
      status: 'warn',
      score: 50,
      message: `The page informs on ${ymylResult.categories.join(', ')}, by its type or as a calculator, and this check finds no disclaimer on it`,
      details: {
        isYMYL: true,
        ymylCategories: ymylResult.categories,
        confidence: ymylResult.confidence,
        disclaimers: [],
        recommendation: getDisclaimerRecommendation(advised),
      },
    };
  },
});

/**
 * Get specific disclaimer recommendation based on YMYL categories
 */
function getDisclaimerRecommendation(categories: string[]): string {
  const recommendations: string[] = [];

  for (const category of categories) {
    const lower = category.toLowerCase();
    if (lower.includes('health') || lower.includes('medical')) {
      recommendations.push('If this page gives medical advice, add a disclaimer: "This content is for informational purposes only and is not a substitute for professional medical advice"');
    }
    if (lower.includes('financial')) {
      recommendations.push('If this page gives financial advice, add a disclaimer: "This is not financial advice. Consult a qualified financial advisor"');
    }
    if (lower.includes('legal')) {
      recommendations.push('If this page gives legal advice, add a disclaimer: "This is not legal advice. Consult a licensed attorney"');
    }
  }

  return recommendations.length > 0
    ? recommendations.join('. ')
    : 'Add appropriate disclaimers for sensitive content';
}
