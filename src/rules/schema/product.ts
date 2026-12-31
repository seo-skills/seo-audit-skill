import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import type { CheerioAPI } from 'cheerio';
import { findItemsByType, getMissingFields, hasField, isFilled, isReference, resolveNode, type TypedItem } from './utils.js';
import { counted } from '../count.js';

const PRODUCT_TYPES = ['Product', 'ProductGroup'];
const RECOMMENDED = ['description', 'brand', 'sku', 'gtin', 'aggregateRating', 'review'];
// Google Search Central, "Product snippet": availability is recommended
const OFFER_REQUIRED = ['price', 'priceCurrency'];
const AGGREGATE_OFFER_REQUIRED = ['lowPrice', 'priceCurrency'];

// A product snippet needs one of these, and a merchant listing needs the offer
const RATED = ['review', 'aggregateRating'];

/** Properties whose Product is only named: the page about it carries the rest */
const NAMED_ONLY = new Set([
  'itemReviewed', 'itemOffered', 'isVariantOf', 'isRelatedTo', 'isSimilarTo', 'isAccessoryOrSparePartFor', 'isConsumableFor',
  'mentions', 'about', 'orderedItem', 'includesObject', 'typeOfGood',
  // The subscription or the series an article belongs to
  'isPartOf',
]);

/** The members of schema.org's ItemAvailability */
const AVAILABILITY = [
  'BackOrder', 'Discontinued', 'InStock', 'InStoreOnly', 'LimitedAvailability', 'MadeToOrder',
  'OnlineOnly', 'OutOfStock', 'PreOrder', 'PreSale', 'Reserved', 'SoldOut',
];

const isAggregateOffer = (offer: unknown): boolean =>
  typeof offer === 'object' && offer !== null && [(offer as Record<string, unknown>)['@type']].flat().includes('AggregateOffer');

/** A field of the product, or for a variant that leaves it out, of its ProductGroup */
function given(product: TypedItem, field: string): boolean {
  if (hasField(product, field)) return true;
  return product.within?.key === 'hasVariant' && hasField({ ...product, data: product.within.data }, field);
}

/** One kind of number, given under the name of its length; an ISBN is a GTIN too */
const GTINS = ['gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14', 'isbn'];

/**
 * The sku that several variants of a group carry, when one of them has no GTIN,
 * ISBN or MPN of its own either.
 * Google, "Product variant structured data": "Each variant must have a unique ID
 * in its corresponding structured data markup (for example, using the sku or gtin
 * properties)". A variant written twice is one.
 */
function sharedSku($: CheerioAPI, group: TypedItem): string | undefined {
  const variants: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const value of [group.data.hasVariant].flat()) {
    const variant = resolveNode($, value);
    if (!variant) continue;
    const { name, size, color, '@id': id } = variant;
    // Some shops name the size in the name alone ("Shoe - Brown / 39")
    const keys = [
      ...(isFilled(id) ? [`@id ${String(id)}`] : []),
      [name, size, color].some(isFilled) ? JSON.stringify([name, size, color]) : JSON.stringify(variant),
    ];
    if (!keys.some((key) => seen.has(key))) variants.push(variant);
    for (const key of keys) seen.add(key);
  }
  const text = (variant: Record<string, unknown>, field: string) => (isFilled(variant[field]) ? [String(variant[field]).trim()] : []);
  const skus = variants.map((variant) => text(variant, 'sku')[0]);
  const ids = variants.map((variant) => [
    // 0012345678905 and 012345678905 are one GTIN
    ...GTINS.flatMap((field) => text(variant, field)).map((gtin) => `gtin ${gtin.replace(/[\s-]/g, '').replace(/^0+/, '')}`),
    ...text(variant, 'mpn').map((mpn) => `mpn ${mpn}`),
  ]);
  const hasOwnId = (i: number) => ids[i]!.some((id) => ids.every((others, j) => j === i || !others.includes(id)));
  return skus.find((sku, i) => sku !== undefined && !hasOwnId(i) && skus.some((other, j) => j !== i && other === sku));
}

/**
 * Rule: Product Schema
 *
 * Checks Product markup for the fields shopping rich results need.
 * Google Search Central, "Product snippet": a name, and one of offers, review
 * and aggregateRating. "Merchant listing": offers and an image as well, so an
 * offer without an image is a warning; an AggregateOffer is for a product
 * snippet only, which needs no image. "Product variants": a ProductGroup
 * needs a name; its variants carry the rest, each with an ID of its own.
 */
export const structuredDataProductRule = defineRule({
  id: 'schema-product',
  name: 'Product Schema',
  description: 'Checks Product markup for the fields shopping rich results need',
  category: 'schema',
  weight: 12,
  run: (context: AuditContext) => {
    const found = findItemsByType(context, PRODUCT_TYPES);
    const products = found.filter((product) => !isReference(product) && !NAMED_ONLY.has(product.within?.key ?? ''));

    if (products.length === 0) {
      if (found.length > 0) {
        return pass('schema-product', 'Product markup only names products described elsewhere (nothing to check)', {
          found: false,
          named: found.length,
        });
      }
      return pass('schema-product', 'No Product schema found (not required)', {
        found: false,
      });
    }

    const issues: string[] = [];
    const warnings: string[] = [];
    const missingRecommended = new Set<string>();

    for (const product of products) {
      if (!given(product, 'name')) issues.push('Product missing: name');
      if (hasField(product, 'offers') && ![product.data.offers].flat().every(isAggregateOffer) && !given(product, 'image')) {
        warnings.push('no image, which a merchant listing needs');
      }

      const sku = product.type === 'ProductGroup' ? sharedSku(context.$, product) : undefined;
      if (sku !== undefined) warnings.push(`variants share one sku (“${sku}”), give each its own sku or gtin`);

      // Validate offers
      if (hasField(product, 'offers')) {
        const offers = product.data.offers;
        const offerList = Array.isArray(offers) ? offers : [offers];

        for (const offer of offerList) {
          if (typeof offer !== 'object' || offer === null) continue;
          const o = offer as Record<string, unknown>;

          // An AggregateOffer gives a range, and its offers carry the rest
          const required = isAggregateOffer(o) ? AGGREGATE_OFFER_REQUIRED : OFFER_REQUIRED;
          for (const field of required) {
            // A price of 0 is a price, and it may sit in priceSpecification
            if (o[field] === 0 || (field.startsWith('price') && o.priceSpecification)) continue;
            if (!o[field]) {
              issues.push(`Offer missing ${field}`);
            }
          }

          // Check valid availability values
          if (o.availability) {
            const avail = String(o.availability);
            const isValid = AVAILABILITY.some((v) => avail.includes(v));
            if (!isValid) {
              warnings.push('availability should use schema.org ItemAvailability values');
            }
          }
        }
      } else if (product.type === 'ProductGroup') {
        // Its variants are products of their own, checked beside it
      } else if (RATED.some((field) => given(product, field))) {
        missingRecommended.add('offers');
      } else {
        issues.push('Product missing offers, review or aggregateRating (one is required for rich results)');
      }

      for (const field of getMissingFields(product, RECOMMENDED)) missingRecommended.add(field);
    }

    if (issues.length > 0) {
      return fail('schema-product', issues.slice(0, 3).join('; '), {
        productCount: products.length,
        issues,
        warnings,
      });
    }

    if (warnings.length > 0) {
      return warn('schema-product', `Product schema: ${[...new Set(warnings)].join('; ')}`, {
        productCount: products.length,
        warnings,
      });
    }

    return pass('schema-product', `${counted(products.length, 'Product schema')} properly configured`, {
      productCount: products.length,
      // A subscription has no GTIN and a new product no reviews, so none of these is an error
      ...(missingRecommended.size > 0 && { missingRecommended: [...missingRecommended] }),
    });
  },
});
