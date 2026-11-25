/**
 * OpenStreetMap'dan joylarni import qilish (Overpass API orqali).
 *
 *   npm run import:osm -- --all                 # barcha 14 hudud
 *   npm run import:osm -- --region samarqand    # bitta hudud
 *   npm run import:osm -- --all --with-food     # restoran va kafelar ham
 *   npm run import:osm -- --all --dry-run       # bazaga yozmasdan, faqat statistika
 *   npm run import:osm -- --link-only           # faqat qo'lda kiritilgan joylarni OSM bilan bog'lash
 *
 * Import qilingan joylar `draft` holatida tushadi — moderator ko'rib chiqib `published` qiladi.
 * Import oxirida qo'lda kiritilgan joylar OSM obyektlariga bog'lanadi (koordinata tasdiqlanadi, dublikat arxivlanadi).
 * Ma'lumot litsenziyasi: ODbL. Saytda "© OpenStreetMap contributors" deb ko'rsatish shart.
 */
import { upsertPlace } from '../src/core/admin.js';
import { closePool } from '../src/core/db.js';
import { linkCuratedToOsm } from '../src/core/osm-link.js';
import type { SuitableFor } from '../src/core/types.js';

const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

// Hudud sluglari -> OSM'dagi ma'muriy chegara (admin_level=4) nomi, name:en bo'yicha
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
  if (t.historic && !['memorial', 'wayside_cross', 'boundary_stone', 'milestone'].includes(t.historic)) return 'tarixiy';
  if (t.tourism === 'hotel' || t.tourism === 'guest_house' || t.tourism === 'hostel') return 'mehmonxona';
  if (t.amenity === 'restaurant' || t.amenity === 'cafe') return 'restoran';
  if (t.leisure === 'park' || t.leisure === 'garden') return 'park';
  if (t.natural === 'waterfall' || t.natural === 'peak' || t.natural === 'cave_entrance' || t.tourism === 'viewpoint' ||
      t.leisure === 'nature_reserve' || t.boundary === 'national_park') return 'tabiat';
  if (t.leisure === 'resort' || t.tourism === 'camp_site' || t.tourism === 'chalet') return 'dam-olish';
  if (t.tourism === 'attraction') return 'diqqatga-sazovor';
  return null;
}

/** OSM teglaridan bizning teglar va "kimlar uchun" */
export function enrich(t: Record<string, string>, category: string): { tags: string[]; suitable_for: SuitableFor[] } {
  const tags = new Set<string>();
  const suit = new Set<SuitableFor>();
  if (t.natural === 'waterfall') tags.add('waterfall');
  if (t.natural === 'peak' || t.natural === 'cave_entrance') { tags.add('mountain'); tags.add('hiking'); }
  if (t.tourism === 'viewpoint') tags.add('view');
  if (t.leisure === 'water_park' || t.sport === 'swimming') { tags.add('water'); suit.add('kids'); }
  if (t.tourism === 'theme_park' || t.leisure === 'amusement_arcade') { tags.add('attractions'); suit.add('kids'); suit.add('friends'); }
  if (t.leisure === 'park' || t.leisure === 'garden') { tags.add('walk'); suit.add('family'); suit.add('elderly'); }
  if (t.playground === 'yes' || t.leisure === 'playground') suit.add('kids');
  if (t.tourism === 'zoo') { tags.add('animals'); suit.add('kids'); suit.add('family'); }
  if (category === 'tarixiy' || t.historic) tags.add('history');
  if (category === 'ziyoratgoh') { tags.add('pilgrimage'); suit.add('elderly'); }
  if (category === 'muzey') { tags.add('museum'); suit.add('family'); }
  if (t.cuisine) t.cuisine.split(';').forEach((c) => tags.add(c.trim().toLowerCase()));
  if (category === 'restoran') tags.add('food');
  return { tags: [...tags].slice(0, 15), suitable_for: [...suit] };
}

// Umumiy, joyni ajratib ko'rsatmaydigan nomlar — bunday obyektlar import qilinmaydi
const GENERIC = /^(masjid|masjidi|mosque|мечеть|park|парк|bog'?i?|сквер|garden|cafe|kafe|кафе|restoran|ресторан|hotel|mehmonxona|гостиница|qabriston|кладбище|monument|памятник|yodgorlik)$/i;

export function isGenericName(name: string): boolean {
  return GENERIC.test(name.trim().replace(/[ʻʼ`‘’]/g, "'"));
}

export function buildQuery(areaName: string, opts: { withFood?: boolean } = {}): string {
  const food = opts.withFood ? `nwr["amenity"~"^(restaurant|cafe)$"]["name"](area.a);` : '';
  return `[out:json][timeout:240];
area["name:en"="${areaName}"]["admin_level"="4"]->.a;
(
  nwr["tourism"~"^(museum|attraction|zoo|theme_park|viewpoint|hotel|guest_house|hostel|camp_site|chalet)$"]["name"](area.a);
  nwr["leisure"~"^(park|garden|water_park|resort|nature_reserve|amusement_arcade)$"]["name"](area.a);
  nwr["historic"]["name"](area.a);
  nwr["natural"~"^(waterfall|peak|cave_entrance)$"]["name"](area.a);
  nwr["boundary"="national_park"]["name"](area.a);
  ${food}
);
out center tags;`;
}

export function toPlace(el: OsmElement, region: string) {
  const t = el.tags ?? {};
  const category = mapCategory(t);
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const name = (t['name:uz'] ?? t.name)?.trim();
  if (!category || lat == null || lon == null || !name || name.length < 3 || isGenericName(name)) return null;
  // O'zbekiston chegarasidan tashqaridagi koordinatalar (xato teglar) — o'tkazib yuboriladi
  if (lat < 37 || lat > 46 || lon < 55 || lon > 74) return null;
  const addr = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', ') || null;
  const site = t.website ?? t['contact:website'];
  const { tags, suitable_for } = enrich(t, category);
  return {
    category,
    region,
    name_uz: name.slice(0, 200),
    name_ru: t['name:ru']?.slice(0, 200) ?? null,
    name_en: t['name:en']?.slice(0, 200) ?? null,
    address: addr,
    lat,
    lon,
    website: site && /^https?:\/\/\S+$/.test(site) ? site : null,
    phone: (t.phone ?? t['contact:phone'])?.slice(0, 50) ?? null,
    opening_hours: t.opening_hours?.slice(0, 300) ?? null,
    instagram: t['contact:instagram']?.slice(0, 100) ?? null,
    telegram: t['contact:telegram']?.slice(0, 100) ?? null,
    tags,
    suitable_for,
    status: 'draft' as const,
    coordinates_verified: true, // OSM koordinatasi xaritadan olingan
    source: 'osm',
    source_ref: `${el.type}/${el.id}`,
  };
}

async function fetchRegion(region: string, withFood: boolean): Promise<OsmElement[]> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'sayyoh-importer/0.2' },
      body: 'data=' + encodeURIComponent(buildQuery(REGION_AREAS[region], { withFood })),
    });
    if (res.ok) return ((await res.json()) as { elements: OsmElement[] }).elements;
    if (res.status === 429 || res.status >= 500) {
      console.warn(`  Overpass ${res.status}, ${attempt * 30} s kutamiz…`);
      await new Promise((r) => setTimeout(r, attempt * 30_000));
      continue;
    }
    throw new Error(`Overpass HTTP ${res.status}`);
  }
  throw new Error('Overpass javob bermadi');
}

async function importRegion(region: string, opts: { dry: boolean; withFood: boolean }) {
  console.log(`\n▶ ${region} (${REGION_AREAS[region]})`);
  const elements = await fetchRegion(region, opts.withFood);
  const places = elements.map((e) => toPlace(e, region)).filter((p): p is NonNullable<typeof p> => p !== null);
  const byCat = places.reduce<Record<string, number>>((a, p) => ((a[p.category] = (a[p.category] ?? 0) + 1), a), {});
  console.log(`  ${elements.length} element, mos keldi: ${places.length}`, byCat);
  if (opts.dry) return places.length;
  let ok = 0;
  for (const p of places) {
    try {
      await upsertPlace(p);
      ok++;
    } catch (e) {
      console.warn('  o‘tkazib yuborildi:', p.name_uz, (e as Error).message);
    }
  }
  console.log(`  ✓ ${ok} ta joy yozildi (draft)`);
  return ok;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const dry = args.includes('--dry-run');
  const withFood = args.includes('--with-food');

  if (!args.includes('--link-only')) {
    const regions = args.includes('--all') ? Object.keys(REGION_AREAS) : [arg('--region')].filter(Boolean) as string[];
    if (!regions.length || regions.some((r) => !REGION_AREAS[r])) {
      console.error(`--all yoki --region <hudud> kerak. Hududlar: ${Object.keys(REGION_AREAS).join(', ')}`);
      process.exit(1);
    }
    let total = 0;
    for (const [i, r] of regions.entries()) {
      total += await importRegion(r, { dry, withFood });
      // Overpass foydalanish qoidasi: so'rovlar orasida tanaffus
      if (i < regions.length - 1) await new Promise((res) => setTimeout(res, 10_000));
    }
    console.log(`\nJami: ${total}`);
  }
  if (!dry) {
    const r = await linkCuratedToOsm();
    console.log(`Bog'lash: ${r.linked} ta qo'lda kiritilgan joy OSM'ga bog'landi, ${r.coordinatesUpdated} tasining koordinatasi yangilandi`);
  }
}

if (process.argv[1]?.endsWith('import-osm.ts')) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(closePool);
}
