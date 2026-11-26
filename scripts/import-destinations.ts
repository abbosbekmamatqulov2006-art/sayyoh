/**
 * Qo'lda tanlangan mashhur qishloq va tabiat maskanlari (data/destinations.json).
 * Hudud va tuman koordinata bo'yicha saqlangan tuman chegaralaridan aniqlanadi.
 *   npm run import:destinations
 */
import fs from 'node:fs';
import { upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';
import { locate, makeShape, type Pt } from '../src/core/geo.js';

type Item = { name: string; category: string; lat: number; lon: number; osm: string; tags: string[]; suitable: string[]; desc: string };

async function main() {
  const items: Item[] = JSON.parse(fs.readFileSync(new URL('../data/destinations.json', import.meta.url), 'utf8')).items;
  const ds = await query<{ id: number; slug: string; geom: Pt[][] }>(
    `SELECT d.id, r.slug, d.geom FROM districts d JOIN regions r ON r.id = d.region_id WHERE d.geom IS NOT NULL`);
  const shapes = ds.rows.map((d) => makeShape({ id: d.id, region: d.slug }, d.geom));
  let n = 0;
  for (const it of items) {
    const sh = locate([it.lon, it.lat], shapes);
    if (!sh) { console.warn('  hududdan tashqarida:', it.name); continue; }
    await upsertPlace({
      category: it.category, region: sh.data.region, name_uz: it.name, description_uz: it.desc, lat: it.lat, lon: it.lon,
      tags: it.tags, suitable_for: it.suitable as any, status: 'published', coordinates_verified: true,
      source: 'curated', source_ref: it.osm, district_id: sh.data.id, location_precision: 'exact',
      info_source: `https://www.openstreetmap.org/${it.osm}`,
    } as any);
    n++;
  }
  console.log(`✓ ${n} ta mashhur maskan qo'shildi`);
  await closePool();
}
main().catch(async (e) => { console.error(e); await closePool(); process.exit(1); });
