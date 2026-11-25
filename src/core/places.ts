import { query } from './db.js';
import { navLinks } from './nav.js';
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
           p.address, p.lat, p.lon, p.phone, p.website, p.telegram, p.instagram,
           p.price_min, p.price_max, p.price_note, p.opening_hours, p.tags, p.suitable_for,
           (p.is_featured AND (p.featured_until IS NULL OR p.featured_until > now())) AS is_featured,
           p.coordinates_verified,
           ${distanceExpr} AS distance_km,
           coalesce((SELECT json_agg(json_build_object('url', ph.url, 'author', ph.author, 'license', ph.license)
                                     ORDER BY ph.sort)
                     FROM place_photos ph WHERE ph.place_id = p.id), '[]'::json) AS photos
    FROM places p
    JOIN categories c ON c.id = p.category_id
    JOIN regions r ON r.id = p.region_id`;
}

export function toDto(row: any): PlaceDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: { slug: row.category_slug, name: row.category_name, icon: row.category_icon },
    region: { slug: row.region_slug, name: row.region_name },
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
    distanceKm: row.distance_km == null ? null : Math.round(row.distance_km * 10) / 10,
    photos: row.photos,
    nav: navLinks(row.lat, row.lon),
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
  if (f.region?.length) where.push(`r.slug = ANY(${add(f.region)})`);
  if (f.tags?.length) where.push(`p.tags && ${add(f.tags)}`);
  if (f.suitableFor?.length) where.push(`p.suitable_for && ${add(f.suitableFor)}`);
  if (f.freeOnly) where.push(`p.price_min = 0`);
  if (f.maxPrice != null) where.push(`(p.price_min IS NULL OR p.price_min <= ${add(f.maxPrice)})`);

  let distanceExpr = 'NULL::double precision';
  const hasPoint = f.lat != null && f.lon != null;
  if (hasPoint) {
    const la = add(f.lat);
    const lo = add(f.lon);
    distanceExpr = `distance_km(${la}, ${lo}, p.lat, p.lon)`;
    if (f.radiusKm != null) {
      // Avval to'rtburchak (indeks ishlaydi), keyin aniq masofa
      const r = add(f.radiusKm);
      where.push(`p.lat BETWEEN ${la} - ${r} / 111.0 AND ${la} + ${r} / 111.0`);
      where.push(`p.lon BETWEEN ${lo} - ${r} / (111.0 * cos(radians(${la}))) AND ${lo} + ${r} / (111.0 * cos(radians(${la})))`);
      where.push(`${distanceExpr} <= ${r}`);
    }
  }

  const whereSql = where.join(' AND ');
  const order = hasPoint ? `is_featured DESC, distance_km ASC` : `is_featured DESC, name ASC`;
  const limit = Math.min(Math.max(f.limit ?? 20, 1), 100);
  const offset = Math.max(f.offset ?? 0, 0);

  const countRes = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM places p JOIN categories c ON c.id = p.category_id JOIN regions r ON r.id = p.region_id WHERE ${whereSql}`,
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
