/**
 * Hold a page's structured data to what Google Search documents for its rich
 * results: the fields each result needs, and nothing the documentation does
 * not say.
 *
 * Which items stand for a result is documented for some places only: the top
 * level of a page, its `mainEntity`, and the properties a feature's own page
 * names (`offers`, `review`, `video`). For an item held by any other property
 * Google does not say whether it is read as a result, so what is missing
 * there is a warning that says just that. An item that only points at a thing
 * described elsewhere is asked for nothing.
 */
import { GOOGLE_FEATURES, PRODUCTS, RATED_TYPES, RETIRED, REVIEW_SNIPPET, SITE_NAME, type Condition, type GoogleFeature } from './google-features.js';
import { itemsIn, schemaTypes, type SchemaEntry, type SchemaField, type SchemaIssue, type SchemaItem, type SchemaValue } from './model.js';
import type { Vocabulary } from './vocabulary.js';

/** How sure it is that Google reads an item as a result; `named` items stand for something described elsewhere */
type Standing = 'result' | 'unsure' | 'named';

interface Holder {
  item: SchemaItem;
  property: string;
}

/** Properties whose value only names a thing: the page about it carries the rest */
const NAMING = new Set([
  'itemReviewed', 'itemOffered', 'isVariantOf', 'inProductGroupWithID', 'isRelatedTo', 'isSimilarTo', 'isAccessoryOrSparePartFor', 'isConsumableFor',
  'mentions', 'orderedItem', 'includesObject', 'typeOfGood', 'isPartOf', 'citation', 'isBasedOn', 'workTranslation', 'translationOfWork', 'exampleOfWork', 'workExample', 'relatedLink',
]);
/** Where the documentation has a result, or a part of one, inside another item */
const DOCUMENTED = new Set(['mainEntity', 'itemListElement', 'deliveryTime', 'priceSpecification', ...GOOGLE_FEATURES.flatMap(({ heldBy = [], partOf }) => [...heldBy, ...(partOf?.properties ?? [])])]);
/** An item with nothing else is a pointer to one, not a description */
const POINTER = new Set(['name', 'url', 'sameAs', 'logo', 'image']);

const NOT_SAID = 'Its documentation does not say whether it reads an item in this place';
const NOT_FOR_FREE = 'Google shows a merchant listing only for a price above 0';
const FREE_AMONG_PAID = `${NOT_FOR_FREE}. Its documentation does not say what that means for a free offer beside paid ones`;
/** Where a business is described; anywhere else, as a publisher or a seller, it is only named and owes no address */
const DESCRIBES_BUSINESS = new Set(['mainEntity', 'about', 'department', 'subOrganization', 'hasPart', 'itemListElement', 'item']);
/** Where `schema-required-fields` does not look, and `schema-product` */
const UNREAD_BY_REQUIRED = new Set(['itemReviewed', 'mentions', 'isPartOf', 'hasPart', 'isRelatedTo', 'isSimilarTo']);
/** Google writes one name its own way */
const ALSO_WRITTEN: Record<string, string> = { xpath: 'xPath' };
const MIN_RENTAL_PHOTOS = 8;

const isText = (value: SchemaValue): value is Extract<SchemaValue, { kind: 'text' }> => value.kind === 'text';
const isEmpty = (value: SchemaValue): boolean => isText(value) && String(value.text).trim() === '';

/** The items of a page and how they point at each other */
class Graph {
  private readonly byId = new Map<string, SchemaItem[]>();
  private readonly holders = new Map<SchemaItem, Holder[]>();
  /** Properties written under `@reverse`, which few pages use */
  private readonly turned: Array<{ item: SchemaItem; field: SchemaField }> = [];
  readonly items: SchemaItem[] = [];
  /** The item an item is written inside, by which property */
  readonly around = new Map<SchemaItem, Holder>();

  constructor(readonly top: readonly SchemaItem[]) {
    for (const item of top) for (const one of itemsIn(item)) this.items.push(one);
    for (const item of this.items) if (item.id) this.byId.set(item.id, [...(this.byId.get(item.id) ?? []), item]);
    for (const item of this.items) {
      for (const field of item.fields) {
        if (!field.term) continue;
        if (field.reversed) this.turned.push({ item, field });
        for (const value of field.values) {
          if (value.kind === 'item') this.around.set(value.item, { item, property: field.term });
          for (const target of this.targets(value)) {
            const [holder, held] = field.reversed ? [target, item] : [item, target];
            this.holders.set(held, [...(this.holders.get(held) ?? []), { item: holder, property: field.term }]);
          }
        }
      }
    }
  }

  /** The item a value is, or the ones on the page that its `@id` points at */
  targets(value: SchemaValue): readonly SchemaItem[] {
    if (value.kind === 'item') return [value.item];
    return value.kind === 'reference' ? (this.byId.get(value.id) ?? []) : [];
  }

  /** An item may be described in several places under one `@id` */
  same(item: SchemaItem): readonly SchemaItem[] {
    return (item.id && this.byId.get(item.id)) || [item];
  }

  heldBy(item: SchemaItem): Holder[] {
    return this.same(item).flatMap((one) => this.holders.get(one) ?? []);
  }

  /** What an item has under a name (`price`, `startOffset-input`), empty values left out */
  values(item: SchemaItem, name: string): SchemaValue[] {
    const [term, suffix = null] = name.split('-');
    const own = this.same(item).flatMap(({ fields }) => fields.filter((field) => (field.term === term || (field.term !== null && field.term === ALSO_WRITTEN[term!])) && field.suffix === suffix && !field.reversed).flatMap(({ values }) => values));
    // Written the other way round, under `@reverse` of the thing it points at
    const turned = this.turned.flatMap(({ item: other, field }) =>
      field.term === term && field.values.some((value) => this.targets(value).includes(item)) ? [{ kind: 'item' as const, item: other }] : []
    );
    return [...own, ...turned].filter((value) => !isEmpty(value));
  }

  /** The values at the end of a path, `nutrition.calories` */
  at(item: SchemaItem, path: string): SchemaValue[] {
    const [name, ...rest] = path.split('.') as [string, ...string[]];
    const values = this.values(item, name);
    return rest.length === 0 ? values : values.flatMap((value) => this.targets(value).flatMap((target) => this.at(target, rest.join('.'))));
  }

  /** Whether an item has `price`, or `priceSpecification.price` */
  has(item: SchemaItem, path: string): boolean {
    const [name, ...rest] = path.split('.') as [string, ...string[]];
    const values = this.values(item, name);
    if (rest.length === 0) return values.length > 0;
    // A text stands for the thing it names, and a pointer off the page for one that cannot be looked at
    return values.some((value) => {
      const targets = this.targets(value);
      return targets.length === 0 || targets.some((target) => this.has(target, rest.join('.')));
    });
  }
}

export interface GoogleCheck {
  vocabulary: Vocabulary;
  /** The page's own address: a site name is asked of the homepage alone */
  url: string;
}

/** Adds what is missing to the items themselves */
export function checkGoogle(entries: readonly SchemaEntry[], { vocabulary, url: pageUrl }: GoogleCheck): void {
  // "The home page of a domain or subdomain": the front page of a folder has no site name of its own
  const isHomepage = URL.canParse(pageUrl) && new URL(pageUrl).pathname === '/';
  const isOnAnotherPage = (address: string): boolean => {
    if (!URL.canParse(address, pageUrl) || address.startsWith('_:')) return false;
    const pathOf = (one: URL): string => one.host + one.pathname.replace(/\/$/, '') + one.search;
    return pathOf(new URL(address, pageUrl)) !== pathOf(new URL(pageUrl));
  };
  const graph = new Graph(entries.flatMap((entry) => (entry.kind === 'item' ? [entry.item] : [])));
  const isOf = (item: SchemaItem, types: readonly string[], subtypes = true): boolean =>
    schemaTypes(item).some((type) => types.includes(type) || (subtypes && vocabulary.hasType(type) && types.some((wanted) => vocabulary.isA(type, wanted))));

  const top = new Set(graph.top);
  const standings = new Map<SchemaItem, Standing>();
  /** The best of the places an item has; a loop of items that hold each other adds nothing */
  const standingOf = (item: SchemaItem, seen: ReadonlySet<SchemaItem> = new Set()): Standing => {
    const known = standings.get(item);
    if (known) return known;
    let best: Standing = 'named';
    if (graph.same(item).some((one) => top.has(one))) best = 'result';
    else {
      for (const { item: holder, property } of graph.heldBy(item)) {
        if (seen.has(holder) || NAMING.has(property)) continue;
        const above = standingOf(holder, new Set([...seen, item]));
        if (above === 'named') continue;
        if (above === 'result' && DOCUMENTED.has(property)) best = 'result';
        else if (best === 'named') best = 'unsure';
      }
    }
    if (seen.size === 0) standings.set(item, best);
    return best;
  };

  /** Whether an item says no more than which thing it means */
  const isOnlyNamed = (item: SchemaItem): boolean =>
    graph.same(item).every(({ fields }) => fields.every(({ term }) => term && POINTER.has(term))) ||
    // Its `@id` is an address on another page, where the rest is
    (item.id !== null && isOnAnotherPage(item.id));

  /** What is being worked out, for an item that comes back to itself */
  const reading = new Set<SchemaItem>();
  /** How a feature reads an item, or null when it does not */
  const readAs = (feature: GoogleFeature, item: SchemaItem): Standing | null => {
    if (!isOf(item, feature.types, feature.subtypes ?? false) || (feature.except && isOf(item, feature.except))) return null;
    if (feature.onlyWith && !feature.onlyWith.some((name) => graph.has(item, name))) return null;
    const standing = standingOf(item);
    if (standing === 'named') return null;
    const { partOf, heldBy = [] } = feature;
    const places = graph.heldBy(item);
    if (partOf) {
      if (reading.has(item) || (standing === 'unsure' && isOnlyNamed(item))) return null;
      reading.add(item);
      const isPart = places.some(
        ({ item: holder, property }) =>
          partOf.properties.includes(property) && isOf(holder, partOf.types) && (!partOf.sameResult || GOOGLE_FEATURES.some((other) => other.name === feature.name && readAs(other, holder) !== null))
      );
      reading.delete(item);
      return isPart ? standing : null;
    }
    // "Merchant listings require an Offer": an AggregateOffer is for a product snippet
    if (feature.isExtra && graph.values(item, 'offers').every((value) => graph.targets(value).length > 0 && graph.targets(value).every((offer) => isOf(offer, ['AggregateOffer'])))) return null;
    const isTop = graph.same(item).some((one) => top.has(one));
    if (standing === 'result' && (isTop || places.some(({ property }) => property === 'mainEntity' || heldBy.includes(property)))) return standing;
    if (isOnlyNamed(item)) return null;
    if (feature.types.includes('LocalBusiness') && !graph.has(item, 'address') && !places.some(({ property }) => DESCRIBES_BUSINESS.has(property))) return null;
    return 'unsure';
  };

  /** What a variant leaves out, its group says for all of them ("Product variants") */
  const groupsOf = (item: SchemaItem): SchemaItem[] => [
    ...graph.heldBy(item).flatMap(({ item: holder, property }) => (property === 'hasVariant' ? [holder] : [])),
    ...graph.values(item, 'isVariantOf').flatMap((value) => graph.targets(value)),
  ];
  const has = (item: SchemaItem, names: string): boolean =>
    names.split('|').some((name) => graph.has(item, name)) || (isOf(item, ['Product']) && groupsOf(item).some((group) => names.split('|').some((name) => graph.has(group, name))));

  const requiredIssue = (feature: GoogleFeature, names: readonly string[], standing: Standing, scored: boolean, when = ''): SchemaIssue => {
    const because = when && ` ${when}`;
    const isOne = names.length === 1;
    return {
      source: 'google',
      level: standing === 'unsure' || feature.isExtra ? 'warning' : 'error',
      code: 'missing',
      message:
        standing === 'unsure'
          ? `If Google reads this item for the "${feature.name}" result, it ${isOne ? 'requires this field' : 'needs one of these'}${because}. ${NOT_SAID}`
          : `Google ${isOne ? 'requires it' : 'needs one of these'} for the "${feature.name}" result${because}`,
      feature: feature.name,
      url: feature.url,
      ...(scored && feature.scoredBy && { scoredBy: feature.scoredBy.rule }),
    };
  };

  const nameIn = (item: SchemaItem): string => String(['name', 'headline'].flatMap((field) => graph.values(item, field)).find(isText)?.text ?? '').trim().toLowerCase();
  /** Whether the rule that scores a field looks at this item: where it does not, the gap is said by no other */
  const isScored = ({ types, subtypes, scoredBy }: GoogleFeature, field: string, item: SchemaItem): boolean => {
    if (!scoredBy?.fields.includes(field) || (scoredBy.format && scoredBy.format !== item.format)) return false;
    if ((scoredBy.types || !subtypes) && !schemaTypes(item).some((type) => (scoredBy.types ?? types).includes(type))) return false;
    if (scoredBy.rule === 'schema-product') return graph.around.get(item)?.property !== 'about';
    if (scoredBy.rule !== 'schema-required-fields') return true;
    if (graph.around.has(item) && item.fields.every(({ written }) => POINTER.has(written))) return false;
    for (let one = item, up = graph.around.get(one); up; one = up.item, up = graph.around.get(one)) {
      // What a page is `about` is that rule's only when the two have one name
      if (UNREAD_BY_REQUIRED.has(up.property) || (up.property === 'about' && nameIn(one) !== nameIn(up.item))) return false;
    }
    return true;
  };

  const addMissing = (item: SchemaItem, names: string[], issue: SchemaIssue): void => {
    // Two results can ask for one field: it is one row
    if (!item.missing.some((one) => one.names.join() === names.join())) item.missing.push({ names, issue });
  };

  /** "Virtual experiences that have no real-world component aren't supported" */
  const isOnlineOnly = (item: SchemaItem): boolean => {
    const places = graph.values(item, 'location').map((value) => graph.targets(value));
    return places.length > 0 && places.every((targets) => targets.length > 0 && targets.every((target) => isOf(target, ['VirtualLocation'])));
  };

  /** Said where the field belongs; with no such item there, its own absence says it */
  const addWhere = (item: SchemaItem, names: string[], issue: SchemaIssue, depth = 0): void => {
    const [holder, ...rest] = names[0]!.split('.');
    if (rest.length === 0 || !names.every((name) => name.startsWith(`${holder}.`))) return addMissing(item, names, issue);
    const held = graph.values(item, holder!);
    if (held.length === 0 && depth > 0 && !item.missing.some((one) => one.names.join() === holder)) addMissing(item, names, issue);
    for (const value of held) for (const target of graph.targets(value)) addWhere(target, names.map((name) => name.slice(holder!.length + 1)), issue, depth + 1);
  };

  const holds = (item: SchemaItem, { when, is, without }: Condition): boolean => {
    if (without && has(item, without)) return false;
    if (is === undefined) return has(item, when);
    return graph.at(item, when).some((value) => {
      const text = value.kind === 'text' ? String(value.text) : value.kind === 'reference' ? value.id : '';
      return text.trim().split(/[/:]/).pop()!.toLowerCase() === is.toLowerCase();
    });
  };

  /** What a post holds, when it is there in the one other way the documentation has, or is not asked for */
  const isExcused = (feature: GoogleFeature, field: string, item: SchemaItem): boolean => {
    // "For questions without answers, set the answerCount property to 0"
    if (field === 'acceptedAnswer|suggestedAnswer') return graph.values(item, 'answerCount').some((value) => isText(value) && Number(value.text) === 0);
    if (field !== 'text|image|video') return false;
    // "If the primary content of the post is an image, you can use this type to mark it up", and a video
    if (graph.values(item, 'sharedContent').some((value) => graph.targets(value).some((shared) => isOf(shared, ['ImageObject', 'VideoObject'])))) return true;
    // "Not required if you are representing a post on another page (with an external url)"
    return !feature.partOf && graph.values(item, 'url').some((value) => isOnAnotherPage(value.kind === 'text' ? String(value.text) : value.kind === 'reference' ? value.id : ''));
  };

  const checkFeature = (feature: GoogleFeature, item: SchemaItem, standing: Standing): void => {
    const ask = (field: string, when?: string): void => {
      if (!has(item, field)) addWhere(item, field.split('|'), requiredIssue(feature, field.split('|'), standing, isScored(feature, field, item), when));
    };
    for (const field of feature.required) {
      if (field === 'location.address' && !has(item, field) && isOnlineOnly(item)) {
        const issue: SchemaIssue = { ...wrongValue(feature, 'Google shows no event that is online only', standing), code: 'not-supported' };
        fieldNamed(item, 'location')?.issues.push(issue);
      } else if (!isExcused(feature, field, item)) ask(field);
    }
    const applying = (feature.conditional ?? []).filter((condition) => holds(item, condition));
    for (const { needs, words, isRecommended } of applying) if (!isRecommended) for (const field of needs) ask(field, words);
    if (standing !== 'result') return;
    const fields = [...feature.recommended, ...applying.flatMap(({ needs, isRecommended }) => (isRecommended ? needs : []))].filter((field) => {
      if (has(item, field)) return false;
      const holders = field.split('|').map((name) => name.split('.').slice(0, -1).join('.'));
      // A field of something that is not there is no advice of its own
      return holders.includes('') || holders.some((holder) => graph.at(item, holder).some((value) => graph.targets(value).length > 0));
    });
    const known = item.recommended.find((one) => one.feature === feature.name);
    if (known) known.fields.push(...fields.filter((field) => !known.fields.includes(field)));
    else if (fields.length > 0) item.recommended.push({ feature: feature.name, url: feature.url, fields });
  };

  const fieldNamed = (item: SchemaItem, name: string): SchemaField | undefined => item.fields.find(({ term, suffix }) => term === name && !suffix);
  const wrongValue = (feature: Pick<GoogleFeature, 'name' | 'url'>, message: string, standing: Standing, scoredBy?: string): SchemaIssue => ({
    source: 'google', level: standing === 'unsure' ? 'note' : 'warning', code: 'wrong-value', message, feature: feature.name, url: feature.url, ...(scoredBy && { scoredBy }),
  });

  /** What a price of 0 is to the products that have the offer: one of several prices, all there is, or null for an app, which is to say 0 */
  const freeOffer = (offer: SchemaItem): 'mixed' | 'free' | null => {
    const isPaid = (one: SchemaItem): boolean => ['price', 'priceSpecification.price'].some((path) => graph.at(one, path).some((value) => isText(value) && Number(value.text) > 0));
    const products = graph.heldBy(offer).flatMap(({ item, property }) => (property === 'offers' && isOf(item, PRODUCTS) ? [item] : []));
    // "If the app is available without payment, set offers.price to 0"
    const sold = products.filter((product) => !graph.same(product).some((one) => isOf(one, ['SoftwareApplication'])));
    if (sold.length === 0) return null;
    const others = (product: SchemaItem): SchemaItem[] => graph.values(product, 'offers').flatMap((value) => graph.targets(value)).filter((one) => !graph.same(offer).includes(one));
    return sold.every((product) => others(product).some(isPaid)) ? 'mixed' : 'free';
  };

  const checkBreadcrumb = (feature: GoogleFeature, item: SchemaItem, standing: Standing): void => {
    const steps = graph.values(item, 'itemListElement').flatMap((value) => graph.targets(value)).filter((step) => isOf(step, ['ListItem']));
    if (steps.length === 1) fieldNamed(item, 'itemListElement')?.issues.push(wrongValue(feature, 'Google needs at least two steps', standing, 'schema-breadcrumb'));
    const position = (step: SchemaItem): number => Number(graph.values(step, 'position').find(isText)?.text ?? Number.NaN);
    const last = steps.reduce<SchemaItem | undefined>((late, step) => (late && !(position(step) >= position(late)) ? late : step), undefined);
    for (const step of steps) {
      if (!has(step, 'position')) addMissing(step, ['position'], requiredIssue(feature, ['position'], standing, false));
      if (!has(step, 'name|item.name')) addMissing(step, ['name'], requiredIssue(feature, ['name'], standing, false));
      // "If the breadcrumb is the last item in the breadcrumb trail, item is not required"
      if (step !== last && !has(step, 'item')) addMissing(step, ['item'], requiredIssue(feature, ['item'], standing, false));
    }
  };

  /** Things under review, for their name: asked for last, as most have a result of their own that asks */
  const reviewed: Array<{ item: SchemaItem; issue: SchemaIssue }> = [];

  /** What a review or a rating is about: the item that holds it, or the one it names */
  const checkReviewed = (feature: GoogleFeature, item: SchemaItem, standing: Standing): void => {
    const holders = graph.heldBy(item).flatMap(({ item: holder, property }) => (['review', 'reviews', 'aggregateRating'].includes(property) ? [holder] : []));
    const named = graph.values(item, 'itemReviewed');
    if (holders.length === 0 && named.length === 0) {
      addMissing(item, ['itemReviewed'], requiredIssue(feature, ['itemReviewed'], standing, schemaTypes(item).includes('Review')));
      return;
    }
    const about = [...holders, ...named.flatMap((value) => graph.targets(value))];
    const typed = about.filter((one) => one.checked && schemaTypes(one).some((type) => vocabulary.hasType(type)));
    // Judged only when all of them are known: one supported thing is enough
    if (typed.length === 0 || typed.length < about.length || typed.some((one) => isOf(one, RATED_TYPES))) {
      // "You still need to provide the name of the thing that is being reviewed"
      reviewed.push(...about.filter((one) => one.checked).map((one) => ({ item: one, issue: requiredIssue(feature, ['name'], standing, false) })));
      return;
    }
    item.issues.push({
      source: 'google', level: standing === 'unsure' ? 'note' : 'warning', code: 'not-supported', feature: feature.name, url: feature.url,
      message: `Google shows no review stars for ${[...new Set(typed.map((one) => schemaTypes(one).join(' and ')))].join(', ')}`,
    });
  };

  for (const item of graph.items) {
    if (!item.checked || item.types.length === 0) continue;
    for (const { type, message, url } of RETIRED) {
      if (schemaTypes(item).includes(type) && standingOf(item) === 'result') item.issues.push({ source: 'google', level: 'note', code: 'retired', message, url });
    }
    for (const feature of isHomepage && top.has(item) ? [...GOOGLE_FEATURES, SITE_NAME] : GOOGLE_FEATURES) {
      const standing = readAs(feature, item);
      if (!standing) continue;
      checkFeature(feature, item, standing);
      if (feature.types.includes('BreadcrumbList')) checkBreadcrumb(feature, item, standing);
      if (feature === REVIEW_SNIPPET || feature.types.includes('AggregateRating')) checkReviewed(feature, item, standing);
      if (feature.types.includes('VacationRental')) {
        const photos = graph.values(item, 'image').length;
        if (photos > 0 && photos < MIN_RENTAL_PHOTOS) fieldNamed(item, 'image')?.issues.push(wrongValue(feature, `Google asks for ${MIN_RENTAL_PHOTOS} photos or more`, standing));
      }
      if (feature.types.includes('Offer') && feature.isExtra) {
        const field = fieldNamed(item, 'priceCurrency');
        if (field?.values.some((value) => isText(value) && !isEmpty(value) && !/^[a-z]{3}$/i.test(String(value.text).trim()))) {
          field.issues.push(wrongValue(feature, 'Google asks for the three letters of ISO 4217 (USD)', standing));
        }
        const price = [item, ...graph.values(item, 'priceSpecification').flatMap((value) => graph.targets(value))].flatMap((one) => fieldNamed(one, 'price') ?? [])[0];
        if (price && price.values.length > 0 && price.values.every((value) => isText(value) && !isEmpty(value) && Number(value.text) === 0)) {
          const free = freeOffer(item);
          if (free) price.issues.push(wrongValue(feature, free === 'mixed' ? FREE_AMONG_PAID : NOT_FOR_FREE, free === 'mixed' ? 'unsure' : standing));
        }
      }
    }
  }
  for (const { item, issue } of reviewed) if (!has(item, 'name')) addMissing(item, ['name'], issue);
  // What is said to be missing is not recommended beside it
  for (const item of graph.items) {
    const asked = new Set(item.missing.flatMap(({ names }) => names));
    item.recommended = item.recommended
      .map((one) => ({ ...one, fields: one.fields.filter((field) => !field.split('|').some((name) => asked.has(name))).map((field) => field.replaceAll('|', ' or ')) }))
      .filter(({ fields }) => fields.length > 0);
  }
}
