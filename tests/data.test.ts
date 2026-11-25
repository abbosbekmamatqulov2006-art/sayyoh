import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';
import { linkCuratedToOsm } from '../src/core/osm-link.js';
import { isGenericName, toPlace } from '../scripts/import-osm.js';
import { resetDb } from './helpers.js';

const seed = JSON.parse(fs.readFileSync(new URL('../data/places.seed.json', import.meta.url), 'utf8'));
const ref = JSON.parse(fs.readFileSync(new URL('../data/reference.json', import.meta.url), 'utf8'));

beforeAll(resetDb);
afterAll(closePool);

describe('seed ma’lumotlar sifati', () => {
  it('14 hududning har birida kamida 2 ta joy bor', () => {
    for (const r of ref.regions) {
      const n = seed.places.filter((p: any) => p.region === r.slug).length;
      expect(n, r.slug).toBeGreaterThanOrEqual(2);
    }
  });

  it('har bir joyda tavsif, ruscha va inglizcha nom bor; telefon va narx o‘ylab topilmagan', () => {
    for (const p of seed.places) {
      expect(p.description_uz, p.slug).toBeTruthy();
      expect(p.name_ru, p.slug).toBeTruthy();
      expect(p.name_en, p.slug).toBeTruthy();
      expect(p.phone, p.slug).toBeUndefined();
      expect(p.price_max, p.slug).toBeUndefined();
    }
  });

  it('tasdiqlangan koordinatalarning manbasi ko‘rsatilgan', () => {
    for (const p of seed.places.filter((x: any) => x.coordinates_verified)) {
      expect(p.coord_source, p.slug).toMatch(/OpenStreetMap (node|way|relation)\/\d+/);
    }
  });

  it('bazaga hammasi yozildi, osm_ref saqlandi', async () => {
    const r = await query(`SELECT count(*)::int n, count(osm_ref)::int o FROM places WHERE source = 'seed'`);
    expect(r.rows[0].n).toBe(seed.places.length);
    expect(r.rows[0].o).toBe(seed.places.filter((x: any) => x.coord_source).length);
  });
});

describe('OSM import', () => {
  it('umumiy nomlar o‘tkazib yuboriladi', () => {
    expect(isGenericName('Masjid')).toBe(true);
    expect(isGenericName("Bog'")).toBe(true);
    expect(isGenericName('Minor masjidi')).toBe(false);
    expect(toPlace({ type: 'node', id: 1, lat: 41.3, lon: 69.2, tags: { leisure: 'park', name: 'Парк' } }, 'toshkent-sh')).toBeNull();
  });

  it('teglar va "kimlar uchun" OSM teglaridan to‘ldiriladi', () => {
    const p = toPlace({ type: 'node', id: 2, lat: 41.3, lon: 69.2, tags: { leisure: 'water_park', name: 'Aqua' } }, 'toshkent-sh')!;
    expect(p.category).toBe('kongilochar');
    expect(p.tags).toContain('water');
    expect(p.suitable_for).toContain('kids');
    const w = toPlace({ type: 'node', id: 3, lat: 41.6, lon: 70.1, tags: { natural: 'waterfall', name: 'Paltau' } }, 'toshkent-v')!;
    expect(w.category).toBe('tabiat');
    expect(w.tags).toContain('waterfall');
  });

  it('qo‘lda kiritilgan joy OSM obyektiga bog‘lanadi, dublikat arxivlanadi', async () => {
    // Taxminiy koordinatali seed joy (Paltov sharsharasi) va 800 m naridagi OSM obyekti
    const before = (await query(`SELECT lat, lon, coordinates_verified FROM places WHERE slug = 'paltov-sharsharasi'`)).rows[0];
    expect(before.coordinates_verified).toBe(false);
    const osmId = await upsertPlace({
      category: 'tabiat', region: 'toshkent-v', name_uz: 'Paltov sharsharasi', name_ru: 'Водопад Палтау',
      lat: before.lat + 0.006, lon: before.lon + 0.004, status: 'draft', coordinates_verified: true,
      source: 'osm', source_ref: 'node/999', opening_hours: '24/7',
    });
    // Boshqa hududdagi bir xil nomli obyekt bog'lanmasligi kerak
    await upsertPlace({ category: 'tabiat', region: 'jizzax', name_uz: 'Paltov sharsharasi', lat: 39.6, lon: 68.5,
      status: 'draft', source: 'osm', source_ref: 'node/1000' });

    const r = await linkCuratedToOsm();
    expect(r.coordinatesUpdated).toBeGreaterThanOrEqual(1);

    const after = (await query(`SELECT lat, lon, coordinates_verified, osm_ref, opening_hours FROM places WHERE slug = 'paltov-sharsharasi'`)).rows[0];
    expect(after.coordinates_verified).toBe(true);
    expect(after.osm_ref).toBe('node/999');
    expect(after.opening_hours).toBe('24/7');
    expect(after.lat).toBeCloseTo(before.lat + 0.006, 6);
    const dup = (await query(`SELECT status FROM places WHERE id = $1`, [osmId])).rows[0];
    expect(dup.status).toBe('archived');
    const other = (await query(`SELECT status FROM places WHERE source_ref = 'node/1000'`)).rows[0];
    expect(other.status).toBe('draft');
  });
});
