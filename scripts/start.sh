#!/bin/sh
# Serverda ishga tushish: baza bo'sh bo'lsa, tayyor bazani (data/sayyoh.sql.gz) yuklaydi, so'ng migratsiya va ilova
set -e
if [ "$MODE" != "bot" ]; then
  N=$(psql "$DATABASE_URL" -tAc "SELECT to_regclass('public.places') IS NOT NULL" 2>/dev/null || echo f)
  if [ "$N" != "t" ]; then
    echo "Baza bo'sh — tayyor ma'lumotlar yuklanmoqda..."
    psql "$DATABASE_URL" -c "CREATE EXTENSION IF NOT EXISTS pg_trgm" || true
    gunzip -c data/sayyoh.sql.gz | psql -q "$DATABASE_URL"
  fi
  npx tsx scripts/migrate.ts
fi
exec npx tsx src/main.ts
