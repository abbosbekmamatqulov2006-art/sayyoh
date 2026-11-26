/**
 * OpenStreetMap'dan joylarni import qilish (Overpass API orqali).
 *
 *   npm run import:osm -- --all                 # barcha 14 hudud
 *   npm run import:osm -- --region samarqand    # bitta hudud
 *   npm run import:osm -- --all --with-food     # restoran va kafelar ham
 *   npm run import:osm -- --all --dry-run       # bazaga yozmasdan, faqat statistika
 *   npm run import:osm -- --from-dir ~/Downloads  # brauzerda yuklangan sayyoh_osm_*.json fayllaridan
 *   npm run import:osm -- --link-only           # faqat qo'lda kiritilgan joylarni OSM bilan bog'lash
 *
 * Import qilingan joylar `draft` holatida tushadi — moderator ko'rib chiqib `published` qiladi.
 * Import oxirida qo'lda kiritilgan joylar OSM obyektlariga bog'lanadi (koordinata tasdiqlanadi, dublikat arxivlanadi).
 * Ma'lumot litsenziyasi: ODbL. Saytda "© OpenStreetMap contributors" deb ko'rsatish shart.
 */
import { upsertPlace } from '../src/core/admin.js';
import { looksLikeDistrict, recomputeDistrictCenters, upsertDistrict } from '../src/core/districts.js';
import { assembleRings, locate, makeShape, type Pt } from '../src/core/geo.js';
import fs from 'node:fs';
import path from 'node:path';
import { closePool, query } from '../src/core/db.js';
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
  qoraqalpogiston: 'Republic of Karakalpakstan',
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
  // Oddiy mahalla masjidlari emas — faqat tarixiy/meros/turistik belgisi borlari
  // (oddiylari 'local' tegi bilan keladi va faqat joy kam tumanlarda e'lon qilinadi — publish-open.ts)
  if (t.amenity === 'place_of_worship') return 'ziyoratgoh';
  if (t.historic === 'tomb' || t.historic === 'mausoleum' || t.building === 'mausoleum') return 'ziyoratgoh';
  if (t.historic === 'memorial' || t.historic === 'monument') return 'diqqatga-sazovor';
  if (t.historic && !['wayside_cross', 'boundary_stone', 'milestone'].includes(t.historic)) return 'tarixiy';
  if (t.tourism === 'hostel') return 'hostel';
  if (t.tourism === 'guest_house') return 'mehmon-uyi';
  if (t.tourism === 'hotel' || t.tourism === 'motel' || t.tourism === 'apartment') return 'mehmonxona';
  if (t.amenity === 'restaurant' || t.amenity === 'cafe') return 'restoran';
  if (t.leisure === 'park' || t.leisure === 'garden') return 'park';
  if (t.natural === 'waterfall' || t.natural === 'peak' || t.natural === 'cave_entrance' || t.natural === 'spring' ||
      t.natural === 'beach' || t.tourism === 'viewpoint' ||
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
  if (t.natural === 'spring' || t.natural === 'beach') tags.add('water');
  if (t.stars && /^[1-5]$/.test(t.stars)) tags.add(`${t.stars}-star`);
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
  const food = opts.withFood ? `nwr["amenity"~"^(restaurant|cafe)$"]["name"](area.r);` : '';
  // 1) hududdagi tumanlar chegarasi (geometriya bilan), 2) hududdagi obyektlar.
  // Qaysi tumanga tegishliligi bizning tomonda hisoblanadi — server uchun yengil so'rov.
  return `[out:json][timeout:600];
area["name:en"="${areaName}"]["admin_level"~"^[34]$"]->.r;
rel(area.r)["boundary"="administrative"]["admin_level"="6"];
out geom;
( nwr["tourism"~"^(museum|attraction|zoo|theme_park|viewpoint|hotel|guest_house|hostel|motel|camp_site|chalet|apartment)$"]["name"](area.r);
  nwr["leisure"~"^(park|garden|water_park|resort|nature_reserve|amusement_arcade)$"]["name"](area.r);
  nwr["historic"]["name"](area.r);
  nwr["amenity"="place_of_worship"]["name"](area.r);
  nwr["natural"~"^(waterfall|peak|cave_entrance|spring|beach)$"]["name"](area.r);
  nwr["boundary"="national_park"]["name"](area.r);
  ${food} );
out center tags;`;
}

type Member = { type: string; role?: string; geometry?: { lat: number; lon: number }[] };
export interface OsmDump { elements: (Omit<OsmElement, 'type'> & { type: OsmElement['type'] | 'area'; members?: Member[] })[] }

/** Overpass javobini (jonli yoki faylдан) bazaga yozish: tumanlar + joylar */
export async function processRegionDump(region: string, dump: OsmDump, opts: { dry?: boolean } = {}) {
  // v3 format: tuman chegaralari geometriya bilan keladi
  const relShapes = dump.elements
    .filter((e) => e.type === 'relation' && e.tags?.admin_level === '6' && e.members && looksLikeDistrict(e.tags))
    .map((e) => makeShape({ id: e.id, tags: e.tags! }, assembleRings(
      e.members!.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry)
        .map((m) => m.geometry!.map((g) => [g.lon, g.lat] as Pt)))))
    .filter((sh) => sh.rings.length);
  const relDistrict = new Map<number, number | null>();
  const areaTags = new Map<number, Record<string, string>>();
  const areaToDistrict = new Map<number, number | null>();
  const seen = new Set<string>();
  let currentArea: number | null = null;
  let ok = 0, skipped = 0;
  const byCat: Record<string, number> = {};
  for (const el of dump.elements) {
    if (el.type === 'relation' && el.tags?.admin_level === '6' && !el.center) {
      if (!el.members) areaTags.set(3600000000 + el.id, el.tags);
      continue;
    }
    if (el.type === 'area') {
      currentArea = el.id;
      continue;
    }
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = toPlace(el as OsmElement, region);
    if (!p) { skipped++; continue; }
    byCat[p.category] = (byCat[p.category] ?? 0) + 1;
    if (opts.dry) { ok++; continue; }
    // Tuman faqat ichida obyekt bo'lsa yaratiladi (qo'shni hududning tumanlari tashlab ketiladi)
    let districtId: number | null = null;
    if (relShapes.length) {
      const sh = locate([p.lon, p.lat], relShapes);
      if (sh) {
        if (!relDistrict.has(sh.data.id)) relDistrict.set(sh.data.id, await upsertDistrict(region, `relation/${sh.data.id}`, sh.data.tags));
        districtId = relDistrict.get(sh.data.id) ?? null;
      }
    } else if (currentArea != null && areaTags.has(currentArea)) {
      if (!areaToDistrict.has(currentArea)) {
        areaToDistrict.set(currentArea, await upsertDistrict(region, `relation/${currentArea - 3600000000}`, areaTags.get(currentArea)!));
      }
      districtId = areaToDistrict.get(currentArea) ?? null;
    }
    try {
      await upsertPlace({ ...p, district_id: districtId });
      ok++;
    } catch (e) {
      skipped++;
    }
  }
  if (!opts.dry) {
    // Chegaralarni saqlaymiz: keyin boshqa manbalardan kelgan joylar ham koordinata bo'yicha tumanga tushadi
    for (const sh of relShapes) {
      const id = relDistrict.get(sh.data.id);
      if (!id) continue;
      const rings = sh.rings.map((r) => r.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]));
      await query(`UPDATE districts SET geom = $2 WHERE id = $1`, [id, JSON.stringify(rings)]);
    }
  }
  return { ok, skipped, byCat, districts: [...areaToDistrict.values(), ...relDistrict.values()].filter(Boolean).length };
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
  // Mahalla masjidlari va oddiy yodgorlik lavhalari: turistik ahamiyati kamroq — 'local' belgisi bilan
  const isLocal = (t.amenity === 'place_of_worship' && !(t.historic || t.tourism || t.heritage || t.wikidata || t.wikipedia)) ||
    (t.historic === 'memorial' && !(t.tourism || t.heritage || t.wikidata || t.wikipedia));
  if (isLocal) tags.push('local');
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

async function fetchRegion(region: string, withFood: boolean): Promise<OsmDump> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'sayyoh-importer/0.2' },
      body: 'data=' + encodeURIComponent(buildQuery(REGION_AREAS[region], { withFood })),
    });
    if (res.ok) return (await res.json()) as OsmDump;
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
  const dump = await fetchRegion(region, opts.withFood);
  const r = await processRegionDump(region, dump, { dry: opts.dry });
  console.log(`  ✓ ${r.ok} ta joy, ${r.districts} tuman`, r.byCat);
  return r.ok;
}

/** Brauzer orqali yuklab olingan sayyoh_osm_<hudud>.json fayllaridan import */
async function importFromDir(dir: string, dry: boolean) {
  let total = 0;
  const files = fs.readdirSync(dir).filter((x) => /^sayyoh_osm(v[23])?_[a-z-]+\.json$/.test(x));
  // Bir hudud uchun yangi (v2) fayl bo'lsa, eskisi o'tkazib yuboriladi
  const latest = new Map<string, string>();
  for (const f of files.sort()) latest.set(f.replace(/^sayyoh_osm(v[23])?_/, '').replace(/\.json$/, ''), f);
  for (const [region, f] of [...latest.entries()].sort()) {
    if (!REGION_AREAS[region]) { console.warn('noma\'lum hudud fayli:', f); continue; }
    const dump = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as OsmDump;
    const r = await processRegionDump(region, dump, { dry });
    console.log(`▶ ${region}: ${r.ok} ta joy, ${r.districts} tuman`, r.byCat);
    total += r.ok;
  }
  return total;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const dry = args.includes('--dry-run');
  const withFood = args.includes('--with-food');

  if (arg('--from-dir')) {
    const total = await importFromDir(arg('--from-dir')!, dry);
    console.log(`\nJami: ${total}`);
  } else if (!args.includes('--link-only')) {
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
    await recomputeDistrictCenters();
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
