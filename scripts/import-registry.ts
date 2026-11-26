/**
 * Turizm qo'mitasi reyestrlarini import qilish (data/registry/*.json).
 *
 *   npm run import:registry                 # hammasi
 *   npm run import:registry -- --only hotels,hostels
 *
 * Manba: gov.uz/oz/uzbektourism/sections/oilaviy-mehmon-uylari-reyestri (PDF, 2026-yil avgust).
 * Shaxsiy ma'lumotlar (egasining F.I.O., STIR, shaxsiy e-mail) olinmagan.
 * Hamma yozuvlar `draft` holatida tushadi: e'lon qilishdan oldin joy egasi bilan bog'lanib tasdiqlash kerak.
 *
 * Joylashuv: reyestrda koordinata bo'lsa — aniq; bo'lmasa OSM'dagi shu tumandagi o'xshash nomli obyektdan;
 * u ham topilmasa — tuman markazi (location_precision = 'district').
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';
import { findDistrict, recomputeDistrictCenters } from '../src/core/districts.js';
import { linkCuratedToOsm } from '../src/core/osm-link.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/registry');
const SRC = 'https://gov.uz/oz/uzbektourism/sections/oilaviy-mehmon-uylari-reyestri';

interface Item {
  ref: string; region: string | null; district: string; name: string; kind?: string; description?: string;
  address?: string; phone?: string | null; rooms?: number | null; beds?: number | null; stars?: number | null;
  lat?: number | null; lon?: number | null; website?: string | null; hours?: string; season?: string; active?: boolean;
}

export function objectCategory(kind: string, name: string): string {
  const t = `${kind} ${name}`.toLowerCase();
  if (/ziyorat|maqbara|masjid|mozor|qadamjo|avliyo|ota\b|bobo\b|islom/.test(t)) return 'ziyoratgoh';
  if (/muzey|museum/.test(t)) return 'muzey';
  if (/sanator|tibbiyot|sog.lomlashtirish|kurort|dam olish|oromgoh|turistik baza|majmua/.test(t)) return 'dam-olish';
  if (/ko.ngilochar|attraksion|akvapark|istirohat/.test(t)) return 'kongilochar';
  if (/\bbog.|park|xiyobon/.test(t)) return 'park';
  if (/eko|tabiat|sharshara|buloq|ko.l\b|tog.|soy\b|dara|g.or/.test(t)) return 'tabiat';
  if (/arxeolog|qal.a|tepa|tarix|madaniy meros|me.moriy|madrasa|minora/.test(t)) return 'tarixiy';
  if (/hunarmand|etno|bozor|ko.cha/.test(t)) return 'diqqatga-sazovor';
  return 'diqqatga-sazovor';
}

export function hotelCategory(kind: string): string {
  const k = (kind ?? '').toLowerCase();
  if (/yotoqxona|hostel/.test(k)) return 'hostel';
  if (/mehmon uy/.test(k)) return 'mehmon-uyi';
  if (/dam olish|sanator|kurort|baza|lager|oromgoh/.test(k)) return 'dam-olish';
  return 'mehmonxona';
}

const ACC = ['mehmonxona', 'hostel', 'mehmon-uyi', 'dam-olish'];

/** OSM'dan kelgan shu tumandagi (yoki hududdagi) o'xshash nomli joy */
/** "Ratmina (15/30 ***)" → "Ratmina": yulduz toifasi alohida `stars` ustunida saqlanadi */
export function stripStars(name: string): string {
  const t = name.replace(/\s*\(?[0-9/ ]*\*[*\- ]*\)?\s*$/, '').trim();
  return t.length >= 3 ? t : name;
}

async function osmTwin(region: string, districtId: number | null, name: string, categories: string[]) {
  if (name.length < 4 || /^(hostel|mehmonxona|hotel|oilaviy mehmon uyi|mehmon uyi|guest ha?ouse)$/i.test(name.trim())) return null;
  const r = await query<{ id: number; lat: number; lon: number; sim: number }>(
    `SELECT p.id, p.lat, p.lon, similarity(norm_name(p.name_uz), norm_name($3)) sim
     FROM places p JOIN regions r ON r.id = p.region_id JOIN categories c ON c.id = p.category_id
     WHERE p.source = 'osm' AND p.status <> 'archived' AND r.slug = $1 AND c.slug = ANY($4)
       AND ($2::int IS NULL OR p.district_id = $2 OR p.district_id IS NULL)
       AND similarity(norm_name(p.name_uz), norm_name($3)) >= 0.55
     ORDER BY sim DESC LIMIT 1`,
    [region, districtId, name, categories],
  );
  return r.rows[0] ?? null;
}

async function fallbackPoint(region: string, districtId: number | null) {
  if (districtId) {
    const d = await query<{ lat: number; lon: number }>(`SELECT lat, lon FROM districts WHERE id = $1 AND lat IS NOT NULL`, [districtId]);
    if (d.rowCount) return { ...d.rows[0], level: 'district' };
  }
  const r = await query<{ lat: number; lon: number }>(
    `SELECT avg(p.lat) lat, avg(p.lon) lon FROM places p JOIN regions r ON r.id = p.region_id
     WHERE r.slug = $1 AND p.location_precision = 'exact'`, [region]);
  return r.rows[0]?.lat != null ? { ...r.rows[0], level: 'region' } : null;
}

async function resolveDistrict(region: string, text: string) {
  if (!text) return { region, district: null as Awaited<ReturnType<typeof findDistrict>> };
  const d = await findDistrict(region, text);
  if (d) return { region, district: d };
  // Reyestrda hudud xato ko'rsatilgan bo'lishi mumkin — tumanni boshqa hududlardan ham qidiramiz
  const regs = await query<{ slug: string }>(`SELECT slug FROM regions WHERE slug <> $1`, [region]);
  for (const r of regs.rows) {
    const x = await findDistrict(r.slug, text);
    if (x) return { region: r.slug, district: x };
  }
  return { region, district: null };
}

export async function importDataset(name: string) {
  const file = path.join(dir, `${name}.json`);
  const { items } = JSON.parse(fs.readFileSync(file, 'utf8')) as { items: Item[] };
  const stat = { total: items.length, ok: 0, exact: 0, viaOsm: 0, approx: 0, noLocation: 0, noRegion: 0 };

  for (const it of items) {
    if (!it.region) { stat.noRegion++; continue; }
    const { region, district } = await resolveDistrict(it.region, it.district);
    const category = name === 'objects' ? objectCategory(it.kind ?? '', it.name)
      : name === 'hostels' ? 'hostel' : name === 'guesthouses' ? 'mehmon-uyi' : hotelCategory(it.kind ?? '');

    let lat = it.lat ?? null, lon = it.lon ?? null, precision: 'exact' | 'district' = 'exact', osmRef: string | null = null;
    let verified = lat != null;
    if (lat == null) {
      const twin = await osmTwin(region, district?.id ?? null, it.name, name === 'objects' ? [category] : ACC);
      if (twin) {
        lat = twin.lat; lon = twin.lon; verified = true; stat.viaOsm++;
        const o = await query<{ source_ref: string }>(`UPDATE places SET status = 'archived' WHERE id = $1 RETURNING source_ref`, [twin.id]);
        osmRef = o.rows[0]?.source_ref ?? null;
      } else {
        const fb = await fallbackPoint(region, district?.id ?? null);
        if (!fb) { stat.noLocation++; continue; }
        lat = fb.lat; lon = fb.lon; precision = 'district'; stat.approx++;
      }
    } else stat.exact++;

    const desc = [it.description, it.season && !/^(yuk|yo.q)$/i.test(it.season) ? `Mavsum: ${it.season}` : '']
      .filter(Boolean).join(' ') || null;
    try {
      await upsertPlace({
        category, region, name_uz: stripStars(it.name).slice(0, 200), description_uz: desc?.slice(0, 5000) ?? null,
        address: it.address?.slice(0, 500) || null, lat: lat!, lon: lon!, phone: it.phone ?? null,
        website: it.website && /^https?:\/\/\S+$/.test(it.website) ? it.website : null,
        opening_hours: it.hours?.slice(0, 300) || null,
        tags: name === 'objects' ? [] : it.active === false ? ['mavsumiy'] : [],
        suitable_for: [], status: 'draft', coordinates_verified: verified, source: 'registry', source_ref: it.ref,
        info_source: SRC, osm_ref: osmRef, district_id: district?.id ?? null, location_precision: precision,
        rooms: it.rooms ?? null, beds: it.beds ?? null, stars: it.stars ?? null, registry_ref: it.ref,
      });
      stat.ok++;
    } catch (e) {
      stat.noLocation++;
    }
  }
  return stat;
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : ['objects', 'hotels', 'hostels', 'guesthouses'];
  await recomputeDistrictCenters();
  for (const n of only) {
    const s = await importDataset(n);
    console.log(`▶ ${n}:`, s);
  }
  const l = await linkCuratedToOsm();
  console.log(`Bog'lash: ${l.linked} ta joy OSM bilan bog'landi`);
}

if (process.argv[1]?.endsWith('import-registry.ts')) {
  main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(closePool);
}
