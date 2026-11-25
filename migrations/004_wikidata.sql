-- Wikidata bog'lanishlari
ALTER TABLE districts ADD COLUMN wikidata_ref TEXT UNIQUE;
ALTER TABLE places ADD COLUMN wikidata_ref TEXT;
CREATE UNIQUE INDEX places_wikidata_ref_idx ON places (wikidata_ref) WHERE wikidata_ref IS NOT NULL AND status <> 'archived';
-- Bitta rasm ikki marta qo'shilmasligi uchun
CREATE UNIQUE INDEX place_photos_unique_idx ON place_photos (place_id, url);
