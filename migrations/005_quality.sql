-- Tavsiya va ro'yxat tartibi uchun joy sifati bahosi (0–100), recompute_quality() bilan yangilanadi
ALTER TABLE places ADD COLUMN IF NOT EXISTS quality SMALLINT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION recompute_quality() RETURNS void LANGUAGE sql AS $$
  UPDATE places p SET quality = LEAST(100, GREATEST(0,
      CASE WHEN p.source = 'seed' THEN 40 ELSE 0 END
    + CASE WHEN EXISTS (SELECT 1 FROM place_photos ph WHERE ph.place_id = p.id) THEN 20 ELSE 0 END
    + CASE WHEN p.wikidata_ref IS NOT NULL THEN 10 ELSE 0 END
    + CASE WHEN 'heritage' = ANY(p.tags) THEN 15 ELSE 0 END
    + CASE WHEN coalesce(p.description_uz, '') <> '' THEN 10 ELSE 0 END
    + CASE WHEN coalesce(p.phone, '') <> '' THEN 5 ELSE 0 END
    + CASE WHEN coalesce(p.website, '') <> '' THEN 5 ELSE 0 END
    + CASE WHEN coalesce(p.opening_hours, '') <> '' THEN 3 ELSE 0 END
    + CASE WHEN p.coordinates_verified THEN 2 ELSE 0 END
    - CASE WHEN length(p.name_uz) > 60 THEN 15 ELSE 0 END
    - CASE WHEN p.name_uz ~ '^[0-9"«]' THEN 5 ELSE 0 END
  ))::smallint;
$$;

-- E'lon qilingan joylar bo'yicha tez-tez ishlatiladigan filtrlar uchun qisman indekslar
CREATE INDEX IF NOT EXISTS places_pub_rank_idx ON places (is_featured DESC, quality DESC, name_uz) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS places_pub_region_cat_idx ON places (region_id, category_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS places_pub_district_idx ON places (district_id, category_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS place_photos_place_idx ON place_photos (place_id, sort);

-- Reyestr nomlaridagi yulduzcha belgilarini tozalash: "Ratmina (15/30 ***)" → "Ratmina"
UPDATE places SET name_uz = btrim(regexp_replace(name_uz, '\s*\(?[0-9/ ]*\*[\*\- ]*\)?\s*$', ''))
 WHERE name_uz ~ '\*' AND length(btrim(regexp_replace(name_uz, '\s*\(?[0-9/ ]*\*[\*\- ]*\)?\s*$', ''))) >= 3;

SELECT recompute_quality();
