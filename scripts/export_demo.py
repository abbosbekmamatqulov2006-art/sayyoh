"""Statik demo uchun ma'lumot eksporti: e'lon qilingan joylar (places.json) va soddalashtirilgan hudud chegaralari (regions.json).
   python3 scripts/export_demo.py <chiqish_papkasi> [osm_hudud_fayllari_papkasi]   (DATABASE_URL yoki standart lokal baza)"""
import json, os, subprocess, sys
from shapely.geometry import Polygon, mapping
from shapely.ops import unary_union

out = sys.argv[1]
db = os.environ.get('DATABASE_URL', 'postgres://sayyoh:sayyoh@localhost/sayyoh')

def q(sql):
    r = subprocess.run(['psql', db, '-At', '-c', sql], capture_output=True, text=True, check=True)
    return json.loads(r.stdout or 'null')

places = q("""
SELECT json_agg(json_build_array(p.id, p.name_uz, c.slug, r.slug, d.name_uz,
  round(p.lat::numeric,5)::float8, round(p.lon::numeric,5)::float8, p.location_precision = 'exact',
  nullif(p.phone,''), nullif(p.website,''), nullif(p.telegram,''), nullif(p.instagram,''),
  nullif(p.opening_hours,''), p.price_min, p.price_max, nullif(p.price_note,''), p.quality,
  p.tags, p.suitable_for, left(coalesce(p.description_uz,''), 320), p.stars, nullif(p.address,''),
  (SELECT ph.license FROM place_photos ph WHERE ph.place_id = p.id ORDER BY ph.sort LIMIT 1))
  ORDER BY p.quality DESC, p.id)
FROM places p JOIN categories c ON c.id = p.category_id JOIN regions r ON r.id = p.region_id
LEFT JOIN districts d ON d.id = p.district_id WHERE p.status = 'published'""")
# Rasmiy bo'lmagan, lekin manbali kirish narxlari (data/prices.json) — joyning o'z narxi bo'lmasa qo'shiladi
pr = json.load(open(os.path.join(os.path.dirname(__file__), '..', 'data', 'prices.json')))['items']
pmap = {x['id']: x for x in pr}
for row in places:
    x = pmap.get(row[0])
    row.append(None)
    if x and row[13] is None:
        row[13], row[14], row[15], row[23] = x['min'], x.get('max'), f"{x['note']} · xorijliklar uchun, {x['date']}", x['src']
with open(os.path.join(out, 'places.json'), 'w') as f:
    f.write('[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in places) + '\n]\n')

meta = q("""SELECT json_build_object(
  'categories', (SELECT json_agg(json_build_array(slug, name_uz, icon) ORDER BY sort, id) FROM categories),
  'regions', (SELECT json_agg(json_build_array(slug, name_uz) ORDER BY sort, id) FROM regions))""")
# Chegaralar OSM hudud fayllaridan olinadi (bazada faqat ichida joy bor tumanlar saqlanadi)
import glob, re
osm_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.expanduser('~/osm/regions')
by, dfeats = {}, []
for path in sorted(glob.glob(os.path.join(osm_dir, 'sayyoh_osmv3_*.json'))):
    slug = re.search(r'sayyoh_osmv3_(.+)\.json$', path).group(1)
    for e in json.load(open(path))['elements']:
        if e.get('type') != 'relation' or 'members' not in e or e.get('tags', {}).get('admin_level') != '6':
            continue
        dp = []
        for m in e['members']:
            ring = [(g['lon'], g['lat']) for g in m.get('geometry', [])]
            if len(ring) >= 4:
                p = Polygon(ring)
                dp.append(p if p.is_valid else p.buffer(0))
        if not dp:
            continue
        g = unary_union(dp)
        by.setdefault(slug, []).append(g)
        t = e['tags']
        dfeats.append({'type': 'Feature', 'properties': {'r': slug, 'n': t.get('name:uz') or t.get('name')},
                       'geometry': json.loads(json.dumps(mapping(g.simplify(0.004, preserve_topology=True)), default=list))})
feats = []
for slug, polys in by.items():
    g = unary_union(polys).buffer(0.004).buffer(-0.004).simplify(0.012, preserve_topology=True)
    feats.append({'type': 'Feature', 'properties': {'slug': slug},
                  'geometry': json.loads(json.dumps(mapping(g), default=list))})
def rnd(o):
    if isinstance(o, float): return round(o, 3)
    if isinstance(o, (list, tuple)): return [rnd(x) for x in o]
    if isinstance(o, dict): return {k: rnd(v) for k, v in o.items()}
    return o
meta['geo'] = rnd({'type': 'FeatureCollection', 'features': feats})
meta['districts'] = rnd({'type': 'FeatureCollection', 'features': dfeats})
with open(os.path.join(out, 'meta.json'), 'w') as f:
    json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))
print(len(places), 'joy;', len(feats), 'hudud,', len(dfeats), 'tuman chegarasi')
