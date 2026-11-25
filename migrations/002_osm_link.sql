-- Ma'lumot manbasi va OSM bog'lanishi
ALTER TABLE places ADD COLUMN info_source TEXT;   -- joy haqidagi ma'lumot olingan sahifa
ALTER TABLE places ADD COLUMN osm_ref TEXT;       -- bog'langan OSM obyekti, masalan way/123

-- Nomlarni solishtirish uchun normallashtirish: kichik harf, apostroflar va tinish belgilarsiz
CREATE FUNCTION norm_name(s TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(regexp_replace(
           regexp_replace(lower(coalesce(s, '')), '[''ʻʼ`‘’"«»]', '', 'g'),
           '[^[:alnum:]]+', ' ', 'g'))
$$;
