import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { findItemsByType, getMissingFields, hasField, isReference, type TypedItem } from './utils.js';
import { agree, every } from '../count.js';

/**
 * LocalBusiness and its schema.org subtypes. Google asks sites to use the most
 * specific one, so a list of a few would miss most real markup.
 */
export const LOCAL_TYPES = [
  'LocalBusiness', 'AnimalShelter', 'ArchiveOrganization', 'ChildCare', 'DryCleaningOrLaundry', 'EmploymentAgency',
  'InternetCafe', 'Library', 'RadioStation', 'RealEstateAgent', 'RecyclingCenter', 'SelfStorage', 'ShoppingCenter',
  'TelevisionStation', 'TouristInformationCenter', 'TravelAgency',
  // AutomotiveBusiness
  'AutomotiveBusiness', 'AutoBodyShop', 'AutoDealer', 'AutoPartsStore', 'AutoRental', 'AutoRepair', 'AutoWash',
  'GasStation', 'MotorcycleDealer', 'MotorcycleRepair',
  // EntertainmentBusiness
  'EntertainmentBusiness', 'AdultEntertainment', 'AmusementPark', 'ArtGallery', 'Casino', 'ComedyClub', 'MovieTheater', 'NightClub',
  // FinancialService
  'FinancialService', 'AccountingService', 'AutomatedTeller', 'BankOrCreditUnion', 'InsuranceAgency',
  // FoodEstablishment
  'FoodEstablishment', 'Bakery', 'BarOrPub', 'Brewery', 'CafeOrCoffeeShop', 'Distillery', 'FastFoodRestaurant',
  'IceCreamShop', 'Restaurant', 'Winery',
  // HealthAndBeautyBusiness
  'HealthAndBeautyBusiness', 'BeautySalon', 'DaySpa', 'HairSalon', 'HealthClub', 'NailSalon', 'TattooParlor',
  // HomeAndConstructionBusiness
  'HomeAndConstructionBusiness', 'Electrician', 'GeneralContractor', 'HVACBusiness', 'HousePainter', 'Locksmith',
  'MovingCompany', 'Plumber', 'RoofingContractor',
  // LegalService
  'LegalService', 'Attorney', 'Notary',
  // LodgingBusiness
  'LodgingBusiness', 'BedAndBreakfast', 'Campground', 'Hostel', 'Hotel', 'Motel', 'Resort', 'SkiResort', 'VacationRental',
  // MedicalBusiness
  'MedicalBusiness', 'CommunityHealth', 'Dentist', 'MedicalClinic', 'Optician', 'Pharmacy', 'Physician',
  // SportsActivityLocation
  'SportsActivityLocation', 'BowlingAlley', 'ExerciseGym', 'GolfCourse', 'PublicSwimmingPool', 'SportsClub',
  'StadiumOrArena', 'TennisComplex',
  // Store
  'Store', 'BikeStore', 'BookStore', 'ClothingStore', 'ComputerStore', 'ConvenienceStore', 'DepartmentStore',
  'ElectronicsStore', 'Florist', 'FurnitureStore', 'GardenStore', 'GroceryStore', 'HardwareStore', 'HobbyShop',
  'HomeGoodsStore', 'JewelryStore', 'LiquorStore', 'MensClothingStore', 'MobilePhoneStore', 'MovieRentalStore',
  'MusicStore', 'OfficeEquipmentStore', 'OutletStore', 'PawnShop', 'PetStore', 'ShoeStore', 'SportingGoodsStore',
  'TireShop', 'ToyStore', 'WholesaleStore',
];
/** Properties through which a page describes a business, not only names it */
const DESCRIBED_BY = new Set(['mainEntity', 'about', 'department', 'subOrganization', 'hasPart', 'itemListElement', 'item']);

/** An offer's seller or an article's publisher: named in passing, so no address is owed */
function isOnlyNamed(business: TypedItem): boolean {
  return business.within !== undefined && !DESCRIBED_BY.has(business.within.key) && !hasField(business, 'address');
}

const REQUIRED = ['name', 'address'];
const RECOMMENDED = [
  'telephone',
  'openingHoursSpecification',
  'geo',
  'priceRange',
  'image',
  'url',
];

/**
 * Rule: Validate LocalBusiness schema structured data
 *
 * Checks for proper implementation of LocalBusiness-type schemas including:
 * - Required fields: name, address
 * - Recommended fields: telephone, openingHoursSpecification (or the older
 *   openingHours), geo, priceRange, image, url
 * - Address format: should be PostalAddress object with streetAddress, addressLocality
 * - Geo format: should have latitude and longitude
 */
export const structuredDataLocalBusinessRule = defineRule({
  id: 'schema-local-business',
  name: 'LocalBusiness Schema',
  description:
    'Validates LocalBusiness, Restaurant, Store, and other local business schemas for required and recommended fields',
  category: 'schema',
  weight: 10,
  run: async (context: AuditContext) => {
    // A node with two of these types is one business
    const seen = new Set<unknown>();
    const businesses = findItemsByType(context, LOCAL_TYPES).filter(
      (business) => !isReference(business) && !isOnlyNamed(business) && !seen.has(business.data) && seen.add(business.data)
    );

    if (businesses.length === 0) {
      return pass(
        'schema-local-business',
        'No LocalBusiness schema found (not required)',
        { businessesFound: 0 }
      );
    }

    const issues: string[] = [];
    const warnings: string[] = [];

    for (const business of businesses) {
      const businessType = business.type;

      // Check required fields
      const missingRequired = getMissingFields(business, REQUIRED);
      if (missingRequired.length > 0) {
        issues.push(
          `${businessType}: missing required fields: ${missingRequired.join(', ')}`
        );
      }

      // Validate address format if present
      if (hasField(business, 'address')) {
        const address = business.data.address;
        if (typeof address === 'string') {
          warnings.push(
            `${businessType}: address should be PostalAddress object, not string`
          );
        } else if (address && typeof address === 'object') {
          const addressObj = address as Record<string, unknown>;
          const missingAddressFields: string[] = [];
          if (!addressObj.streetAddress) {
            missingAddressFields.push('streetAddress');
          }
          if (!addressObj.addressLocality) {
            missingAddressFields.push('addressLocality');
          }
          if (missingAddressFields.length > 0) {
            warnings.push(
              `${businessType}: address missing fields: ${missingAddressFields.join(', ')}`
            );
          }
        }
      }

      // Validate geo format if present
      if (hasField(business, 'geo')) {
        const geo = business.data.geo;
        if (geo && typeof geo === 'object') {
          const geoObj = geo as Record<string, unknown>;
          const missingGeoFields: string[] = [];
          if (geoObj.latitude === undefined || geoObj.latitude === null) {
            missingGeoFields.push('latitude');
          }
          if (geoObj.longitude === undefined || geoObj.longitude === null) {
            missingGeoFields.push('longitude');
          }
          if (missingGeoFields.length > 0) {
            warnings.push(
              `${businessType}: geo missing fields: ${missingGeoFields.join(', ')}`
            );
          }
        }
      }

      // Check recommended fields
      const missingRecommended = getMissingFields(business, RECOMMENDED).filter(
        (field) => field !== 'openingHoursSpecification' || !hasField(business, 'openingHours')
      );
      if (missingRecommended.length > 0) {
        warnings.push(
          `${businessType}: missing recommended fields: ${missingRecommended.join(', ')}`
        );
      }
    }

    if (issues.length > 0) {
      return fail(
        'schema-local-business',
        `LocalBusiness schema validation failed: ${issues.join('; ')}`,
        {
          businessesFound: businesses.length,
          issues,
          warnings,
        }
      );
    }

    if (warnings.length > 0) {
      return warn(
        'schema-local-business',
        `LocalBusiness schema has warnings: ${warnings.join('; ')}`,
        {
          businessesFound: businesses.length,
          warnings,
        }
      );
    }

    return pass(
      'schema-local-business',
      `${every(businesses.length, 'LocalBusiness schema')} ${agree(businesses.length, 'has', 'have')} required fields`,
      {
        businessesFound: businesses.length,
        businessTypes: businesses.map((b) => b.type),
      }
    );
  },
});
