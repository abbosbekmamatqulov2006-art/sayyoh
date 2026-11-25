import pg from 'pg';
import { config } from './config.js';

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  return pool;
}

/** Testlar uchun: boshqa bazaga ulanish */
export function setPool(p: pg.Pool) {
  pool = p;
}

export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  return getPool().query<T>(text, params);
}

export async function closePool() {
  if (pool) await pool.end();
  pool = null;
}
