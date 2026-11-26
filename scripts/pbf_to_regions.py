"""
Geofabrik'ning uzbekistan-latest.osm.pbf faylidan har bir hudud uchun sayyoh_osmv3_<hudud>.json yaratadi
(Overpass v3 so'rovi bilan bir xil format): tuman chegaralari (geometriya bilan) + turistik obyektlar.

  python3 scripts/pbf_to_regions.py uzbekistan-latest.osm.pbf <chiqish_papkasi>
  npm run import:osm -- --from-dir <chiqish_papkasi>
"""
import json, re, sys, os
import osmium
from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.prepared import prep
from shapely.ops import polygonize, unary_union
from shapely.geometry import LineString

REGION_EN = {
  'Tashkent': 'toshkent-sh', 'Tashkent Region': 'toshkent-v', 'Samarqand Region': 'samarqand', 'Bukhara Region': 'buxoro',
  'Xorazm Region': 'xorazm', 'Karakalpakstan': 'qoraqalpogiston', 'Republic of Karakalpakstan': 'qoraqalpogiston', 'Andijan Region': 'andijon', 'Fergana Region': 'fargona',
  'Namangan Region': 'namangan', 'Qashqadaryo Region': 'qashqadaryo', 'Surxondaryo Region': 'surxondaryo',
  'Jizzakh Region': 'jizzax', 'Sirdaryo Region': 'sirdaryo', 'Navoiy Region': 'navoiy',
}
TOURISM = re.compile(r'^(museum|attraction|zoo|theme_park|viewpoint|hotel|guest_house|hostel|motel|camp_site|chalet|apartment)$')
LEISURE = re.compile(r'^(park|garden|water_park|resort|nature_reserve|amusement_arcade)$')
NATURAL = re.compile(r'^(waterfall|peak|cave_entrance|spring|beach)$')

def is_poi(t):
    if 'name' not in t: return False
    return bool(TOURISM.match(t.get('tourism', '')) or LEISURE.match(t.get('leisure', '')) or 'historic' in t
                or t.get('amenity') in ('place_of_worship', 'restaurant', 'cafe') or NATURAL.match(t.get('natural', ''))
                or t.get('boundary') == 'national_park')

class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.pois = []; self.admin = []; self.seen = set()
    def node(self, n):
        t = dict(n.tags)
        if is_poi(t) and n.location.valid():
            self.pois.append({'type': 'node', 'id': n.id, 'lat': n.location.lat, 'lon': n.location.lon, 'tags': t})
    def way(self, w):
        if w.is_closed(): return  # yopiq yo'llar area() orqali keladi
        t = dict(w.tags)
        if not is_poi(t): return
        pts = [(nd.lat, nd.lon) for nd in w.nodes if nd.location.valid()]
        if pts:
            self.pois.append({'type': 'way', 'id': w.id, 'center': {'lat': sum(p[0] for p in pts) / len(pts), 'lon': sum(p[1] for p in pts) / len(pts)}, 'tags': t})
    def area(self, a):
        t = dict(a.tags)
        otype = 'way' if a.from_way() else 'relation'
        oid = a.orig_id()
        rings = []
        for outer in a.outer_rings():
            rings.append([(nd.lon, nd.lat) for nd in outer])
        if not rings: return
        if t.get('boundary') == 'administrative' and t.get('admin_level') in ('3', '4', '6') and otype == 'relation':
            self.admin.append({'id': oid, 'tags': t, 'rings': rings})
        if is_poi(t) and (otype, oid) not in self.seen:
            self.seen.add((otype, oid))
            big = max(rings, key=len)
            try:
                c = Polygon(big).representative_point()
                self.pois.append({'type': otype, 'id': oid, 'center': {'lat': c.y, 'lon': c.x}, 'tags': t})
            except Exception:
                pass

def fallback_regions(pbf, missing):
    want = {}
    class R(osmium.SimpleHandler):
        def relation(self, r):
            t = dict(r.tags)
            slug = REGION_EN.get(t.get('name:en', ''))
            if t.get('boundary') == 'administrative' and slug in missing:
                want[slug] = {m.ref for m in r.members if m.type == 'w'}
    R().apply_file(pbf)
    ways = {}
    allw = set().union(*want.values()) if want else set()
    class W(osmium.SimpleHandler):
        def way(self, w):
            if w.id in allw:
                pts = [(nd.lon, nd.lat) for nd in w.nodes if nd.location.valid()]
                if len(pts) >= 2: ways[w.id] = LineString(pts)
    W().apply_file(pbf, locations=True, idx='flex_mem')
    out = {}
    for slug, ids in want.items():
        lines = [ways[i] for i in ids if i in ways]
        polys = list(polygonize(unary_union(lines)))
        if polys:
            geom = unary_union(polys)
            out[slug] = prep(geom)
            print(f'  zaxira chegara: {slug} — {len(lines)}/{len(ids)} chiziq, {len(polys)} poligon, maydon {geom.area:.2f}')
    return out

def shape(rings):
    polys = [Polygon(r) for r in rings if len(r) >= 4]
    polys = [p if p.is_valid else p.buffer(0) for p in polys]
    return MultiPolygon([g for p in polys for g in (p.geoms if hasattr(p, 'geoms') else [p])])

def main(pbf, out):
    h = H()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    print('obyektlar:', len(h.pois), 'chegaralar:', len(h.admin))
    regions = {}
    for b in h.admin:
        if b['tags'].get('admin_level') in ('3', '4'):
            slug = REGION_EN.get(b['tags'].get('name:en', ''))
            if slug: regions[slug] = prep(shape(b['rings']))
    missing = set(REGION_EN.values()) - set(regions)
    if missing:
        # Zaxira: area yig'ilmagan hududlar chegarasini a'zo chiziqlardan poligonlab tiklaymiz
        regions.update(fallback_regions(pbf, missing))
        missing = set(REGION_EN.values()) - set(regions)
    print('hududlar:', len(regions), 'topilmadi:', missing)
    # Toshkent shahri viloyat ichida joylashgan: avval shaharni tekshiramiz
    order = ['toshkent-sh'] + [r for r in regions if r != 'toshkent-sh']
    def region_of(lat, lon):
        p = Point(lon, lat)
        for r in order:
            if r in regions and regions[r].contains(p): return r
        return None
    out_el = {r: [] for r in regions}
    for b in h.admin:
        if b['tags'].get('admin_level') != '6': continue
        try:
            rp = shape(b['rings']).representative_point()
        except Exception:
            continue
        r = region_of(rp.y, rp.x)
        if not r: continue
        out_el[r].append({'type': 'relation', 'id': b['id'], 'tags': b['tags'],
                          'members': [{'type': 'way', 'role': 'outer', 'geometry': [{'lat': y, 'lon': x} for x, y in ring]} for ring in b['rings']]})
    n_out = 0
    for p in h.pois:
        lat = p.get('lat', p.get('center', {}).get('lat')); lon = p.get('lon', p.get('center', {}).get('lon'))
        r = region_of(lat, lon)
        if r: out_el[r].append(p); n_out += 1
    os.makedirs(out, exist_ok=True)
    for r, els in out_el.items():
        with open(os.path.join(out, f'sayyoh_osmv3_{r}.json'), 'w') as f:
            json.dump({'elements': els, 'source': 'OpenStreetMap contributors (ODbL), Geofabrik extract'}, f, ensure_ascii=False)
        d = sum(1 for e in els if e['type'] == 'relation' and 'members' in e)
        print(f'  {r}: {len(els) - d} obyekt, {d} tuman')
    print('jami hududga tushgan obyekt:', n_out)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
