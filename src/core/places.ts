import { query } from './db.js';
import { navLinks, searchLinks } from './nav.js';
import type { Lang, PlaceDto, PlaceFilters } from './types.js';

const LANGS: Lang[] = ['uz', 'ru', 'en'];
const col = (base: string, lang: Lang, alias = 'p') =>
  lang === 'uz' ? `${alias}.${base}_uz` : `coalesce(${alias}.${base}_${lang}, ${alias}.${base}_uz)`;

export function normLang(v: unknown): Lang {
  return LANGS.includes(v as Lang) ? (v as Lang) : 'uz';
}

function selectSql(lang: Lang, distanceExpr: string) {
  return `
    SELECT p.id, p.slug, ${col('name', lang)} AS name, ${col('description', lang)} AS description,
           c.slug AS category_slug, ${col('name', lang, 'c')} AS category_name, c.icon AS category_icon,
           r.slug AS region_slug, ${col('name', lang, 'r')} AS region_name,
           d.slug AS district_slug, ${col('name', lang, 'd')} AS district_name,
           p.location_precision, p.rooms, p.beds, p.stars,
           p.address, p.lat, p.lon, p.phone, p.website, p.telegram, p.instagram,
           p.price_min, p.price_max, p.price_note, p.opening_hours, p.tags, p.suitable_for,
           (p.is_featured AND (p.featured_until IS NULL OR p.featured_until > now())) AS is_featured,
           p.coordinates_verified, p.quality,
           ${distanceExpr} AS distance_km,
           coalesce((SELECT json_agg(json_build_object('url', ph.url, 'author', ph.author, 'license', ph.license)
                                     ORDER BY ph.sort)
                     FROM place_photos ph WHERE ph.place_id = p.id), '[]'::json) AS photos
    FROM places p
    JOIN categories c ON c.id = p.category_id
    JOIN regions r ON r.id = p.region_id
    LEFT JOIN districts d ON d.id = p.district_id`;
}

export function toDto(row: any): PlaceDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: { slug: row.category_slug, name: row.category_name, icon: row.category_icon },
    region: { slug: row.region_slug, name: row.region_name },
    district: row.district_slug ? { slug: row.district_slug, name: row.district_name } : null,
    locationPrecision: row.location_precision,
    rooms: row.rooms,
    beds: row.beds,
    stars: row.stars,
    address: row.address,
    lat: row.lat,
    lon: row.lon,
    phone: row.phone,
    website: row.website,
    telegram: row.telegram,
    instagram: row.instagram,
    price: { min: row.price_min, max: row.price_max, note: row.price_note },
    openingHours: row.opening_hours,
    tags: row.tags,
    suitableFor: row.suitable_for,
    isFeatured: row.is_featured,
    coordinatesVerified: row.coordinates_verified,
    quality: row.quality ?? 0,
    distanceKm: row.distance_km == null ? null : Math.round(row.distance_km * 10) / 10,
    photos: row.photos,
    nav: row.location_precision === 'district'
      ? searchLinks([row.name, row.address, row.district_name, row.region_name].filter(Boolean).join(', '))
      : navLinks(row.lat, row.lon),
  };
}

export interface SearchResult {
  items: PlaceDto[];
  total: number;
}

export async function searchPlaces(f: PlaceFilters, lang: Lang = 'uz'): Promise<SearchResult> {
  const where: string[] = [`p.status = 'published'`];
  const params: unknown[] = [];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  if (f.q?.trim()) {
    const p = add(`%${f.q.trim()}%`);
    where.push(`(p.name_uz ILIKE ${p} OR p.name_ru ILIKE ${p} OR p.name_en ILIKE ${p} OR p.description_uz ILIKE ${p} OR ${add(f.q.trim().toLowerCase())} = ANY(p.tags))`);
  }
  if (f.category?.length) where.push(`c.slug = ANY(${add(f.category)})`);
  if (f.excludeCategory?.length) where.push(`NOT (c.slug = ANY(${add(f.excludeCategory)}))`);
  if (f.region?.length) where.push(`r.slug = ANY(${add(f.region)})`);
  if (f.district?.length) where.push(`d.slug = ANY(${add(f.district)})`);
  if (f.districtId?.length) where.push(`p.district_id = ANY(${add(f.districtId)})`);
  if (f.tags?.length) where.push(`p.tags && ${add(f.tags)}`);
  if (f.suitableFor?.length) where.push(`p.suitable_for && ${add(f.suitableFor)}`);
  if (f.freeOnly) where.push(`p.price_min = 0`);
  if (f.maxPrice != null) where.push(`(p.price_min IS NULL OR p.price_min <= ${add(f.maxPrice)})`);

  if (f.fromLat != null && f.fromLon != null && f.maxKm != null) {
    const a = add(f.fromLat), o = add(f.fromLon), m = add(f.maxKm);
    where.push(`p.location_precision = 'exact' AND distance_km(${a}, ${o}, p.lat, p.lon) <= ${m}`);
  }
  let distanceExpr = 'NULL::double precision';
  const hasPoint = f.lat != null && f.lon != null;
  if (hasPoint) {
    const la = add(f.lat);
    const lo = add(f.lon);
    distanceExpr = `distance_km(${la}, ${lo}, p.lat, p.lon)`;
    // Faqat tuman markazi ma'lum bo'lgan joylar masofa bo'yicha qidiruvda chalg'itadi
    where.push(`p.location_precision = 'exact'`);
    if (f.radiusKm != null) {
      // Avval to'rtburchak (indeks ishlaydi), keyin aniq masofa
      const r = add(f.radiusKm);
      where.push(`p.lat BETWEEN ${la} - ${r} / 111.0 AND ${la} + ${r} / 111.0`);
      where.push(`p.lon BETWEEN ${lo} - ${r} / (111.0 * cos(radians(${la}))) AND ${lo} + ${r} / (111.0 * cos(radians(${la})))`);
      where.push(`${distanceExpr} <= ${r}`);
    }
  }

  const whereSql = where.join(' AND ');
  const order = hasPoint ? `is_featured DESC, distance_km ASC, quality DESC` : `is_featured DESC, quality DESC, name ASC`;
  const limit = Math.min(Math.max(f.limit ?? 20, 1), 100);
  const offset = Math.max(f.offset ?? 0, 0);

  const countRes = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM places p JOIN categories c ON c.id = p.category_id JOIN regions r ON r.id = p.region_id
     LEFT JOIN districts d ON d.id = p.district_id WHERE ${whereSql}`,
    params,
  );
  const rows = await query(
    `SELECT * FROM (${selectSql(lang, distanceExpr)} WHERE ${whereSql}) s ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return { items: rows.rows.map(toDto), total: Number(countRes.rows[0].n) };
}

export async function getPlace(slugOrId: string, lang: Lang = 'uz'): Promise<PlaceDto | null> {
  const isId = /^\d+$/.test(slugOrId);
  const res = await query(
    `${selectSql(lang, 'NULL::double precision')} WHERE p.status = 'published' AND ${isId ? 'p.id = $1' : 'p.slug = $1'}`,
    [isId ? Number(slugOrId) : slugOrId],
  );
  return res.rows[0] ? toDto(res.rows[0]) : null;
}

export async function listCategories(lang: Lang = 'uz') {
  const res = await query(
    `SELECT c.slug, ${col('name', lang, 'c')} AS name, c.icon,
            (SELECT count(*)::int FROM places p WHERE p.category_id = c.id AND p.status = 'published') AS count
     FROM categories c ORDER BY c.sort, c.id`,
  );
  return res.rows;
}

export async function listRegions(lang: Lang = 'uz') {
  const res = await query(
    `SELECT r.slug, ${col('name', lang, 'r')} AS name,
            (SELECT count(*)::int FROM places p WHERE p.region_id = r.id AND p.status = 'published') AS count
     FROM regions r ORDER BY r.sort, r.id`,
  );
  return res.rows;
}

export async function logEvent(placeId: number, kind: 'view' | 'route_click' | 'call_click' | 'recommended', channel: 'web' | 'bot') {
  await query(`INSERT INTO events (place_id, kind, channel) VALUES ($1, $2, $3)`, [placeId, kind, channel]);
}

export async function placeStats(placeId: number, days = 30) {
  const res = await query(
    `SELECT kind, channel, count(*)::int AS n FROM events
     WHERE place_id = $1 AND created_at > now() - make_interval(days => $2)
     GROUP BY kind, channel ORDER BY kind, channel`,
    [placeId, days],
  );
  return res.rows;
}

export async function listDistricts(region: string, lang: Lang = 'uz') {
  const res = await query(
    `SELECT d.slug, ${col('name', lang, 'd')} AS name,
            count(p.id) FILTER (WHERE p.status = 'published')::int AS count
     FROM districts d JOIN regions r ON r.id = d.region_id
     LEFT JOIN places p ON p.district_id = d.id
     WHERE r.slug = $1
     GROUP BY d.id HAVING count(p.id) FILTER (WHERE p.status = 'published') > 0 ORDER BY d.name_uz`,
    [region],
  );
  return res.rows;
}

/** Qamrov hisoboti: har bir tumanda nechta joy bor (barcha holatlar), maqsad bilan solishtirish uchun */
export async function coverageReport(target = 10) {
  const res = await query(
    `SELECT r.slug AS region, d.slug AS district, d.name_uz AS district_name,
            count(p.id) FILTER (WHERE c.slug IN ('tarixiy','ziyoratgoh','muzey','diqqatga-sazovor','tabiat','park','zoo','kongilochar','dam-olish'))::int AS attractions,
            count(p.id) FILTER (WHERE c.slug IN ('mehmonxona','hostel','mehmon-uyi'))::int AS accommodation,
            count(p.id) FILTER (WHERE c.slug = 'restoran')::int AS food,
            count(p.id) FILTER (WHERE p.status = 'published')::int AS published,
            count(p.id) FILTER (WHERE p.location_precision = 'district')::int AS approx_location
     FROM districts d JOIN regions r ON r.id = d.region_id
     LEFT JOIN places p ON p.district_id = d.id AND p.status <> 'archived'
     LEFT JOIN categories c ON c.id = p.category_id
     GROUP BY r.slug, r.sort, d.slug, d.name_uz ORDER BY r.sort, d.name_uz`,
  );
  return res.rows.map((x: any) => ({ ...x, belowTarget: x.attractions < target }));
}

/** Tumandagi kategoriyalar va ulardagi e'lon qilingan joylar soni */
export async function districtCategories(districtId: number, lang: Lang = 'uz') {
  const res = await query(
    `SELECT c.slug, ${col('name', lang, 'c')} AS name, c.icon, count(*)::int AS count
     FROM places p JOIN categories c ON c.id = p.category_id
     WHERE p.district_id = $1 AND p.status = 'published'
     GROUP BY c.id ORDER BY c.sort`,
    [districtId],
  );
  return res.rows;
}

export async function listDistrictsWithIds(region: string, lang: Lang = 'uz') {
  const res = await query(
    `SELECT d.id, ${col('name', lang, 'd')} AS name, count(p.id) FILTER (WHERE p.status = 'published')::int AS count
     FROM districts d JOIN regions r ON r.id = d.region_id LEFT JOIN places p ON p.district_id = d.id
     WHERE r.slug = $1 GROUP BY d.id HAVING count(p.id) FILTER (WHERE p.status = 'published') > 0 ORDER BY d.name_uz`,
    [region],
  );
  return res.rows as { id: number; name: string; count: number }[];
}

/** Xarita nuqtalari: faqat aniq koordinatali e'lon qilingan joylar, ixcham massiv ko'rinishida */
export async function mapPoints(lang: Lang = 'uz') {
  const res = await query<{ id: number; lat: number; lon: number; cat: string; name: string }>(
    `SELECT p.id, round(p.lat::numeric, 5)::float8 AS lat, round(p.lon::numeric, 5)::float8 AS lon, c.slug AS cat,
            ${col('name', lang)} AS name
     FROM places p JOIN categories c ON c.id = p.category_id
     WHERE p.status = 'published' AND p.location_precision = 'exact'
     ORDER BY p.quality DESC`,
  );
  return res.rows.map((r) => [r.id, r.lat, r.lon, r.cat, r.name]);
}

/** Restoran menyusi va o'rtacha taom narxi */
export async function getMenu(placeId: number) {
  const res = await query<{ section: string | null; name: string; price: number | null }>(
    `SELECT section, name, price FROM menu_items WHERE place_id = $1 ORDER BY sort, id`, [placeId]);
  const prices = res.rows.map((r) => r.price).filter((x): x is number => x != null && x > 0);
  return { items: res.rows, avgPrice: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null };
}
