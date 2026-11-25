/**
 * OpenStreetMap'dan joylarni import qilish (Overpass API orqali).
 *
 * Ishlatish:
 *   npm run import:osm -- --region toshkent-sh
 *   npm run import:osm -- --region samarqand --dry-run
 *
 * Import qilingan joylar `draft` holatida tushadi — moderator ko'rib chiqib `published` qiladi.
 * Ma'lumot litsenziyasi: ODbL. Saytda "© OpenStreetMap contributors" deb ko'rsatish shart.
 */
import { upsertPlace } from '../src/core/admin.js';
import { closePool } from '../src/core/db.js';

const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

// Hudud sluglari -> OSM ma'muriy chegara nomi (name:en, admin_level=4)
export const REGION_AREAS: Record<string, string> = {
  'toshkent-sh': 'Tashkent',
  'toshkent-v': 'Tashkent Region',
  samarqand: 'Samarqand Region',
  buxoro: 'Bukhara Region',
  xorazm: 'Xorazm Region',
  qoraqalpogiston: 'Karakalpakstan',
  andijon: 'Andijan Region',
  fargona: 'Fergana Region',
  namangan: 'Namangan Region',
  qashqadaryo: 'Qashqadaryo Region',
  surxondaryo: 'Surxondaryo Region',
  jizzax: 'Jizzakh Region',
  sirdaryo: 'Sirdaryo Region',
  navoiy: 'Navoiy Region',
};

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** OSM teglarini bizning kategoriyaga moslash. null — kerak emas. */
export function mapCategory(t: Record<string, string>): string | null {
  if (t.tourism === 'zoo') return 'zoo';
  if (t.tourism === 'theme_park' || t.leisure === 'water_park' || t.leisure === 'amusement_arcade') return 'kongilochar';
  if (t.tourism === 'museum') return 'muzey';
  if (t.amenity === 'place_of_worship' && (t.historic || t.tourism || t.heritage)) return 'ziyoratgoh';
  if (t.historic === 'tomb' || t.historic === 'mausoleum' || t.building === 'mausoleum') return 'ziyoratgoh';
  if (t.historic && t.historic !== 'memorial' && t.historic !== 'wayside_cross') return 'tarixiy';
  if (t.tourism === 'hotel' || t.tourism === 'guest_house' || t.tourism === 'hostel') return 'mehmonxona';
  if (t.amenity === 'restaurant' || t.amenity === 'cafe') return 'restoran';
  if (t.leisure === 'park' || t.leisure === 'garden') return 'park';
  if (t.natural === 'waterfall' || t.natural === 'peak' || t.tourism === 'viewpoint' || t.leisure === 'nature_reserve' || t.boundary === 'national_park') return 'tabiat';
  if (t.leisure === 'resort' || t.tourism === 'camp_site' || t.tourism === 'chalet') return 'dam-olish';
  if (t.tourism === 'attraction') return 'diqqatga-sazovor';
  return null;
}

export function buildQuery(areaName: string, opts: { withFood?: boolean } = {}): string {
  const food = opts.withFood ? `nwr["amenity"~"^(restaurant|cafe)$"]["name"](area.a);` : '';
  return `[out:json][timeout:180];
area["name:en"="${areaName}"]["admin_level"="4"]->.a;
(
  nwr["tourism"~"^(museum|attraction|zoo|theme_park|viewpoint|hotel|guest_house|hostel|camp_site|chalet)$"]["name"](area.a);
  nwr["leisure"~"^(park|garden|water_park|resort|nature_reserve)$"]["name"](area.a);
  nwr["historic"]["name"](area.a);
  nwr["natural"~"^(waterfall|peak)$"]["name"](area.a);
  ${food}
);
out center tags;`;
}

export function toPlace(el: OsmElement, region: string) {
  const t = el.tags ?? {};
  const category = mapCategory(t);
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const name = t['name:uz'] ?? t.name;
  if (!category || lat == null || lon == null || !name) return null;
  const addr = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', ') || null;
  return {
    category,
    region,
    name_uz: name,
    name_ru: t['name:ru'] ?? null,
    name_en: t['name:en'] ?? null,
    address: addr,
    lat,
    lon,
    website: /^https?:\/\//.test(t.website ?? t['contact:website'] ?? '') ? (t.website ?? t['contact:website']) : null,
    phone: t.phone ?? t['contact:phone'] ?? null,
    opening_hours: t.opening_hours ?? null,
    tags: [],
    suitable_for: [],
    status: 'draft' as const,
    coordinates_verified: true, // OSM koordinatasi xaritadan olingan
    source: 'osm',
    source_ref: `${el.type}/${el.id}`,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const region = args[args.indexOf('--region') + 1];
  const dry = args.includes('--dry-run');
  const withFood = args.includes('--with-food');
  if (!region || !REGION_AREAS[region]) {
    console.error(`--region kerak. Variantlar: ${Object.keys(REGION_AREAS).join(', ')}`);
    process.exit(1);
  }
  console.log(`Overpass so'rovi: ${REGION_AREAS[region]}…`);
  const res = await fetch(OVERPASS, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'sayyoh-importer/0.1' },
    body: 'data=' + encodeURIComponent(buildQuery(REGION_AREAS[region], { withFood })),
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  const { elements } = (await res.json()) as { elements: OsmElement[] };
  const places = elements.map((e) => toPlace(e, region)).filter((p): p is NonNullable<typeof p> => p !== null);
  const byCat = places.reduce<Record<string, number>>((a, p) => ((a[p.category] = (a[p.category] ?? 0) + 1), a), {});
  console.log(`Topildi: ${elements.length} element, mos keldi: ${places.length}`, byCat);
  if (dry) return;
  let ok = 0;
  for (const p of places) {
    try {
      await upsertPlace(p);
      ok++;
    } catch (e) {
      console.warn('o‘tkazib yuborildi:', p.name_uz, (e as Error).message);
    }
  }
  console.log(`✓ ${ok} ta joy bazaga yozildi (draft holatida)`);
}

if (process.argv[1]?.endsWith('import-osm.ts')) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(closePool);
}
