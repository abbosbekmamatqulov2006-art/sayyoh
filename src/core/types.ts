export type Lang = 'uz' | 'ru' | 'en';

export const SUITABLE_FOR = ['family', 'kids', 'couples', 'friends', 'solo', 'elderly'] as const;
export type SuitableFor = (typeof SUITABLE_FOR)[number];

export interface PlaceFilters {
  q?: string;
  category?: string[];       // kategoriya sluglari
  /** Bu kategoriyalar chiqarib tashlanadi (masalan, umumiy so'rovda restoran va mehmonxonalar) */
  excludeCategory?: string[];
  /** Chiqish nuqtasidan maksimal masofa (tartib o'zgarmaydi, faqat filtr) */
  fromLat?: number;
  fromLon?: number;
  maxKm?: number;
  region?: string[];         // hudud sluglari
  district?: string[];       // tuman sluglari
  districtId?: number[];
  tags?: string[];
  suitableFor?: SuitableFor[];
  maxPrice?: number;         // so'm, kishi boshiga
  freeOnly?: boolean;
  lat?: number;
  lon?: number;
  radiusKm?: number;
  limit?: number;
  offset?: number;
}

export interface NavLinks {
  google: string;
  yandex: string;
  twoGis: string;
}

export interface PlaceDto {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  category: { slug: string; name: string; icon: string | null };
  region: { slug: string; name: string };
  district: { slug: string; name: string } | null;
  locationPrecision: 'exact' | 'district';
  rooms: number | null;
  beds: number | null;
  stars: number | null;
  address: string | null;
  lat: number;
  lon: number;
  phone: string | null;
  website: string | null;
  telegram: string | null;
  instagram: string | null;
  price: { min: number | null; max: number | null; note: string | null };
  openingHours: string | null;
  tags: string[];
  suitableFor: string[];
  isFeatured: boolean;
  coordinatesVerified: boolean;
  /** 0–100: rasm, tavsif, telefon, meros maqomi va h.k. asosida */
  quality: number;
  distanceKm: number | null;
  photos: { url: string; author: string | null; license: string | null }[];
  nav: NavLinks;
}
