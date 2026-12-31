/**
 * Hold a page's structured data to what Google Search documents for its rich
 * results: the fields each result needs, and nothing the documentation does
 * not say.
 *
 * Which items stand for a result is documented for some places only: the top
 * level of a page, its `mainEntity`, and the properties a feature's own page
 * names (`offers`, `review`, `video`). For an item held by any other property
 * Google does not say whether it is read as a result, so what is missing
 * there is a note that says just that.
 */
import { GOOGLE_FEATURES, RATED_TYPES, RETIRED, REVIEW_SNIPPET, SITE_NAME, type GoogleFeature } from './google-features.js';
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
const DOCUMENTED = new Set(['mainEntity', 'itemListElement', ...GOOGLE_FEATURES.flatMap(({ heldBy = [], partOf }) => [...heldBy, ...(partOf?.properties ?? [])])]);
/** An item with nothing else is a pointer to one, not a description */
const POINTER = new Set(['name', 'url', 'sameAs', 'logo', 'image']);

const NOT_SAID = 'Google does not say whether it reads an item in this place as a result of its own';

const isText = (value: SchemaValue): value is Extract<SchemaValue, { kind: 'text' }> => value.kind === 'text';
const isEmpty = (value: SchemaValue): boolean => isText(value) && String(value.text).trim() === '';

/** The items of a page and how they point at each other */
class Graph {
  private readonly byId = new Map<string, SchemaItem[]>();
  private readonly holders = new Map<SchemaItem, Holder[]>();
  /** Properties written under `@reverse`, which few pages use */
  private readonly turned: Array<{ item: SchemaItem; field: SchemaField }> = [];
  readonly items: SchemaItem[] = [];

  constructor(readonly top: readonly SchemaItem[]) {
    for (const item of top) for (const one of itemsIn(item)) this.items.push(one);
    for (const item of this.items) if (item.id) this.byId.set(item.id, [...(this.byId.get(item.id) ?? []), item]);
    for (const item of this.items) {
      for (const field of item.fields) {
        if (!field.term) continue;
        if (field.reversed) this.turned.push({ item, field });
        for (const value of field.values) {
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
    const own = this.same(item).flatMap(({ fields }) => fields.filter((field) => field.term === term && field.suffix === suffix && !field.reversed).flatMap(({ values }) => values));
    // Written the other way round, under `@reverse` of the thing it points at
    const turned = this.turned.flatMap(({ item: other, field }) =>
      field.term === term && field.values.some((value) => this.targets(value).includes(item)) ? [{ kind: 'item' as const, item: other }] : []
    );
    return [...own, ...turned].filter((value) => !isEmpty(value));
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
  /** A site name is asked of the homepage alone */
  isHomepage: boolean;
}

/** Adds what is missing to the items themselves */
export function checkGoogle(entries: readonly SchemaEntry[], { vocabulary, isHomepage }: GoogleCheck): void {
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

  /** How a feature reads an item, or null when it does not */
  const readAs = (feature: GoogleFeature, item: SchemaItem): Standing | null => {
    if (!isOf(item, feature.types, feature.subtypes ?? false)) return null;
    if (feature.onlyWith && !feature.onlyWith.some((name) => graph.has(item, name))) return null;
    const standing = standingOf(item);
    if (standing === 'named') return null;
    const { partOf, heldBy = [] } = feature;
    const places = graph.heldBy(item);
    if (partOf) return places.some(({ item: holder, property }) => partOf.properties.includes(property) && isOf(holder, partOf.types)) ? standing : null;
    if (standing === 'result' && !graph.same(item).some((one) => top.has(one)) && !places.some(({ property }) => property === 'mainEntity' || heldBy.includes(property))) return 'unsure';
    return standing;
  };

  /** What a variant leaves out, its group says for all of them ("Product variants") */
  const groupsOf = (item: SchemaItem): SchemaItem[] => [
    ...graph.heldBy(item).flatMap(({ item: holder, property }) => (property === 'hasVariant' ? [holder] : [])),
    ...graph.values(item, 'isVariantOf').flatMap((value) => graph.targets(value)),
  ];
  const has = (item: SchemaItem, names: string): boolean =>
    names.split('|').some((name) => graph.has(item, name)) || (isOf(item, ['Product']) && groupsOf(item).some((group) => names.split('|').some((name) => graph.has(group, name))));

  const requiredIssue = (feature: GoogleFeature, names: readonly string[], standing: Standing, scored: boolean): SchemaIssue => {
    const asks = `Google ${names.length > 1 ? 'needs one of these' : 'requires it'} for the "${feature.name}" result`;
    return {
      source: 'google',
      level: standing === 'unsure' ? 'note' : feature.isExtra ? 'warning' : 'error',
      code: 'missing',
      message: standing === 'unsure' ? `${asks}. ${NOT_SAID}` : asks,
      feature: feature.name,
      url: feature.url,
      ...(scored && feature.scoredBy && { scoredBy: feature.scoredBy.rule }),
    };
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

  const checkFeature = (feature: GoogleFeature, item: SchemaItem, standing: Standing): void => {
    for (const field of feature.required) {
      if (has(item, field)) continue;
      if (field === 'location.address' && isOnlineOnly(item)) {
        const issue: SchemaIssue = { ...wrongValue(feature, 'Google shows no event that is online only', standing), code: 'not-supported' };
        fieldNamed(item, 'location')?.issues.push(issue);
        continue;
      }
      const { scoredBy } = feature;
      const scored = scoredBy !== undefined && scoredBy.fields.includes(field) && (!scoredBy.format || scoredBy.format === item.format);
      const names = field.split('|');
      const issue = requiredIssue(feature, names, standing, scored);
      const [holder, ...rest] = names[0]!.split('.');
      const isInside = rest.length > 0 && names.every((name) => name.startsWith(`${holder}.`));
      if (!isInside) {
        addMissing(item, names, issue);
        continue;
      }
      // Said where the field belongs; with no such item there, its own absence says it
      for (const value of graph.values(item, holder!)) {
        for (const target of graph.targets(value)) addMissing(target, names.map((name) => name.slice(holder!.length + 1)), issue);
      }
    }
    if (standing !== 'result') return;
    // Already said as missing: one of a group that Google requires one of
    const asked = feature.required.filter((field) => !has(item, field)).flatMap((field) => field.split('|'));
    const fields = feature.recommended.filter((field) => {
      if (asked.includes(field)) return false;
      const [holder, ...rest] = field.split('.');
      return !has(item, field) && (rest.length === 0 || (field.split('|').length === 1 && graph.values(item, holder!).length > 0));
    });
    if (fields.length > 0) item.recommended.push({ feature: feature.name, url: feature.url, fields: fields.map((field) => field.replaceAll('|', ' or ')) });
  };

  const fieldNamed = (item: SchemaItem, name: string): SchemaField | undefined => item.fields.find(({ term, suffix }) => term === name && !suffix);
  const wrongValue = (feature: Pick<GoogleFeature, 'name' | 'url'>, message: string, standing: Standing, scoredBy?: string): SchemaIssue => ({
    source: 'google', level: standing === 'unsure' ? 'note' : 'warning', code: 'wrong-value', message, feature: feature.name, url: feature.url, ...(scoredBy && { scoredBy }),
  });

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
    if (typed.length === 0 || typed.length < about.length || typed.some((one) => isOf(one, RATED_TYPES))) return;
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
      if (standing === 'unsure' && item.fields.every(({ term }) => term && POINTER.has(term))) continue;
      checkFeature(feature, item, standing);
      if (feature.types.includes('BreadcrumbList')) checkBreadcrumb(feature, item, standing);
      if (feature === REVIEW_SNIPPET || feature.types.includes('AggregateRating')) checkReviewed(feature, item, standing);
      if (feature.types.includes('MerchantReturnPolicy') && graph.values(item, 'returnPolicyCategory').some((value) => isText(value) && /MerchantReturnFiniteReturnWindow$/.test(String(value.text))) && !has(item, 'merchantReturnDays')) {
        addMissing(item, ['merchantReturnDays'], requiredIssue(feature, ['merchantReturnDays'], standing, false));
      }
      if (feature.types.includes('Offer') && feature.isExtra) {
        const field = fieldNamed(item, 'priceCurrency');
        if (field?.values.some((value) => isText(value) && !isEmpty(value) && !/^[a-z]{3}$/i.test(String(value.text).trim()))) {
          field.issues.push(wrongValue(feature, 'Google asks for the three letters of ISO 4217 (USD)', standing));
        }
      }
    }
  }
}
