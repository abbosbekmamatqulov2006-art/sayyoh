import { query } from '../src/core/db.js';
import { migrate } from '../scripts/migrate.js';
import { seed } from '../scripts/seed.js';

/** Test bazasini noldan tayyorlash */
export async function resetDb() {
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  await seed();
}
