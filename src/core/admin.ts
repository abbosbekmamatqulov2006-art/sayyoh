import { z } from 'zod';
import { getPool, query } from './db.js';
import { SUITABLE_FOR } from './types.js';

export { slugify } from './slug.js';
import { slugify } from './slug.js';

export const placeInput = z.object({
  slug: z.string().min(2).max(80).optional(),
  category: z.string(),
  region: z.string(),
  name_uz: z.string().min(2).max(200),
  name_ru: z.string().max(200).nullish(),
  name_en: z.string().max(200).nullish(),
  description_uz: z.string().max(5000).nullish(),
  description_ru: z.string().max(5000).nullish(),
  description_en: z.string().max(5000).nullish(),
  address: z.string().max(500).nullish(),
  lat: z.number().min(37).max(46),
  lon: z.number().min(55).max(74),
  phone: z.string().max(50).nullish(),
  website: z.string().url().nullish(),
  telegram: z.string().max(100).nullish(),
  instagram: z.string().max(100).nullish(),
  price_min: z.number().int().min(0).nullish(),
  price_max: z.number().int().min(0).nullish(),
  price_note: z.string().max(300).nullish(),
  opening_hours: z.string().max(300).nullish(),
  tags: z.array(z.string().max(40)).max(30).default([]),
  suitable_for: z.array(z.enum(SUITABLE_FOR)).default([]),
  status: z.enum(['draft', 'pending', 'published', 'archived']).default('draft'),
  coordinates_verified: z.boolean().default(false),
  source: z.string().default('manual'),
  source_ref: z.string().nullish(),
  is_featured: z.boolean().default(false),
  info_source: z.string().url().nullish(),
  osm_ref: z.string().max(60).nullish(),
  district_id: z.number().int().nullish(),
  location_precision: z.enum(['exact', 'district']).nullish(),
  rooms: z.number().int().min(0).nullish(),
  beds: z.number().int().min(0).nullish(),
  stars: z.number().int().min(1).max(5).nullish(),
  registry_ref: z.string().max(80).nullish(),
});

const EXTRA = ['info_source', 'osm_ref', 'district_id', 'location_precision', 'rooms', 'beds', 'stars', 'registry_ref'] as const;

async function setExtras(id: number, p: PlaceInput) {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const k of EXTRA) {
    const v = (p as any)[k];
    if (v !== undefined && v !== null) {
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
  }
  if (sets.length) await query(`UPDATE places SET ${sets.join(', ')} WHERE id = $1`, params);
}
export type PlaceInput = z.input<typeof placeInput>;

async function uniqueSlug(base: string): Promise<string> {
  let slug = base;
  for (let i = 2; ; i++) {
    const r = await query(`SELECT 1 FROM places WHERE slug = $1`, [slug]);
    if (!r.rowCount) return slug;
    slug = `${base}-${i}`;
  }
}

/** Joy qo'shish yoki (source, source_ref) bo'yicha yangilash. id qaytaradi. */
export async function upsertPlace(input: PlaceInput): Promise<number> {
  const p = placeInput.parse(input);
  const cat = await query(`SELECT id FROM categories WHERE slug = $1`, [p.category]);
  const reg = await query(`SELECT id FROM regions WHERE slug = $1`, [p.region]);
  if (!cat.rowCount) throw new Error(`Noma'lum kategoriya: ${p.category}`);
  if (!reg.rowCount) throw new Error(`Noma'lum hudud: ${p.region}`);

  if (p.source_ref) {
    const ex = await query(`SELECT id FROM places WHERE source = $1 AND source_ref = $2`, [p.source, p.source_ref]);
    if (ex.rowCount) {
      await query(
        `UPDATE places SET category_id=$2, region_id=$3, name_uz=$4, name_ru=$5, name_en=$6, address=coalesce($7, address),
                lat=$8, lon=$9, website=coalesce($10, website), phone=coalesce($11, phone),
                opening_hours=coalesce($12, opening_hours), updated_at=now()
         WHERE id=$1`,
        [ex.rows[0].id, cat.rows[0].id, reg.rows[0].id, p.name_uz, p.name_ru ?? null, p.name_en ?? null,
         p.address ?? null, p.lat, p.lon, p.website ?? null, p.phone ?? null, p.opening_hours ?? null],
      );
      await setExtras(ex.rows[0].id, p);
      return ex.rows[0].id;
    }
  }

  const slug = await uniqueSlug(p.slug ?? slugify(p.name_uz));
  const res = await query<{ id: number }>(
    `INSERT INTO places (slug, category_id, region_id, name_uz, name_ru, name_en, description_uz, description_ru,
        description_en, address, lat, lon, phone, website, telegram, instagram, price_min, price_max, price_note,
        opening_hours, tags, suitable_for, status, coordinates_verified, source, source_ref, is_featured,
        last_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,
        CASE WHEN $24 THEN now() END)
     RETURNING id`,
    [slug, cat.rows[0].id, reg.rows[0].id, p.name_uz, p.name_ru ?? null, p.name_en ?? null, p.description_uz ?? null,
     p.description_ru ?? null, p.description_en ?? null, p.address ?? null, p.lat, p.lon, p.phone ?? null,
     p.website ?? null, p.telegram ?? null, p.instagram ?? null, p.price_min ?? null, p.price_max ?? null,
     p.price_note ?? null, p.opening_hours ?? null, p.tags.map((t) => t.toLowerCase()), p.suitable_for, p.status,
     p.coordinates_verified, p.source, p.source_ref ?? null, p.is_featured],
  );
  await setExtras(res.rows[0].id, p);
  return res.rows[0].id;
}

const PATCHABLE = [
  'name_uz', 'name_ru', 'name_en', 'description_uz', 'description_ru', 'description_en', 'address', 'lat', 'lon',
  'phone', 'website', 'telegram', 'instagram', 'price_min', 'price_max', 'price_note', 'opening_hours', 'tags',
  'suitable_for', 'status', 'coordinates_verified', 'is_featured',
] as const;

export async function patchPlace(id: number, patch: Record<string, unknown>) {
  const parsed = placeInput.partial().parse(patch);
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const k of PATCHABLE) {
    // Faqat so'rovda haqiqatan kelgan maydonlar (zod default'lari holatni buzmasligi uchun)
    if (k in patch) {
      params.push((parsed as any)[k] ?? null);
      sets.push(`${k} = $${params.length}`);
    }
  }
  if ('coordinates_verified' in patch && parsed.coordinates_verified) sets.push(`last_verified_at = now()`);
  if (!sets.length) return false;
  const r = await query(`UPDATE places SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
  return (r.rowCount ?? 0) > 0;
}

export async function listAdminPlaces(status?: string, limit = 50, offset = 0) {
  const r = await query(
    `SELECT p.id, p.slug, p.name_uz, c.slug AS category, r.slug AS region, p.status, p.coordinates_verified, p.source,
            p.updated_at
     FROM places p JOIN categories c ON c.id = p.category_id JOIN regions r ON r.id = p.region_id
     WHERE ($1::text IS NULL OR p.status = $1)
     ORDER BY p.updated_at DESC LIMIT $2 OFFSET $3`,
    [status ?? null, Math.min(limit, 200), offset],
  );
  return r.rows;
}

// ---------- Joy egalari yuborgan arizalar ----------

export const submissionInput = z.object({
  contact: z.string().min(5).max(100),
  channel: z.enum(['web', 'bot']).default('web'),
  place: placeInput
    .pick({ category: true, region: true, name_uz: true, description_uz: true, address: true, lat: true, lon: true,
            phone: true, website: true, telegram: true, instagram: true, price_min: true, price_max: true,
            price_note: true, opening_hours: true, tags: true, suitable_for: true }),
});

export async function createSubmission(input: unknown) {
  const s = submissionInput.parse(input);
  const r = await query<{ id: number }>(
    `INSERT INTO submissions (payload, contact, channel) VALUES ($1, $2, $3) RETURNING id`,
    [s.place, s.contact, s.channel],
  );
  return r.rows[0].id;
}

export async function listSubmissions(status = 'pending') {
  const r = await query(`SELECT * FROM submissions WHERE status = $1 ORDER BY created_at`, [status]);
  return r.rows;
}

export async function approveSubmission(id: number, note?: string) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Qatorni bloklaymiz: bir vaqtda ikki moderator tasdiqlasa, ikkinchisi kutadi va 'pending' emasligini ko'radi
    const s = await client.query(`SELECT * FROM submissions WHERE id = $1 AND status = 'pending' FOR UPDATE`, [id]);
    if (!s.rowCount) {
      await client.query('ROLLBACK');
      return null;
    }
    // (source, source_ref) unikal — takroriy chaqiruvda ham bitta joy bo'ladi
    const placeId = await upsertPlace({
      ...s.rows[0].payload,
      status: 'published',
      source: 'submission',
      source_ref: String(id),
    });
    await client.query(
      `UPDATE submissions SET status = 'approved', review_note = $2, place_id = $3, reviewed_at = now() WHERE id = $1`,
      [id, note ?? null, placeId],
    );
    await client.query('COMMIT');
    return placeId;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function rejectSubmission(id: number, note?: string) {
  const r = await query(
    `UPDATE submissions SET status = 'rejected', review_note = $2, reviewed_at = now() WHERE id = $1 AND status = 'pending'`,
    [id, note ?? null],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Menyuni to'liq almashtirish (tranzaksiyada) */
export async function setMenu(placeId: number, items: { section?: string | null; name: string; price?: number | null }[]) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM menu_items WHERE place_id = $1', [placeId]);
    let i = 0;
    for (const it of items.slice(0, 300)) {
      await client.query('INSERT INTO menu_items (place_id, section, name, price, sort) VALUES ($1, $2, $3, $4, $5)',
        [placeId, it.section ?? null, it.name.slice(0, 120), it.price ?? null, i++]);
    }
    await client.query('COMMIT');
    return i;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
