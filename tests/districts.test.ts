import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/api/server.js';
import { upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';
import { districtKey, findDistrict, recomputeDistrictCenters } from '../src/core/districts.js';
import { cyrToLat, tidyName } from '../src/core/translit.js';
import { processRegionDump } from '../scripts/import-osm.js';
import { hotelCategory, objectCategory } from '../scripts/import-registry.js';
import { resetDb } from './helpers.js';

let app: FastifyInstance;
const ADMIN = { authorization: 'Bearer test-admin-token' };

// Kichik Overpass javobi: 2 tuman, ichida obyektlar; uchinchi tuman (qo'shni hudud) bo'sh
const DUMP = {
  elements: [
    { type: 'relation', id: 101, tags: { admin_level: '6', name: 'Bo‘stonliq tumani', 'name:ru': 'Бостанлыкский район' } },
    { type: 'relation', id: 102, tags: { admin_level: '6', name: 'Qibray tumani' } },
    { type: 'relation', id: 103, tags: { admin_level: '6', name: 'Bekobod tumani' } },
    { type: 'relation', id: 104, tags: { admin_level: '6', name: "Matbuotchilar ko'chasi" } },
    { type: 'area', id: 3600000101 },
    { type: 'node', id: 1, lat: 41.615, lon: 70.096, tags: { natural: 'waterfall', name: 'Paltov sharsharasi' } },
    { type: 'node', id: 2, lat: 41.63, lon: 70.12, tags: { tourism: 'hostel', name: 'Mountain Hostel' } },
    { type: 'node', id: 3, lat: 41.63, lon: 70.12, tags: { amenity: 'place_of_worship', name: 'Mahalla masjidi' } },
    { type: 'area', id: 3600000102 },
    { type: 'node', id: 2, lat: 41.63, lon: 70.12, tags: { tourism: 'hostel', name: 'Mountain Hostel' } },
    { type: 'way', id: 9, center: { lat: 41.40, lon: 69.45 }, tags: { leisure: 'park', name: 'Qibray bog‘i' } },
    { type: 'area', id: 3600000103 },
  ],
};

beforeAll(async () => {
  await resetDb();
  app = await buildServer();
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('transliteratsiya', () => {
  it('o‘zbek kirill -> lotin', () => {
    expect(cyrToLat('Қўрғонтепа тумани')).toBe("Qo'rg'ontepa tumani");
    expect(cyrToLat('Ешлик')).toBe('Yeshlik');
    expect(cyrToLat('Чилпиқ қўрғони')).toBe("Chilpiq qo'rg'oni");
    expect(tidyName('HOTEL ASIA SAMARKAND')).toBe('Hotel Asia Samarkand');
  });
  it('tuman kaliti', () => {
    expect(districtKey("Qo‘rg‘ontepa tumani")).toBe(districtKey('Қўрғонтепа тумани'));
    expect(districtKey('Andijon shahar')).toBe('andijon');
  });
});

describe('OSM dump importi (tumanlar bilan)', () => {
  it('tumanlar faqat obyekt bo‘lsa yaratiladi, dublikat va oddiy masjid o‘tkaziladi', async () => {
    const r = await processRegionDump('toshkent-v', DUMP as any);
    expect(r.ok).toBe(3);
    const ds = (await query(`SELECT name_uz FROM districts ORDER BY name_uz`)).rows.map((x) => x.name_uz);
    expect(ds).toEqual(['Bo‘stonliq tumani', 'Qibray tumani']);
    const p = (await query(`SELECT p.name_uz, d.name_uz d FROM places p JOIN districts d ON d.id = p.district_id WHERE p.source = 'osm' ORDER BY 1`)).rows;
    expect(p).toEqual([
      { name_uz: 'Mountain Hostel', d: 'Bo‘stonliq tumani' },
      { name_uz: 'Paltov sharsharasi', d: 'Bo‘stonliq tumani' },
      { name_uz: 'Qibray bog‘i', d: 'Qibray tumani' },
    ]);
  });

  it('matndagi tuman nomi topiladi (kirill ham)', async () => {
    expect((await findDistrict('toshkent-v', 'Бўстонлиқ тумани'))?.name_uz).toBe('Bo‘stonliq tumani');
    expect(await findDistrict('toshkent-v', 'Chinoz tumani')).toBeNull();
  });
});

describe('reyestr kategoriyalari', () => {
  it('obyekt turi va nomidan', () => {
    expect(objectCategory('ziyorat turizm', 'Bibi seshanba ziyoratgohi')).toBe('ziyoratgoh');
    expect(objectCategory('madaniy-arxeologik turizm', "Ayoz qal'a")).toBe('tarixiy');
    expect(objectCategory('Tibbiyot va sog‘lomlashtirish turizmi', 'Shifo')).toBe('dam-olish');
    expect(objectCategory('', 'Shahar muzeyi')).toBe('muzey');
  });
  it('joylashtirish turi', () => {
    expect(hotelCategory('yotoqxona')).toBe('hostel');
    expect(hotelCategory('dam olish zonasi')).toBe('dam-olish');
    expect(hotelCategory('butik otel')).toBe('mehmonxona');
  });
});

describe('API: tumanlar, taxminiy joylashuv, qamrov', () => {
  it('tuman bo‘yicha filtr va ro‘yxat', async () => {
    await query(`UPDATE places SET status = 'published' WHERE source = 'osm'`);
    const ds = (await app.inject('/api/regions/toshkent-v/districts')).json();
    expect(ds.map((d: any) => d.count)).toEqual([2, 1]);
    const r = (await app.inject(`/api/places?district=${ds[0].slug}`)).json();
    expect(r.total).toBe(2);
    expect(r.items[0].district.name).toBe('Bo‘stonliq tumani');
  });

  it('tuman markazidagi (taxminiy) joy: navigator manzil bo‘yicha qidiradi, yaqin joylarga chiqmaydi', async () => {
    await recomputeDistrictCenters();
    const d = (await query(`SELECT id, lat, lon FROM districts WHERE name_uz = 'Bo‘stonliq tumani'`)).rows[0];
    await upsertPlace({ category: 'mehmon-uyi', region: 'toshkent-v', name_uz: 'Tog‘ etagi mehmon uyi', address: 'Yusufxona MFY',
      lat: d.lat, lon: d.lon, status: 'published', source: 'registry', source_ref: 'guesthouse:T1',
      district_id: d.id, location_precision: 'district', rooms: 4, beds: 10 });
    const p = (await app.inject('/api/places?q=Tog‘ etagi')).json().items[0];
    expect(p.locationPrecision).toBe('district');
    expect(p.rooms).toBe(4);
    expect(p.nav.yandex).toMatch(/^https:\/\/yandex\.uz\/maps\/\?text=/);
    expect(decodeURIComponent(p.nav.yandex)).toContain('Yusufxona MFY');
    const near = (await app.inject(`/api/places?lat=${d.lat}&lon=${d.lon}&radiusKm=1`)).json();
    expect(near.items.map((x: any) => x.slug)).not.toContain(p.slug);
  });

  it('qamrov hisoboti', async () => {
    expect((await app.inject('/api/admin/coverage')).statusCode).toBe(401);
    const rows = (await app.inject({ url: '/api/admin/coverage?target=2', headers: ADMIN })).json();
    const b = rows.find((x: any) => x.district_name === 'Bo‘stonliq tumani');
    expect(b).toMatchObject({ region: 'toshkent-v', attractions: 1, accommodation: 2, approx_location: 1, belowTarget: true });
  });
});
