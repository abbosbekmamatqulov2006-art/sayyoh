import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, query } from '../src/core/db.js';
import { upsertDistrict } from '../src/core/districts.js';
import { importDistricts, importPlaces } from '../scripts/import-wikidata.js';
import { resetDb } from './helpers.js';

beforeAll(resetDb);
afterAll(closePool);

describe('Wikidata importi', () => {
  it('tumanlar yaratiladi, keyin OSM tumani shu yozuvga bog‘lanadi (dublikat yo‘q)', async () => {
    const { map, created } = await importDistricts([
      { qid: 'Q1', region: 'samarqand', name_uz: 'Urgut tumani', name_en: 'Urgut District', lat: 39.4, lon: 67.25 },
      { qid: 'Q2', region: 'samarqand', name_en: 'Samarkand', name_ru: 'Самарканд', lat: 39.65, lon: 66.96 },
    ]);
    expect(created).toBe(2);
    const osmId = await upsertDistrict('samarqand', 'relation/555', { name: 'Urgut tumani', admin_level: '6' });
    expect(osmId).toBe(map.get('Q1'));
    const n = (await query(`SELECT count(*)::int n FROM districts WHERE name_uz ILIKE 'Urgut%'`)).rows[0].n;
    expect(n).toBe(1);
  });

  it('mavjud joy boyitiladi (rasm, havola), yangisi draft bo‘lib yaratiladi', async () => {
    const { map } = await importDistricts([{ qid: 'Q1', region: 'samarqand', name_uz: 'Urgut tumani', lat: 39.4, lon: 67.25 }]);
    const photo = { url: 'https://upload.wikimedia.org/x.jpg', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', author: 'Ali', license: 'CC BY-SA 4.0' };
    const s = await importPlaces([
      // Seed'dagi "Registon maydoni" bilan bir xil joy — yangi joy yaratilmasligi kerak
      { qid: 'Q100', category: 'tarixiy', region: 'samarqand', district_qid: null, lat: 39.6547, lon: 66.9757,
        name_uz: 'Registon maydoni', name_en: 'Registan', desc_en: 'square in Samarkand', photo },
      { qid: 'Q101', category: 'park', region: 'samarqand', district_qid: 'Q1', lat: 39.33, lon: 67.41,
        name_ru: 'Сад Коштепа', heritage: true },
    ], map);
    expect(s).toMatchObject({ created: 1, enriched: 1, photos: 1 });
    const reg = (await query(`SELECT p.wikidata_ref, p.description_en, ph.author, ph.license FROM places p
                               JOIN place_photos ph ON ph.place_id = p.id WHERE p.slug = 'registon-maydoni'`)).rows[0];
    expect(reg).toMatchObject({ wikidata_ref: 'Q100', description_en: 'square in Samarkand', author: 'Ali — Wikimedia Commons' });
    expect(reg.license).toContain('CC BY-SA 4.0');
    const p = (await query(`SELECT p.name_uz, p.status, p.tags, d.name_uz d FROM places p JOIN districts d ON d.id = p.district_id
                             WHERE p.wikidata_ref = 'Q101'`)).rows[0];
    expect(p).toMatchObject({ name_uz: 'Sad Koshtepa', status: 'draft', tags: ['heritage'], d: 'Urgut tumani' });
  });
});
