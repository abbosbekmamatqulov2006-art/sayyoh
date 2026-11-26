-- Restoran va kafelar menyusi: joy egasi yoki admin kiritadi
CREATE TABLE IF NOT EXISTS menu_items (
  id        SERIAL PRIMARY KEY,
  place_id  INT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  section   TEXT,
  name      TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  price     INT CHECK (price IS NULL OR price >= 0),
  sort      INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS menu_items_place_idx ON menu_items (place_id, sort);
