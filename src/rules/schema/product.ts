import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { findItemsByType, getMissingFields, hasField } from './utils.js';
import { counted } from '../count.js';

const PRODUCT_TYPES = ['Product', 'ProductGroup'];
const REQUIRED = ['name', 'image'];
const RECOMMENDED = ['description', 'brand', 'sku', 'gtin', 'aggregateRating', 'review'];
// Google Search Central, "Product snippet": availability is recommended
const OFFER_REQUIRED = ['price', 'priceCurrency'];
const AGGREGATE_OFFER_REQUIRED = ['lowPrice', 'priceCurrency'];

/**
 * Rule: Product Schema
 *
 * Checks Product markup for the fields shopping rich results need.
 * Checks for required fields and proper offers structure.
 */
export const structuredDataProductRule = defineRule({
  id: 'schema-product',
  name: 'Product Schema',
  description: 'Checks Product markup for the fields shopping rich results need',
  category: 'schema',
  weight: 12,
  run: (context: AuditContext) => {
    const { $ } = context;
    const products = findItemsByType($, PRODUCT_TYPES);

    if (products.length === 0) {
      return pass('schema-product', 'No Product schema found (not required)', {
        found: false,
      });
    }

    const issues: string[] = [];
    const warnings: string[] = [];
    const missingRecommended = new Set<string>();

    for (const product of products) {
      const missing = getMissingFields(product, REQUIRED);
      if (missing.length > 0) {
        issues.push(`Product missing: ${missing.join(', ')}`);
      }

      // Validate offers
      if (hasField(product, 'offers')) {
        const offers = product.data.offers;
        const offerList = Array.isArray(offers) ? offers : [offers];

        for (const offer of offerList) {
          if (typeof offer !== 'object' || offer === null) continue;
          const o = offer as Record<string, unknown>;

          // An AggregateOffer gives a range, and its offers carry the rest
          const required = [o['@type']].flat().includes('AggregateOffer') ? AGGREGATE_OFFER_REQUIRED : OFFER_REQUIRED;
          for (const field of required) {
            // A price of 0 is a price, and it may sit in priceSpecification
            if (o[field] === 0 || (field.startsWith('price') && o.priceSpecification)) continue;
            if (!o[field]) {
              issues.push(`Offer missing ${field}`);
            }
          }

          // Check valid availability values
          if (o.availability) {
            const validAvailability = [
              'InStock', 'OutOfStock', 'PreOrder', 'BackOrder',
              'https://schema.org/InStock', 'https://schema.org/OutOfStock',
              'https://schema.org/PreOrder', 'https://schema.org/BackOrder',
            ];
            const avail = String(o.availability);
            const isValid = validAvailability.some((v) => avail.includes(v.replace('https://schema.org/', '')));
            if (!isValid) {
              warnings.push('availability should use schema.org ItemAvailability values');
            }
          }
        }
      } else {
        issues.push('Product missing offers (required for rich results)');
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
