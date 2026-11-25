/**
 * Wikidata (CC0) va Wikimedia Commons rasmlarini import qilish: data/wikidata/{districts,places}.json
 *
 *   npm run import:wikidata
 *
 * 1) Tumanlar: Wikidata'dagi tumanlar (markaz koordinatasi bilan). OSM'dan kelgan shu nomli tuman bo'lsa,
 *    o'shanga bog'lanadi — ikki nusxa bo'lmaydi.
 * 2) Joylar: avval bazadagi mavjud joy qidiriladi (wikidata_ref yoki 1,5 km ichidagi o'xshash nom) —
 *    topilsa, unga rasm, tavsif va havola qo'shiladi; topilmasa, yangi joy `draft` holatida yaratiladi.
 * Rasmlar faqat erkin litsenziyali (CC0, CC BY, CC BY-SA, Public domain), muallifi va litsenziyasi bilan.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify, upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';
import { districtKey, recomputeDistrictCenters } from '../src/core/districts.js';
import { cyrToLat, hasCyrillic } from '../src/core/translit.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/wikidata');

interface WdDistrict { qid: string; region: string; name_uz?: string; name_ru?: string; name_en?: string; lat: number; lon: number }
interface WdPlace {
  qid: string; category: string; region: string; district_qid: string | null; lat: number; lon: number;
  name_uz?: string; name_ru?: string; name_en?: string; desc_uz?: string; desc_ru?: string; desc_en?: string;
  website?: string; heritage?: boolean; photo?: { url: string; page: string; author: string | null; license: string };
}

function uzName(x: { name_uz?: string; name_ru?: string; name_en?: string }): string | null {
  const n = x.name_uz ?? x.name_en ?? (x.name_ru ? cyrToLat(x.name_ru) : undefined);
  if (!n) return null;
  return hasCyrillic(n) ? cyrToLat(n) : n;
}

export async function importDistricts(items: WdDistrict[]) {
  const map = new Map<string, number>();
  let created = 0, merged = 0;
  for (const d of items) {
    const name = uzName(d);
    if (!name) continue;
    const reg = await query<{ id: number }>(`SELECT id FROM regions WHERE slug = $1`, [d.region]);
    if (!reg.rowCount) continue;
    const existing = await query<{ id: number; name_uz: string; wikidata_ref: string | null }>(
      `SELECT id, name_uz, wikidata_ref FROM districts WHERE region_id = $1`, [reg.rows[0].id]);
    const key = districtKey(name);
    const isCity = /\b(city|shahar|shahri)\b/i.test(`${d.name_en ?? ''} ${name}`);
    const twin = existing.rows.find((x) => x.wikidata_ref === d.qid)
      ?? existing.rows.find((x) => districtKey(x.name_uz) === key && /shahar|shahri/i.test(x.name_uz) === isCity)
      ?? existing.rows.find((x) => districtKey(x.name_uz) === key);
    if (twin) {
      await query(`UPDATE districts SET wikidata_ref = $2, lat = coalesce(lat, $3), lon = coalesce(lon, $4) WHERE id = $1`,
        [twin.id, d.qid, d.lat, d.lon]).catch(() => {});
      map.set(d.qid, twin.id);
      merged++;
      continue;
    }
    const nm = /tuman|shahar|shahri/i.test(name) ? name : `${name}${isCity ? ' shahri' : ' tumani'}`;
    const r = await query<{ id: number }>(
      `INSERT INTO districts (region_id, slug, name_uz, name_ru, name_en, wikidata_ref, lat, lon)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (slug) DO UPDATE SET wikidata_ref = coalesce(districts.wikidata_ref, EXCLUDED.wikidata_ref)
       RETURNING id`,
      [reg.rows[0].id, `${d.region}-${slugify(nm)}`, nm, d.name_ru ?? null, d.name_en ?? null, d.qid, d.lat, d.lon],
    );
    map.set(d.qid, r.rows[0].id);
    created++;
  }
  return { map, created, merged };
}

async function findExisting(p: WdPlace, name: string) {
  const byRef = await query<{ id: number }>(`SELECT id FROM places WHERE wikidata_ref = $1 AND status <> 'archived' LIMIT 1`, [p.qid]);
  if (byRef.rowCount) return byRef.rows[0].id;
  const r = await query<{ id: number }>(
    `SELECT id FROM places
     WHERE status <> 'archived'
       AND lat BETWEEN $1 - 0.015 AND $1 + 0.015 AND lon BETWEEN $2 - 0.02 AND $2 + 0.02
       AND distance_km($1, $2, lat, lon) <= 1.5
       AND greatest(similarity(norm_name(name_uz), norm_name($3)), similarity(norm_name(name_ru), norm_name($4))) >= 0.5
     ORDER BY greatest(similarity(norm_name(name_uz), norm_name($3)), similarity(norm_name(name_ru), norm_name($4))) DESC
     LIMIT 1`,
    [p.lat, p.lon, name, p.name_ru ?? ''],
  );
  return r.rows[0]?.id ?? null;
}

async function addPhoto(placeId: number, photo: WdPlace['photo']) {
  if (!photo) return false;
  const r = await query(
    `INSERT INTO place_photos (place_id, url, author, license, sort)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(sort) + 1, 0) FROM place_photos WHERE place_id = $1))
     ON CONFLICT (place_id, url) DO NOTHING`,
    [placeId, photo.url, photo.author ? `${photo.author} — Wikimedia Commons` : 'Wikimedia Commons', `${photo.license} (${photo.page})`],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function importPlaces(items: WdPlace[], districtMap: Map<string, number>) {
  const stat = { total: items.length, created: 0, enriched: 0, photos: 0, skipped: 0 };
  for (const p of items) {
    const name = uzName(p);
    if (!name || name.length < 2) { stat.skipped++; continue; }
    const districtId = p.district_qid ? districtMap.get(p.district_qid) ?? null : null;
    const descUz = p.desc_uz ?? (p.desc_ru ? null : null);
    let id = await findExisting(p, name);
    if (id) {
      await query(
        `UPDATE places SET wikidata_ref = coalesce(wikidata_ref, $2),
                name_ru = coalesce(name_ru, $3), name_en = coalesce(name_en, $4),
                description_uz = coalesce(description_uz, $5), description_ru = coalesce(description_ru, $6),
                description_en = coalesce(description_en, $7), website = coalesce(website, $8),
                district_id = coalesce(district_id, $9), updated_at = now()
         WHERE id = $1`,
        [id, p.qid, p.name_ru ?? null, p.name_en ?? null, descUz, p.desc_ru ?? null, p.desc_en ?? null,
         p.website && /^https?:\/\/\S+$/.test(p.website) ? p.website : null, districtId],
      ).catch(() => {});
      stat.enriched++;
    } else {
      try {
        id = await upsertPlace({
          category: p.category, region: p.region, name_uz: name.slice(0, 200),
          name_ru: p.name_ru?.slice(0, 200) ?? null, name_en: p.name_en?.slice(0, 200) ?? null,
          description_uz: descUz, description_ru: p.desc_ru ?? null, description_en: p.desc_en ?? null,
          lat: p.lat, lon: p.lon, website: p.website && /^https?:\/\/\S+$/.test(p.website) ? p.website : null,
          tags: p.heritage ? ['heritage'] : [], suitable_for: [], status: 'draft', coordinates_verified: true,
          source: 'wikidata', source_ref: p.qid, info_source: `https://www.wikidata.org/wiki/${p.qid}`,
          district_id: districtId,
        });
        await query(`UPDATE places SET wikidata_ref = $2 WHERE id = $1`, [id, p.qid]).catch(() => {});
        stat.created++;
      } catch {
        stat.skipped++;
        continue;
      }
    }
    if (await addPhoto(id!, p.photo)) stat.photos++;
  }
  return stat;
}

async function main() {
  const ds = JSON.parse(fs.readFileSync(path.join(dir, 'districts.json'), 'utf8')).items as WdDistrict[];
  const ps = JSON.parse(fs.readFileSync(path.join(dir, 'places.json'), 'utf8')).items as WdPlace[];
  const d = await importDistricts(ds);
  console.log(`Tumanlar: ${d.created} yangi, ${d.merged} mavjudiga bog'landi`);
  const s = await importPlaces(ps, d.map);
  console.log('Joylar:', s);
  await recomputeDistrictCenters();
}

if (process.argv[1]?.endsWith('import-wikidata.ts')) {
  main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(closePool);
}
