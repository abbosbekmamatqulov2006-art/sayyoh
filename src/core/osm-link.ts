/**
 * OSM importidan keyin:
 *  1) qo'lda kiritilgan (seed/ariza) joylarni OSM obyektiga bog'laydi — koordinata OSM'dan olinadi va tasdiqlanadi;
 *  2) shu joylarning OSM'dagi dublikatlarini arxivlaydi, moderator ikki marta ko'rmasligi uchun.
 * Moslik: bir hudud, 5 km ichida, nomlar o'xshashligi (pg_trgm) >= 0.45.
 */
import { query } from './db.js';

const SIM = `greatest(
  similarity(norm_name(s.name_uz), norm_name(o.name_uz)),
  similarity(norm_name(s.name_ru), norm_name(o.name_ru)),
  similarity(norm_name(s.name_en), norm_name(o.name_en)),
  similarity(norm_name(s.name_uz), norm_name(o.name_ru)))`;

export async function linkCuratedToOsm(opts: { minSimilarity?: number; maxKm?: number } = {}) {
  const minSim = opts.minSimilarity ?? 0.45;
  const maxKm = opts.maxKm ?? 5;

  // Har bir qo'lda kiritilgan joy uchun eng yaxshi OSM nomzodi
  const pairs = await query<{ sid: number; oid: number; sim: number; km: number; verified: boolean }>(
    `SELECT DISTINCT ON (s.id) s.id AS sid, o.id AS oid, ${SIM} AS sim,
            distance_km(s.lat, s.lon, o.lat, o.lon) AS km, s.coordinates_verified AS verified
     FROM places s
     JOIN places o ON o.source = 'osm' AND o.status <> 'archived' AND o.region_id = s.region_id
          AND o.lat BETWEEN s.lat - $2 / 111.0 AND s.lat + $2 / 111.0
          AND distance_km(s.lat, s.lon, o.lat, o.lon) <= $2
     WHERE s.source <> 'osm' AND s.status <> 'archived'
       AND length(norm_name(s.name_uz)) >= 4
       AND norm_name(s.name_uz) !~ '^(hostel|mehmonxona|hotel|oilaviy mehmon uyi|mehmon uyi|guest house|guest hause|masjid|park)$'
       AND ${SIM} >= $1
     ORDER BY s.id, ${SIM} DESC, distance_km(s.lat, s.lon, o.lat, o.lon) ASC`,
    [minSim, maxKm],
  );

  let moved = 0;
  for (const p of pairs.rows) {
    if (!p.verified) {
      await query(
        `UPDATE places s SET lat = o.lat, lon = o.lon, coordinates_verified = true, last_verified_at = now(),
                location_precision = 'exact', district_id = coalesce(s.district_id, o.district_id),
                osm_ref = o.source_ref,
                opening_hours = coalesce(s.opening_hours, o.opening_hours),
                website = coalesce(s.website, o.website),
                phone = coalesce(s.phone, o.phone),
                address = coalesce(s.address, o.address),
                updated_at = now()
         FROM places o WHERE s.id = $1 AND o.id = $2`,
        [p.sid, p.oid],
      );
      moved++;
    } else {
      await query(`UPDATE places SET osm_ref = coalesce(osm_ref, (SELECT source_ref FROM places WHERE id = $2)) WHERE id = $1`, [p.sid, p.oid]);
    }
    await query(`UPDATE places SET status = 'archived', updated_at = now() WHERE id = $1`, [p.oid]);
  }
  return { linked: pairs.rowCount ?? 0, coordinatesUpdated: moved };
}
