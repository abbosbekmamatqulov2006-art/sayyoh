import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upsertPlace } from '../src/core/admin.js';
import { closePool, query } from '../src/core/db.js';

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');

export async function seed({ places = true } = {}) {
  const ref = JSON.parse(fs.readFileSync(path.join(dataDir, 'reference.json'), 'utf8'));
  for (const [i, c] of ref.categories.entries()) {
    await query(
      `INSERT INTO categories (slug, name_uz, name_ru, name_en, icon, sort) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (slug) DO UPDATE SET name_uz=$2, name_ru=$3, name_en=$4, icon=$5, sort=$6`,
      [c.slug, c.name_uz, c.name_ru, c.name_en, c.icon, i],
    );
  }
  for (const [i, r] of ref.regions.entries()) {
    await query(
      `INSERT INTO regions (slug, name_uz, name_ru, name_en, sort) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (slug) DO UPDATE SET name_uz=$2, name_ru=$3, name_en=$4, sort=$5`,
      [r.slug, r.name_uz, r.name_ru, r.name_en, i],
    );
  }
  if (!places) return;
  const { places: items } = JSON.parse(fs.readFileSync(path.join(dataDir, 'places.seed.json'), 'utf8'));
  for (const p of items) {
    const osmRef = typeof p.coord_source === 'string' ? p.coord_source.match(/(node|way|relation)\/\d+/)?.[0] : undefined;
    await upsertPlace({ ...p, status: 'published', source: 'seed', source_ref: p.slug, osm_ref: osmRef ?? null });
  }
  console.log(`✓ ${ref.categories.length} kategoriya, ${ref.regions.length} hudud, ${items.length} joy`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  seed()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(closePool);
}
