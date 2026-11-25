-- Sayyoh: boshlang'ich sxema
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE regions (
  id        SERIAL PRIMARY KEY,
  slug      TEXT UNIQUE NOT NULL,
  name_uz   TEXT NOT NULL,
  name_ru   TEXT,
  name_en   TEXT,
  sort      INT NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id        SERIAL PRIMARY KEY,
  slug      TEXT UNIQUE NOT NULL,
  name_uz   TEXT NOT NULL,
  name_ru   TEXT,
  name_en   TEXT,
  icon      TEXT,
  sort      INT NOT NULL DEFAULT 0
);

CREATE TABLE partners (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('tour_operator', 'venue_owner', 'guide')),
  name        TEXT NOT NULL,
  phone       TEXT,
  telegram    TEXT,
  website     TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'blocked')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE places (
  id                    SERIAL PRIMARY KEY,
  slug                  TEXT UNIQUE NOT NULL,
  category_id           INT NOT NULL REFERENCES categories(id),
  region_id             INT NOT NULL REFERENCES regions(id),
  name_uz               TEXT NOT NULL,
  name_ru               TEXT,
  name_en               TEXT,
  description_uz        TEXT,
  description_ru        TEXT,
  description_en        TEXT,
  address               TEXT,
  lat                   DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN 37 AND 46),
  lon                   DOUBLE PRECISION NOT NULL CHECK (lon BETWEEN 55 AND 74),
  phone                 TEXT,
  website               TEXT,
  telegram              TEXT,
  instagram             TEXT,
  -- narxlar so'mda; null = noma'lum, 0 = bepul
  price_min             INT CHECK (price_min IS NULL OR price_min >= 0),
  price_max             INT CHECK (price_max IS NULL OR price_max >= 0),
  price_note            TEXT,
  opening_hours         TEXT,
  tags                  TEXT[] NOT NULL DEFAULT '{}',
  -- family, kids, couples, friends, solo, elderly
  suitable_for          TEXT[] NOT NULL DEFAULT '{}',
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'published', 'archived')),
  coordinates_verified  BOOLEAN NOT NULL DEFAULT false,
  source                TEXT NOT NULL DEFAULT 'manual',
  source_ref            TEXT,
  partner_id            INT REFERENCES partners(id),
  is_featured           BOOLEAN NOT NULL DEFAULT false,
  featured_until        TIMESTAMPTZ,
  last_verified_at      TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, source_ref)
);

CREATE INDEX places_status_category_idx ON places (status, category_id);
CREATE INDEX places_region_idx ON places (region_id);
CREATE INDEX places_tags_idx ON places USING GIN (tags);
CREATE INDEX places_suitable_idx ON places USING GIN (suitable_for);
CREATE INDEX places_latlon_idx ON places (lat, lon);
CREATE INDEX places_name_trgm_idx ON places USING GIN (
  (coalesce(name_uz,'') || ' ' || coalesce(name_ru,'') || ' ' || coalesce(name_en,'')) gin_trgm_ops
);

CREATE TABLE place_photos (
  id        SERIAL PRIMARY KEY,
  place_id  INT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  url       TEXT NOT NULL,
  author    TEXT,
  license   TEXT,
  sort      INT NOT NULL DEFAULT 0
);

CREATE TABLE tours (
  id             SERIAL PRIMARY KEY,
  partner_id     INT NOT NULL REFERENCES partners(id),
  title_uz       TEXT NOT NULL,
  description_uz TEXT,
  region_id      INT REFERENCES regions(id),
  price          INT,
  duration_days  INT,
  place_ids      INT[] NOT NULL DEFAULT '{}',
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'archived')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Joy egalari / foydalanuvchilar yuborgan yangi joylar (moderatsiyaga)
CREATE TABLE submissions (
  id           SERIAL PRIMARY KEY,
  payload      JSONB NOT NULL,
  contact      TEXT NOT NULL,
  channel      TEXT NOT NULL DEFAULT 'web',
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note  TEXT,
  place_id     INT REFERENCES places(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at  TIMESTAMPTZ
);

-- Hamkorlarga statistika uchun: ko'rishlar, yo'l so'rash, qo'ng'iroq
CREATE TABLE events (
  id          BIGSERIAL PRIMARY KEY,
  place_id    INT REFERENCES places(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('view', 'route_click', 'call_click', 'recommended')),
  channel     TEXT NOT NULL CHECK (channel IN ('web', 'bot')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX events_place_kind_idx ON events (place_id, kind, created_at);

CREATE TABLE bot_users (
  telegram_id  BIGINT PRIMARY KEY,
  lang         TEXT NOT NULL DEFAULT 'uz',
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ikki nuqta orasidagi masofa (km), Haversine formulasi.
-- PostGIS shart emas: istalgan boshqariladigan Postgres'da ishlaydi.
CREATE FUNCTION distance_km(lat1 DOUBLE PRECISION, lon1 DOUBLE PRECISION,
                            lat2 DOUBLE PRECISION, lon2 DOUBLE PRECISION)
RETURNS DOUBLE PRECISION LANGUAGE sql IMMUTABLE AS $$
  SELECT 2 * 6371 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2)
  ))
$$;
