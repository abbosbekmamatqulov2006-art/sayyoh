-- Tumanlar va reyestr ma'lumotlari

CREATE TABLE districts (
  id         SERIAL PRIMARY KEY,
  region_id  INT NOT NULL REFERENCES regions(id),
  slug       TEXT UNIQUE NOT NULL,
  name_uz    TEXT NOT NULL,
  name_ru    TEXT,
  name_en    TEXT,
  osm_ref    TEXT UNIQUE,              -- relation/123
  lat        DOUBLE PRECISION,         -- markazi (obyektlar o'rtachasi)
  lon        DOUBLE PRECISION
);
CREATE INDEX districts_region_idx ON districts (region_id);

ALTER TABLE places ADD COLUMN district_id INT REFERENCES districts(id);
-- exact: aniq nuqta; district: faqat tuman markazi ma'lum (manzil bo'yicha qidirib boriladi)
ALTER TABLE places ADD COLUMN location_precision TEXT NOT NULL DEFAULT 'exact'
  CHECK (location_precision IN ('exact', 'district'));
ALTER TABLE places ADD COLUMN rooms INT;
ALTER TABLE places ADD COLUMN beds INT;
ALTER TABLE places ADD COLUMN stars INT CHECK (stars IS NULL OR stars BETWEEN 1 AND 5);
ALTER TABLE places ADD COLUMN registry_ref TEXT;   -- masalan "hostel:0012-02"
CREATE INDEX places_district_idx ON places (district_id);

INSERT INTO categories (slug, name_uz, name_ru, name_en, icon, sort) VALUES
  ('hostel', 'Hostellar', 'Хостелы', 'Hostels', '🛏', 11),
  ('mehmon-uyi', 'Oilaviy mehmon uylari', 'Гостевые дома', 'Guest houses', '🏡', 12)
ON CONFLICT (slug) DO NOTHING;
