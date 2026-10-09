import catalogData from '../generated/catalog.json';
import { Catalog, type CatalogData } from './normalize';

let cached: Catalog | null = null;

/** The 32-product catalog generated from ../data/catalog.yaml. */
export function defaultCatalog(): Catalog {
  cached ??= new Catalog(catalogData as CatalogData);
  return cached;
}

/** Polish labels for COICOP food subgroups (English names come from catalog.yaml). */
export const COICOP_PL: Record<string, string> = {
  CP011: 'Żywność',
  CP0111: 'Pieczywo i produkty zbożowe',
  CP0112: 'Mięso',
  CP0113: 'Ryby i owoce morza',
  CP0114: 'Mleko, nabiał i jaja',
  CP0115: 'Oleje i tłuszcze',
  CP0116: 'Owoce i orzechy',
  CP0117: 'Warzywa',
  CP0118: 'Cukier i słodycze',
  CP0119: 'Inne produkty spożywcze',
  CP0121: 'Soki',
  CP0122: 'Kawa',
  CP0123: 'Herbata',
  CP0125: 'Woda',
};
