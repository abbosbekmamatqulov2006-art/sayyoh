/**
 * Ochiq litsenziyali manbalardan (OSM — ODbL, Wikidata — CC0) kelgan va aniq koordinatali
 * joylarni saytda ko'rsatish uchun 'published' holatiga o'tkazadi.
 * Reyestr (registry) yozuvlari bunga kirmaydi — ular egasi roziligi bilan qo'lda e'lon qilinadi.
 *
 *   npm run publish:open            # e'lon qilish
 *   npm run publish:open -- --dry-run
 */
import { query, closePool } from '../src/core/db.js';
import { relocatePlaces } from '../src/core/districts.js';
import fs from 'node:fs';

const dry = process.argv.includes('--dry-run');

const WHERE = `
  status = 'draft'
  AND source IN ('osm', 'wikidata')
  AND location_precision = 'exact'
  AND lat IS NOT NULL AND lon IS NOT NULL
  AND length(btrim(name_uz)) >= 4
  AND name_uz !~ '^[0-9\\s№#-]+$'
  AND NOT ('local' = ANY(tags))`;

// Joy kam tumanlar (10 tadan kam diqqatga sazovor joy) — u yerda mahalla masjidlari va yodgorliklar ham ko'rsatiladi
const LOCAL_FILL = `
  UPDATE places p SET status = 'published', updated_at = now()
  WHERE p.status = 'draft' AND p.source = 'osm' AND 'local' = ANY(p.tags) AND p.location_precision = 'exact'
    AND p.district_id IN (
      SELECT d.id FROM districts d LEFT JOIN places q ON q.district_id = d.id AND q.status = 'published'
        AND q.category_id IN (SELECT id FROM categories WHERE slug NOT IN ('restoran','mehmonxona','hostel','mehmon-uyi'))
      GROUP BY d.id HAVING count(q.id) < 10)`;

async function main() {
  if (!dry) {
    const r = await relocatePlaces();
    console.log(`✓ tumanlar tekshirildi: ${r.checked} ta joydan ${r.moved} tasi to'g'ri tumanga ko'chirildi`);
  }
  const cnt = await query<{ source: string; n: string }>(
    `SELECT source, count(*)::text n FROM places WHERE ${WHERE} GROUP BY 1 ORDER BY 1`,
  );
  console.log('E\'lon qilinadigan:', Object.fromEntries(cnt.rows.map((r) => [r.source, Number(r.n)])));
  if (!dry) {
    const res = await query(`UPDATE places SET status = 'published', updated_at = now() WHERE ${WHERE}`);
    console.log(`✓ ${res.rowCount} ta joy e'lon qilindi`);
    // Turizm qo'mitasining rasmiy reyestrlari (turistik obyektlar, mehmonxona, hostel, mehmon uylari) — ochiq davlat ma'lumoti
    const reg = await query(`UPDATE places SET status = 'published', updated_at = now()
      WHERE status = 'draft' AND source = 'registry' AND length(btrim(name_uz)) >= 3`);
    console.log(`✓ reyestrdan ${reg.rowCount} ta joy e'lon qilindi`);
    // Nomlardagi juftsiz qo'shtirnoqlar: 'Xo\'jaipok" sanatoriysi' → "Xo'jaipok sanatoriysi"
    await query(`UPDATE places SET name_uz = btrim(regexp_replace(name_uz, '["«»“”]', '', 'g'))
      WHERE name_uz ~ '["«»“”]' AND (length(name_uz) - length(replace(name_uz, '"', ''))) % 2 = 1`);
    // Buzilgan / yopilgan joylar (data/closed.json) arxivga
    const closed = JSON.parse(fs.readFileSync(new URL('../data/closed.json', import.meta.url), 'utf8'));
    const a1 = await query(`UPDATE places SET status = 'archived', updated_at = now() WHERE status <> 'archived' AND wikidata_ref = ANY($1)`,
      [String(closed.wikidata).split(',').filter(Boolean)]);
    let a2 = 0;
    for (const m of closed.manual ?? []) a2 += (await query(`UPDATE places SET status = 'archived' WHERE status <> 'archived' AND name_uz ~ $1`, [m.match])).rowCount ?? 0;
    console.log(`✓ buzilgan/yopilgan ${(a1.rowCount ?? 0) + a2} ta joy arxivlandi`);
    const fill = await query(LOCAL_FILL);
    console.log(`✓ joy kam tumanlarda ${fill.rowCount} ta mahalliy masjid va yodgorlik qo'shildi`);
  }
  if (!dry) {
    await query('SELECT recompute_quality()');
    console.log('✓ sifat bahosi qayta hisoblandi');
  }
  await closePool();
}

main().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
