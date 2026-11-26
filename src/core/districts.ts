import { slugify } from './admin.js';
import { query } from './db.js';
import { cyrToLat, hasCyrillic } from './translit.js';
import { locate, makeShape, type Pt } from './geo.js';

export interface DistrictRow {
  id: number;
  region_id: number;
  slug: string;
  name_uz: string;
  name_ru: string | null;
}

/** "Yashnobod Tumani" -> "Yashnobod tumani"; kirill -> lotin */
export function normalizeDistrictName(name: string): string {
  let n = name.replace(/\s+/g, ' ').trim();
  if (hasCyrillic(n)) n = cyrToLat(n);
  return n.replace(/\b(Tumani|Shahri|Shahar)\b/g, (m) => m.toLowerCase());
}

/** Tuman nomining o'zagi: solishtirish uchun ("Qo'rg'ontepa tumani" -> "qorgontepa") */
export function districtKey(name: string): string {
  let n = name.toLowerCase();
  if (hasCyrillic(n)) n = cyrToLat(n).toLowerCase();
  return n
    .replace(/[ʻʼ`‘’'"]/g, '')
    .replace(/\b(tumani|tuman|shahri|shahar|sh\.|t\.|район|город|district|city)\b/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .replace(/^(g|sh)$/, '');
}

const DISTRICT_WORDS = /(tuman|shahar|shahri|район|город|district|city|тумани|шаҳри|шаҳар)/i;

export function looksLikeDistrict(tags: Record<string, string>): boolean {
  return DISTRICT_WORDS.test(`${tags.name ?? ''} ${tags['name:ru'] ?? ''} ${tags['name:uz'] ?? ''} ${tags['name:en'] ?? ''}`);
}

export async function upsertDistrict(regionSlug: string, osmRef: string, tags: Record<string, string>): Promise<number | null> {
  if (!looksLikeDistrict(tags)) return null;
  const reg = await query<{ id: number }>(`SELECT id FROM regions WHERE slug = $1`, [regionSlug]);
  if (!reg.rowCount) return null;
  const nameUz = normalizeDistrictName(tags['name:uz'] ?? tags.name ?? tags['name:en'] ?? '');
  if (!nameUz) return null;
  const slug = `${regionSlug}-${slugify(nameUz)}`;
  // Wikidata'dan oldin yaratilgan shu nomli tuman bo'lsa — unga OSM havolasini qo'shamiz
  const already = await query<{ id: number; name_uz: string; osm_ref: string | null }>(
    `SELECT id, name_uz, osm_ref FROM districts WHERE region_id = $1`, [reg.rows[0].id]);
  const key = districtKey(nameUz);
  const isCity = /shahar|shahri|город/i.test(`${nameUz} ${tags['name:ru'] ?? ''}`);
  const twin = already.rows.find((x) => x.osm_ref === osmRef)
    ?? already.rows.find((x) => !x.osm_ref && districtKey(x.name_uz) === key && /shahar|shahri/i.test(x.name_uz) === isCity);
  if (twin) {
    await query(`UPDATE districts SET osm_ref = $2 WHERE id = $1`, [twin.id, osmRef]);
    return twin.id;
  }
  const r = await query<{ id: number }>(
    `INSERT INTO districts (region_id, slug, name_uz, name_ru, name_en, osm_ref) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (osm_ref) DO UPDATE SET name_uz = EXCLUDED.name_uz, name_ru = EXCLUDED.name_ru, name_en = EXCLUDED.name_en
     RETURNING id`,
    [reg.rows[0].id, slug, nameUz, tags['name:ru'] ?? null, tags['name:en'] ?? null, osmRef],
  ).catch(async (e) => {
    // slug to'qnashuvi (bir hududda bir xil nomli ikki tuman/shahar) — osm id qo'shiladi
    if (String(e.message).includes('districts_slug_key')) {
      return query<{ id: number }>(
        `INSERT INTO districts (region_id, slug, name_uz, name_ru, name_en, osm_ref) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [reg.rows[0].id, `${slug}-${osmRef.split('/')[1]}`, nameUz, tags['name:ru'] ?? null, tags['name:en'] ?? null, osmRef],
      );
    }
    throw e;
  });
  return r.rows[0].id;
}

/** Tuman markazini undagi aniq joylashuvli obyektlar o'rtachasi sifatida hisoblash */
export async function recomputeDistrictCenters() {
  await query(
    `UPDATE districts d SET lat = s.lat, lon = s.lon
     FROM (SELECT district_id, avg(lat) lat, avg(lon) lon FROM places
           WHERE district_id IS NOT NULL AND location_precision = 'exact' GROUP BY district_id) s
     WHERE d.id = s.district_id`,
  );
}

/** Matndagi tuman nomini shu hududning tumanlariga moslash ("Қўрғонтепа тумани" -> district) */
export async function findDistrict(regionSlug: string, text: string): Promise<DistrictRow | null> {
  const key = districtKey(text);
  if (!key) return null;
  const isCity = /(shahar|shahri|шаҳар|шаҳри|город|sh\.)/i.test(text);
  const r = await query<DistrictRow & { key: string }>(
    `SELECT d.id, d.region_id, d.slug, d.name_uz, d.name_ru FROM districts d JOIN regions r ON r.id = d.region_id WHERE r.slug = $1`,
    [regionSlug],
  );
  const cands = r.rows.filter((d) => {
    const k = districtKey(d.name_uz);
    return k && (k === key || k.startsWith(key) || key.startsWith(k));
  });
  if (!cands.length) return null;
  // "Andijon shahar" va "Andijon tumani" bir xil o'zakli — shahar/tuman so'ziga qarab tanlaymiz
  const pref = cands.find((d) => /shahar|shahri/i.test(d.name_uz) === isCity);
  return pref ?? cands[0];
}

/**
 * Aniq koordinatali barcha joylarni saqlangan tuman chegaralari bo'yicha qayta joylaydi.
 * Wikidata va qo'lda kiritilgan joylarda tuman ko'pincha noto'g'ri (masalan, Registon "Samarqand tumani"da) —
 * nuqta qaysi chegara ichida bo'lsa, o'sha tuman va uning hududi olinadi. Chegaradan tashqaridagilar o'zgarmaydi.
 */
export async function relocatePlaces(): Promise<{ checked: number; moved: number }> {
  const ds = await query<{ id: number; region_id: number; geom: Pt[][] }>(
    `SELECT id, region_id, geom FROM districts WHERE geom IS NOT NULL`,
  );
  const shapes = ds.rows.map((d) => makeShape({ id: d.id, region: d.region_id }, d.geom));
  if (!shapes.length) return { checked: 0, moved: 0 };
  const ps = await query<{ id: number; lat: number; lon: number; district_id: number | null; region_id: number }>(
    `SELECT id, lat, lon, district_id, region_id FROM places
     WHERE status <> 'archived' AND location_precision = 'exact' AND lat IS NOT NULL AND lon IS NOT NULL`,
  );
  const moves: [number, number, number][] = [];
  for (const p of ps.rows) {
    const sh = locate([p.lon, p.lat], shapes);
    if (sh && (sh.data.id !== p.district_id || sh.data.region !== p.region_id)) moves.push([p.id, sh.data.id, sh.data.region]);
  }
  for (let i = 0; i < moves.length; i += 1000) {
    const chunk = moves.slice(i, i + 1000);
    await query(
      `UPDATE places p SET district_id = m.d, region_id = m.r
       FROM unnest($1::int[], $2::int[], $3::int[]) AS m(id, d, r) WHERE p.id = m.id`,
      [chunk.map((m) => m[0]), chunk.map((m) => m[1]), chunk.map((m) => m[2])],
    );
  }
  return { checked: ps.rowCount ?? 0, moved: moves.length };
}
