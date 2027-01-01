/**
 * What Google Search asks of structured data, result by result: the fields its
 * documentation lists as required and recommended, and nothing it does not say.
 *
 * Read from each page named here on 2026-12-31; `updated` is the date the page
 * gave for itself. To renew it, read the pages again and change both.
 *
 * Left out, because the documentation limits them to a few partners or gives
 * no field a page must have: book actions, restaurant and other carousels,
 * paywalled content. A recommendation that depends on what the markup does not
 * say is left out beside the feature it is of, with the reason.
 */

export const GOOGLE_READ_ON = '2026-12-31';
const DOCS = 'https://developers.google.com/search/docs/appearance/';

/**
 * Fields as text: `a|b` where one of them is enough, `a.b` for a field of what
 * `a` holds.
 */
export interface GoogleFeature {
  /** The result, as Google names it */
  name: string;
  url: string;
  updated: string;
  types: readonly string[];
  /** Whether a more specific type counts too; the documentation has to say so */
  subtypes?: true;
  /** More specific types that are something else; theirs do not count either */
  except?: readonly string[];
  /** Only an item that one of these properties holds, on one of these types: a part of a result, not one of its own */
  partOf?: { properties: readonly string[]; types: readonly string[]; /** The item that holds it is itself read for this result */ sameResult?: true };
  /** Properties whose value the documentation reads as a result of its own, beside the top level of the page */
  heldBy?: readonly string[];
  /** Only an item that has one of these fields: without them it asks for nothing */
  onlyWith?: readonly string[];
  required: readonly string[];
  recommended: readonly string[];
  /** What is asked for only beside something else */
  conditional?: readonly Condition[];
  /** Missing, it costs this result while the item can still be another one */
  isExtra?: true;
  /** The check that already reports and scores some of these fields; `format` when it reads one syntax alone */
  scoredBy?: { rule: string; fields: readonly string[]; format?: 'json-ld'; /** The types it reads, when they are fewer than the feature's */ types?: readonly string[] };
}

export interface Condition {
  /** The field that asks for more, and the value it asks at: the end of an address will do (`FreeReturn`) */
  when: string;
  is?: string;
  /** Not when the item has this one */
  without?: string;
  needs: readonly string[];
  /** Goes on from "Google requires it for the … result": `when returnFees is ReturnShippingFees` */
  words: string;
  /** Recommended then, not required */
  isRecommended?: true;
}

const page = (path: string, updated: string) => ({ url: `${DOCS}structured-data/${path}`, updated });
/** "This property is only required if returnPolicyCategory equals MerchantReturnFiniteReturnWindow", and the like of a fee */
const RETURNS: readonly Condition[] = [
  { when: 'returnPolicyCategory', is: 'MerchantReturnFiniteReturnWindow', needs: ['merchantReturnDays'], words: 'when returnPolicyCategory is MerchantReturnFiniteReturnWindow' },
  { when: 'returnFees', is: 'ReturnShippingFees', needs: ['returnShippingFeesAmount'], words: 'when returnFees is ReturnShippingFees' },
];
const POSTS = ['DiscussionForumPosting', 'SocialMediaPosting'];
const SAID_OF_A_POST = ['author.url', 'comment', 'commentCount', 'creativeWorkStatus', 'dateModified', 'digitalSourceType', 'image', 'interactionStatistic', 'sharedContent', 'url', 'video'];
const SAID_OF_AN_ANSWER = ['author', 'author.url', 'comment', 'commentCount', 'dateModified', 'datePublished', 'digitalSourceType', 'image', 'video'];
const RATING = ['aggregateRating', 'review'];
export const PRODUCTS = ['Product', 'ProductGroup'];

export const GOOGLE_FEATURES: readonly GoogleFeature[] = [
  {
    name: 'Article', ...page('article', '2026-09-08'),
    types: ['Article', 'NewsArticle', 'BlogPosting'],
    required: [],
    recommended: ['author', 'author.name', 'author.url', 'dateModified', 'datePublished', 'headline', 'image'],
  },
  {
    name: 'Breadcrumb', ...page('breadcrumb', '2026-09-08'),
    types: ['BreadcrumbList'],
    // Its steps are looked at in `check-google.ts`: the last one needs no `item`
    required: ['itemListElement'],
    recommended: [],
    scoredBy: { rule: 'schema-breadcrumb', fields: ['itemListElement'] },
  },
  {
    name: 'Course list', ...page('course', '2026-09-08'),
    types: ['Course'], heldBy: ['item'],
    required: ['name', 'description'],
    recommended: ['provider'],
    scoredBy: { rule: 'schema-required-fields', fields: ['name', 'description'], format: 'json-ld' },
  },
  {
    name: 'Dataset', ...page('dataset', '2026-09-08'),
    types: ['Dataset'],
    required: ['name', 'description'],
    recommended: ['alternateName', 'creator', 'citation', 'distribution', 'funder', 'hasPart|isPartOf', 'identifier', 'includedInDataCatalog', 'isAccessibleForFree', 'keywords', 'license', 'measurementTechnique', 'sameAs', 'spatialCoverage', 'temporalCoverage', 'variableMeasured', 'version', 'url'],
  },
  {
    name: 'Dataset', ...page('dataset', '2026-09-08'),
    types: ['DataDownload'], partOf: { properties: ['distribution'], types: ['Dataset'] },
    required: ['contentUrl'],
    recommended: ['encodingFormat'],
  },
  {
    name: 'Discussion forum', ...page('discussion-forum', '2026-09-08'),
    types: POSTS,
    // In `check-google.ts`: a post on another page may leave its content out, and `sharedContent` may hold the image or video
    required: ['author', 'author.name', 'datePublished', 'text|image|video'],
    recommended: [...SAID_OF_A_POST, 'isPartOf', 'text'],
  },
  {
    // "This is not recommended for a SocialMediaPosting"
    name: 'Discussion forum', ...page('discussion-forum', '2026-09-08'),
    types: ['DiscussionForumPosting'],
    required: [],
    recommended: ['headline'],
  },
  {
    name: 'Discussion forum', ...page('discussion-forum', '2026-09-08'),
    types: ['Comment'], partOf: { properties: ['comment'], types: [...POSTS, 'Comment'], sameResult: true },
    required: ['author', 'datePublished', 'text|image|video'],
    recommended: SAID_OF_A_POST,
  },
  {
    name: 'Discussion forum', ...page('discussion-forum', '2026-09-08'),
    types: ['InteractionCounter'], partOf: { properties: ['interactionStatistic'], types: [...POSTS, 'Comment'], sameResult: true },
    required: ['userInteractionCount', 'interactionType'],
    recommended: [],
  },
  {
    name: 'Education Q&A', ...page('education-qa', '2026-09-08'),
    types: ['Quiz'],
    required: ['hasPart'],
    recommended: ['about', 'about.name', 'educationalAlignment', 'educationalAlignment.alignmentType', 'educationalAlignment.targetName'],
  },
  {
    name: 'Education Q&A', ...page('education-qa', '2026-09-08'),
    types: ['Question'], partOf: { properties: ['hasPart'], types: ['Quiz'] },
    required: ['acceptedAnswer', 'eduQuestionType', 'text'],
    recommended: [],
  },
  {
    name: 'Employer rating', ...page('employer-rating', '2026-09-08'),
    types: ['EmployerAggregateRating'],
    required: ['itemReviewed', 'ratingValue', 'ratingCount|reviewCount'],
    recommended: ['bestRating', 'worstRating'],
  },
  {
    name: 'Event', ...page('event', '2026-09-08'),
    // "Event types on schema.org": those of a broadcast, a parcel, a click and a course's run are nothing to go to
    types: ['Event'], subtypes: true, except: ['PublicationEvent', 'DeliveryEvent', 'UserInteraction', 'CourseInstance'],
    required: ['name', 'startDate', 'location', 'location.address'],
    recommended: ['description', 'endDate', 'eventStatus', 'image', 'location.name', 'offers', 'offers.availability', 'offers.price', 'offers.priceCurrency', 'offers.validFrom', 'offers.url', 'organizer', 'organizer.name', 'organizer.url', 'performer', 'performer.name'],
    conditional: [{ when: 'eventStatus', is: 'EventRescheduled', needs: ['previousStartDate'], words: 'when eventStatus is EventRescheduled', isRecommended: true }],
    scoredBy: { rule: 'schema-required-fields', fields: ['name', 'startDate', 'location'], format: 'json-ld', types: ['Event'] },
  },
  {
    name: 'Image license', ...page('image-license-metadata', '2025-12-10'),
    types: ['ImageObject'], heldBy: ['image'], onlyWith: ['license', 'acquireLicensePage', 'creditText', 'copyrightNotice'],
    required: ['contentUrl|url', 'creator|creditText|copyrightNotice|license'],
    recommended: ['acquireLicensePage', 'creator', 'creator.name', 'creditText', 'copyrightNotice', 'license'],
  },
  {
    name: 'Job posting', ...page('job-posting', '2026-09-08'),
    types: ['JobPosting'],
    // "The jobLocation property isn't required if applicantLocationRequirements is present"
    required: ['title', 'description', 'datePosted', 'hiringOrganization', 'jobLocation|applicantLocationRequirements', 'jobLocation.address.addressCountry'],
    recommended: ['applicantLocationRequirements', 'baseSalary', 'directApply', 'educationRequirements', 'educationRequirements.credentialCategory', 'employmentType', 'experienceInPlaceOfEducation', 'experienceRequirements', 'experienceRequirements.monthsOfExperience', 'identifier', 'jobLocationType', 'validThrough'],
    conditional: [
      // Nowhere to go to work is what the page can say of a job that is 100% remote
      { when: 'applicantLocationRequirements', without: 'jobLocation', needs: ['jobLocationType'], words: 'when the job is remote, as one with applicantLocationRequirements and no jobLocation is' },
      { when: 'experienceInPlaceOfEducation', is: 'true', needs: ['experienceRequirements', 'educationRequirements'], words: 'when experienceInPlaceOfEducation is true' },
    ],
    scoredBy: { rule: 'schema-required-fields', fields: ['title', 'description', 'datePosted', 'hiringOrganization'], format: 'json-ld' },
  },
  {
    name: 'Local business', ...page('local-business', '2026-09-08'),
    // A vacation rental has a page of its own, which only recommends the address
    types: ['LocalBusiness'], subtypes: true, except: ['VacationRental'],
    required: ['name', 'address'],
    // Not here: `aggregateRating` and `review`, "only recommended for sites that capture reviews about other local businesses"
    recommended: ['department', 'geo', 'geo.latitude', 'geo.longitude', 'openingHoursSpecification', 'openingHoursSpecification.closes', 'openingHoursSpecification.dayOfWeek', 'openingHoursSpecification.opens', 'priceRange', 'telephone', 'url'],
    scoredBy: { rule: 'schema-local-business', fields: ['name', 'address'] },
  },
  {
    // "For food establishments"
    name: 'Local business', ...page('local-business', '2026-09-08'),
    types: ['FoodEstablishment'], subtypes: true,
    required: [],
    recommended: ['menu', 'servesCuisine'],
  },
  {
    name: 'Loyalty program', ...page('loyalty-program', '2026-09-08'),
    types: ['MemberProgram'], partOf: { properties: ['hasMemberProgram'], types: ['Organization'] },
    required: ['name', 'description', 'hasTiers'],
    recommended: ['url'],
  },
  {
    name: 'Loyalty program', ...page('loyalty-program', '2026-09-08'),
    types: ['MemberProgramTier'], partOf: { properties: ['hasTiers'], types: ['MemberProgram'] },
    required: ['name', 'hasTierBenefit'],
    recommended: ['hasTierRequirement', 'membershipPointsEarned', 'url'],
  },
  {
    name: 'Math solver', ...page('math-solvers', '2025-12-18'),
    types: ['MathSolver'],
    required: ['potentialAction', 'potentialAction.target', 'potentialAction.mathExpression-input', 'url', 'usageInfo', 'learningResourceType'],
    recommended: ['inLanguage', 'assesses'],
  },
  {
    name: 'Movie', ...page('movie', '2026-09-08'),
    types: ['Movie'], heldBy: ['item'],
    required: ['name', 'image'],
    recommended: ['aggregateRating', 'dateCreated', 'director', 'review'],
  },
  {
    name: 'Organization', ...page('organization', '2026-09-08'),
    types: ['Organization', 'OnlineBusiness', 'OnlineStore', 'Corporation'],
    required: [],
    recommended: ['address', 'address.addressCountry', 'address.addressLocality', 'address.addressRegion', 'address.postalCode', 'address.streetAddress', 'alternateName', 'contactPoint', 'contactPoint.email', 'contactPoint.telephone', 'description', 'duns', 'email', 'foundingDate', 'globalLocationNumber', 'hasMerchantReturnPolicy', 'hasMemberProgram', 'hasShippingService', 'iso6523Code', 'legalName', 'leiCode', 'logo', 'naics', 'name', 'numberOfEmployees', 'sameAs', 'taxID', 'telephone', 'url', 'vatID'],
  },
  {
    name: 'Return policy', ...page('return-policy', '2026-09-08'),
    types: ['MerchantReturnPolicy'], partOf: { properties: ['hasMerchantReturnPolicy'], types: ['Organization'] },
    required: ['applicableCountry|merchantReturnLink', 'returnPolicyCategory|merchantReturnLink'],
    recommended: ['customerRemorseReturnFees', 'customerRemorseReturnLabelSource', 'itemCondition', 'itemDefectReturnFees', 'itemDefectReturnLabelSource', 'refundType', 'restockingFee', 'returnFees', 'returnLabelSource', 'returnMethod', 'returnPolicyCountry'],
    conditional: [
      ...RETURNS,
      { when: 'customerRemorseReturnFees', is: 'ReturnShippingFees', needs: ['customerRemorseReturnShippingFeesAmount'], words: 'when customerRemorseReturnFees is ReturnShippingFees' },
      { when: 'itemDefectReturnFees', is: 'ReturnShippingFees', needs: ['itemDefectReturnShippingFeesAmount'], words: 'when itemDefectReturnFees is ReturnShippingFees' },
    ],
  },
  {
    name: 'Return policy', ...page('return-policy', '2026-09-08'),
    types: ['MerchantReturnPolicySeasonalOverride'], partOf: { properties: ['returnPolicySeasonalOverride'], types: ['MerchantReturnPolicy'], sameResult: true },
    required: ['returnPolicyCategory'],
    recommended: ['endDate', 'startDate'],
    conditional: [RETURNS[0]!],
  },
  {
    name: 'Merchant listing return policy', ...page('merchant-listing', '2026-09-08'),
    types: ['MerchantReturnPolicy'], partOf: { properties: ['hasMerchantReturnPolicy'], types: ['Offer'] },
    required: ['applicableCountry', 'returnPolicyCategory'],
    recommended: ['returnFees', 'returnMethod'],
    conditional: RETURNS,
  },
  {
    name: 'Shipping policy', ...page('shipping-policy', '2026-09-08'),
    types: ['ShippingService'], partOf: { properties: ['hasShippingService'], types: ['Organization'] },
    required: ['shippingConditions'],
    recommended: ['name', 'description', 'fulfillmentType', 'handlingTime', 'handlingTime.businessDays', 'handlingTime.cutoffTime', 'handlingTime.duration', 'validForMemberTier'],
  },
  {
    name: 'Shipping policy', ...page('shipping-policy', '2026-09-08'),
    types: ['ShippingConditions'], partOf: { properties: ['shippingConditions'], types: ['ShippingService'], sameResult: true },
    required: [],
    recommended: ['doesNotShip', 'numItems', 'orderValue', 'seasonalOverride', 'seasonalOverride.validFrom', 'seasonalOverride.validThrough', 'shippingDestination', 'shippingOrigin', 'shippingRate', 'transitTime', 'transitTime.businessDays', 'transitTime.duration', 'weight'],
  },
  {
    name: 'Shipping policy', ...page('shipping-policy', '2026-09-08'),
    types: ['DefinedRegion'], partOf: { properties: ['shippingDestination', 'shippingOrigin'], types: ['ShippingConditions'], sameResult: true },
    required: ['addressCountry'],
    recommended: ['addressRegion|postalCode'],
  },
  {
    // Its minimum and maximum are in the list of required fields too, each with what it is taken for when left out
    name: 'Shipping policy', ...page('shipping-policy', '2026-09-08'),
    types: ['MonetaryAmount'], partOf: { properties: ['orderValue'], types: ['ShippingConditions'], sameResult: true },
    required: ['currency'],
    recommended: [],
  },
  {
    name: 'Shipping policy', ...page('shipping-policy', '2026-09-08'),
    types: ['MonetaryAmount'], partOf: { properties: ['shippingRate'], types: ['ShippingConditions'], sameResult: true },
    required: ['currency', 'value|maxValue'],
    recommended: [],
  },
  {
    name: 'Merchant listing shipping', ...page('merchant-listing', '2026-09-08'),
    types: ['OfferShippingDetails'], partOf: { properties: ['shippingDetails'], types: ['Offer'] },
    // `hasShippingService` points at the organization's own policy in place of these
    required: ['deliveryTime|hasShippingService', 'shippingDestination|hasShippingService', 'shippingRate|hasShippingService', 'shippingRate.currency', 'shippingRate.value|shippingRate.maxValue', 'shippingDestination.addressCountry'],
    recommended: ['shippingDestination.addressRegion|shippingDestination.postalCode', 'deliveryTime.handlingTime', 'deliveryTime.transitTime'],
  },
  {
    name: 'Merchant listing shipping', ...page('merchant-listing', '2026-09-08'),
    types: ['QuantitativeValue'], partOf: { properties: ['handlingTime', 'transitTime'], types: ['ShippingDeliveryTime'] },
    required: ['maxValue', 'minValue', 'unitCode'],
    recommended: [],
  },
  {
    name: 'Merchant listing unit price', ...page('merchant-listing', '2026-09-08'),
    types: ['QuantitativeValue'], partOf: { properties: ['referenceQuantity'], types: ['UnitPriceSpecification'] },
    required: ['unitCode', 'value'],
    recommended: ['valueReference'],
  },
  {
    name: 'Merchant listing 3D model', ...page('merchant-listing', '2026-09-08'),
    types: ['3DModel'], partOf: { properties: ['subjectOf'], types: PRODUCTS },
    required: ['encoding', 'encoding.contentUrl'],
    recommended: [],
  },
  {
    name: 'Merchant listing size', ...page('merchant-listing', '2026-09-08'),
    types: ['SizeSpecification'], partOf: { properties: ['size'], types: PRODUCTS },
    required: [],
    recommended: ['name', 'sizeGroup', 'sizeSystem'],
  },
  {
    name: 'Merchant listing audience', ...page('merchant-listing', '2026-09-08'),
    types: ['PeopleAudience'], partOf: { properties: ['audience'], types: PRODUCTS },
    required: [],
    recommended: ['suggestedGender', 'suggestedMaxAge|suggestedAge.maxValue', 'suggestedMinAge|suggestedAge.minValue'],
  },
  {
    name: 'Merchant listing certification', ...page('merchant-listing', '2026-09-08'),
    types: ['Certification'], partOf: { properties: ['hasCertification'], types: PRODUCTS },
    required: ['name', 'issuedBy'],
    recommended: ['certificationIdentification|certificationRating'],
  },
  {
    name: 'Product snippet', ...page('product-snippet', '2026-09-08'),
    types: ['Product'], heldBy: ['hasVariant'],
    required: ['name', 'offers|review|aggregateRating'],
    recommended: ['aggregateRating', 'offers', 'review'],
    scoredBy: { rule: 'schema-product', fields: ['name', 'offers|review|aggregateRating'] },
  },
  {
    name: 'Merchant listing', ...page('merchant-listing', '2026-09-08'),
    types: ['Product'], heldBy: ['hasVariant'], onlyWith: ['offers'], isExtra: true,
    required: ['image'],
    recommended: ['aggregateRating', 'audience', 'brand', 'brand.name', 'category', 'color', 'description', 'gtin|gtin8|gtin12|gtin13|gtin14|isbn', 'hasAdultConsideration', 'hasCertification', 'inProductGroupWithID', 'isVariantOf', 'material', 'mpn', 'pattern', 'review', 'size', 'sku', 'subjectOf'],
    scoredBy: { rule: 'schema-product', fields: ['image'] },
  },
  {
    name: 'Product snippet', ...page('product-snippet', '2026-09-08'),
    types: ['Offer'], partOf: { properties: ['offers'], types: PRODUCTS },
    required: ['price|priceSpecification.price'],
    recommended: ['availability', 'priceCurrency|priceSpecification.priceCurrency', 'priceValidUntil'],
    scoredBy: { rule: 'schema-product', fields: ['price|priceSpecification.price'] },
  },
  {
    name: 'Merchant listing', ...page('merchant-listing', '2026-09-08'),
    types: ['Offer'], partOf: { properties: ['offers'], types: PRODUCTS }, isExtra: true,
    required: ['priceCurrency|priceSpecification.priceCurrency'],
    recommended: ['availability', 'hasMerchantReturnPolicy', 'itemCondition', 'priceValidUntil', 'shippingDetails', 'url', 'validFrom', 'validThrough'],
    scoredBy: { rule: 'schema-product', fields: ['priceCurrency|priceSpecification.priceCurrency'] },
  },
  {
    name: 'Product snippet', ...page('product-snippet', '2026-09-08'),
    types: ['AggregateOffer'], partOf: { properties: ['offers'], types: PRODUCTS },
    required: ['lowPrice', 'priceCurrency'],
    recommended: ['highPrice', 'offerCount'],
    scoredBy: { rule: 'schema-product', fields: ['lowPrice', 'priceCurrency'] },
  },
  {
    name: 'Product variants', ...page('product-variants', '2026-09-08'),
    types: ['ProductGroup'],
    required: ['name'],
    recommended: ['aggregateRating', 'brand', 'brand.name', 'description', 'hasAdultConsideration', 'hasVariant', 'productGroupID', 'review', 'url', 'variesBy'],
    scoredBy: { rule: 'schema-product', fields: ['name'] },
  },
  {
    name: 'Profile page', ...page('profile-page', '2026-09-08'),
    types: ['ProfilePage'],
    // "If the name property isn't available, you can provide the alternateName property"
    required: ['mainEntity', 'mainEntity.name|mainEntity.alternateName'],
    recommended: ['dateCreated', 'dateModified', 'mainEntity.agentInteractionStatistic', 'mainEntity.alternateName', 'mainEntity.description', 'mainEntity.identifier', 'mainEntity.image', 'mainEntity.interactionStatistic', 'mainEntity.sameAs'],
  },
  {
    name: 'Q&A', ...page('qapage', '2026-09-08'),
    types: ['QAPage'],
    required: ['mainEntity'],
    recommended: [],
  },
  {
    name: 'Q&A', ...page('qapage', '2026-09-08'),
    types: ['Question'], partOf: { properties: ['mainEntity'], types: ['QAPage'] },
    // An `answerCount` of 0 is how a question without an answer yet is written, which `check-google.ts` knows
    required: ['name', 'answerCount', 'acceptedAnswer|suggestedAnswer'],
    recommended: [...SAID_OF_AN_ANSWER, 'text', 'upvoteCount'],
  },
  {
    name: 'Q&A', ...page('qapage', '2026-09-08'),
    types: ['Answer'], partOf: { properties: ['acceptedAnswer', 'suggestedAnswer'], types: ['Question'], sameResult: true },
    required: ['text'],
    recommended: [...SAID_OF_AN_ANSWER, 'upvoteCount', 'url'],
  },
  {
    name: 'Q&A', ...page('qapage', '2026-09-08'),
    types: ['Comment'], partOf: { properties: ['comment'], types: ['Question', 'Answer', 'Comment'], sameResult: true },
    required: ['text'],
    recommended: SAID_OF_AN_ANSWER,
  },
  {
    name: 'Recipe', ...page('recipe', '2026-09-08'),
    types: ['Recipe'], heldBy: ['item'],
    required: ['name', 'image'],
    recommended: ['aggregateRating', 'author', 'cookTime', 'datePublished', 'description', 'keywords', 'nutrition.calories', 'prepTime', 'recipeCategory', 'recipeCuisine', 'recipeIngredient', 'recipeInstructions', 'recipeYield', 'totalTime', 'video'],
    conditional: [{ when: 'nutrition.calories', needs: ['recipeYield'], words: 'when nutrition.calories is given' }],
    scoredBy: { rule: 'schema-required-fields', fields: ['name', 'image'], format: 'json-ld' },
  },
  {
    name: 'Recipe', ...page('recipe', '2026-09-08'),
    types: ['HowToStep'], partOf: { properties: ['recipeInstructions', 'itemListElement'], types: ['Recipe', 'HowToSection'] },
    required: ['text|itemListElement'],
    recommended: ['image', 'name', 'url', 'video'],
  },
  {
    name: 'Recipe', ...page('recipe', '2026-09-08'),
    types: ['HowToDirection', 'HowToTip'], partOf: { properties: ['itemListElement'], types: ['HowToStep'], sameResult: true },
    required: ['text'],
    recommended: [],
  },
  {
    name: 'Recipe', ...page('recipe', '2026-09-08'),
    types: ['HowToSection'], partOf: { properties: ['recipeInstructions'], types: ['Recipe'] },
    required: ['name', 'itemListElement'],
    recommended: [],
  },
  {
    name: 'Review snippet', ...page('review-snippet', '2026-09-08'),
    types: ['Review', 'UserReview', 'CriticReview'], heldBy: ['review', 'reviews'],
    // `itemReviewed` is asked for in `check-google.ts`: the item that holds a review is what it is about.
    // "You can omit the rating for an individual review if your marked-up content contains both an author and a review date"
    required: ['author', 'reviewRating|datePublished', 'reviewRating.ratingValue'],
    recommended: ['datePublished', 'reviewRating.bestRating', 'reviewRating.worstRating'],
    scoredBy: { rule: 'schema-review', fields: ['itemReviewed', 'author', 'reviewRating|datePublished', 'reviewRating.ratingValue'], types: ['Review'] },
  },
  {
    name: 'Review snippet', ...page('review-snippet', '2026-09-08'),
    types: ['AggregateRating'], heldBy: ['aggregateRating'],
    required: ['ratingValue', 'ratingCount|reviewCount'],
    recommended: ['bestRating', 'worstRating'],
    scoredBy: { rule: 'schema-review', fields: ['itemReviewed', 'ratingValue', 'ratingCount|reviewCount'] },
  },
  {
    name: 'Software app', ...page('software-app', '2026-09-08'),
    types: ['SoftwareApplication', 'MobileApplication', 'WebApplication'],
    required: ['name', 'offers', RATING.join('|')],
    recommended: ['applicationCategory', 'operatingSystem'],
    scoredBy: { rule: 'schema-required-fields', fields: ['name', 'offers', RATING.join('|')], format: 'json-ld' },
  },
  {
    name: 'Software app', ...page('software-app', '2026-09-08'),
    types: ['Offer'], partOf: { properties: ['offers'], types: ['SoftwareApplication', 'MobileApplication', 'WebApplication'] },
    required: ['price|priceSpecification.price'],
    recommended: [],
  },
  {
    name: 'Speakable', ...page('speakable', '2026-09-08'),
    types: ['SpeakableSpecification'], partOf: { properties: ['speakable'], types: ['Article', 'WebPage'] },
    // Google writes `xPath`, schema.org `xpath`: `check-google.ts` takes either
    required: ['cssSelector|xpath'],
    recommended: [],
  },
  {
    name: 'Vacation rental', ...page('vacation-rental', '2026-09-08'),
    types: ['VacationRental'],
    // The minimum of eight photos is looked at in `check-google.ts`
    required: ['name', 'identifier', 'image', 'latitude|geo.latitude', 'longitude|geo.longitude', 'containsPlace', 'containsPlace.occupancy', 'containsPlace.occupancy.value', 'review.datePublished'],
    recommended: ['additionalType', 'address', 'address.addressCountry', 'address.addressLocality', 'address.addressRegion', 'address.postalCode', 'address.streetAddress', 'aggregateRating', 'brand', 'checkinTime', 'checkoutTime', 'containsPlace.additionalType', 'containsPlace.amenityFeature', 'containsPlace.bed', 'containsPlace.bed.numberOfBeds', 'containsPlace.bed.typeOfBed', 'containsPlace.floorSize', 'containsPlace.numberOfBathroomsTotal', 'containsPlace.numberOfBedrooms', 'containsPlace.numberOfRooms', 'description', 'knowsLanguage', 'review'],
    conditional: [{ when: 'address.addressCountry', is: 'FR', needs: ['review.contentReferenceTime'], words: 'for a listing in France' }],
  },
  {
    name: 'Video', ...page('video', '2026-09-24'),
    types: ['VideoObject'], heldBy: ['video'],
    // "If a person or organization is specified, you must provide either name or alternateName"
    required: ['name', 'thumbnailUrl', 'uploadDate', 'creator.name|creator.alternateName', 'author.name|author.alternateName'],
    recommended: ['contentUrl|embedUrl', 'creator|author', 'creator.url|author.url', 'description', 'duration', 'expires', 'hasPart', 'ineligibleRegion|regionsAllowed', 'interactionStatistic', 'interactionStatistic.interactionType', 'interactionStatistic.userInteractionCount', 'publication'],
    scoredBy: { rule: 'schema-video', fields: ['name', 'thumbnailUrl', 'uploadDate'] },
  },
  {
    name: 'Video key moments', ...page('video', '2026-09-24'),
    types: ['Clip'], partOf: { properties: ['hasPart'], types: ['VideoObject'] },
    required: ['name', 'startOffset', 'url'],
    recommended: ['endOffset'],
  },
  {
    name: 'Video key moments', ...page('video', '2026-09-24'),
    types: ['SeekToAction'], partOf: { properties: ['potentialAction'], types: ['VideoObject'] },
    required: ['target', 'startOffset-input'],
    recommended: [],
  },
  {
    name: 'Live video', ...page('video', '2026-09-24'),
    types: ['BroadcastEvent'], partOf: { properties: ['publication'], types: ['VideoObject'] },
    // `endDate` is required once the video is over, which the page alone does not say
    required: ['isLiveBroadcast', 'startDate'],
    recommended: ['endDate'],
  },
];

/** Asked of the homepage alone */
export const SITE_NAME: GoogleFeature = {
  name: 'Site name', url: `${DOCS}site-names`, updated: '2025-12-10',
  types: ['WebSite'],
  required: ['name', 'url'],
  recommended: ['alternateName'],
  scoredBy: { rule: 'schema-website-search', fields: ['name', 'url'] },
};

/** The types Google shows a review or a rating for; one of their subtypes will do */
export const RATED_TYPES = ['Book', 'Course', 'CreativeWorkSeason', 'CreativeWorkSeries', 'Episode', 'Event', 'Game', 'HowTo', 'LocalBusiness', 'MediaObject', 'Movie', 'MusicPlaylist', 'MusicRecording', 'Organization', 'Product', 'Recipe', 'SoftwareApplication'];
export const REVIEW_SNIPPET = GOOGLE_FEATURES.find(({ types }) => types.includes('Review'))!;

/** Results Google has taken out of search. The markup is no mistake, and nothing is missing from it. */
export const RETIRED: ReadonlyArray<{ type: string; message: string; url: string }> = [
  { type: 'FAQPage', message: 'Google stopped showing the FAQ rich result on May 7, 2026. The markup is no mistake', url: 'https://developers.google.com/search/updates#deprecating-the-faq-rich-result-feature' },
  { type: 'HowTo', message: 'Google no longer shows a how-to rich result. The markup is no mistake', url: 'https://developers.google.com/search/blog/2023/08/howto-faq-changes' },
  { type: 'ClaimReview', message: 'Google is phasing out the fact check rich result. Its Fact Check Explorer still reads this markup', url: `${DOCS}structured-data/factcheck` },
  { type: 'SpecialAnnouncement', message: 'Google no longer shows special announcements. The markup is no mistake', url: 'https://developers.google.com/search/blog/2025/06/simplifying-search-results' },
];
