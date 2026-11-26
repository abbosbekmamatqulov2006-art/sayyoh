"""fetch_official.py natijasini (sayyoh_rasmiy/<id>/...) demo to'plamlariga qo'shadi.
Rasmlar: c/N.json (360px muqova), g/N.json (640px galereya), photos.json'da manba: "Rasmiy sayt, egasi ruxsati bilan".
Menyu: menu.txt'dagi narxli qatorlar -> m.json.
    python3 import_official.py sayyoh_rasmiy ../demo
"""
import base64, io, json, os, re, sys, urllib.parse
from PIL import Image

src, demo = sys.argv[1], sys.argv[2]
PH = json.load(open(f'{demo}/photos.json'))
nxt = lambda d: max([int(x.split('.')[0]) for x in os.listdir(f'{demo}/{d}')] + [-1]) + 1
ci, gi = nxt('c'), nxt('g')
cpack, gpack, menus = {}, {}, {}
if os.path.exists(f'{demo}/m.json'): menus = json.load(open(f'{demo}/m.json'))
PRICE = re.compile(r'(\d[\d\s.,]{2,})\s*(so[\'ʻ’]?m|сум|sum|uzs)', re.I)

def jpg(path, w, q):
    im = Image.open(path).convert('RGB'); im.thumbnail((w, w * 3 // 2)); b = io.BytesIO(); im.save(b, 'JPEG', quality=q, optimize=True)
    return base64.b64encode(b.getvalue()).decode()

def flush(force=False):
    global ci, gi, cpack, gpack
    if cpack and (force or len(cpack) >= 60): json.dump(cpack, open(f'{demo}/c/{ci}.json', 'w')); ci += 1; cpack = {}
    if gpack and (force or sum(map(len, gpack.values())) > 6_000_000): json.dump(gpack, open(f'{demo}/g/{gi}.json', 'w')); gi += 1; gpack = {}

def ahash(path):
    im = Image.open(path).convert('L').resize((12, 12)); px = list(im.getdata()); m = sum(px) / len(px)
    return ''.join('1' if p > m else '0' for p in px)

def photo_like(path):
    # Logo, ikonka, banner va bir rangli fonlarni chiqarib tashlash
    im = Image.open(path)
    w, h = im.size
    if min(w, h) < 300 or max(w, h) / min(w, h) > 2.6: return False
    q = im.convert('RGB').resize((96, 96)).quantize(32)
    hist = sorted(q.histogram(), reverse=True)
    total = 96 * 96
    return hist[0] / total < 0.35 and sum(1 for c in hist if c > total * 0.005) >= 12

# Bir nechta joyda takrorlangan rasm — agregator sayt yoki umumiy shablon, joyning o'zini ko'rsatmaydi
seen = {}
for pid in os.listdir(src):
    mf = os.path.join(src, pid, 'manba.json')
    if not os.path.exists(mf): continue
    for r in json.load(open(mf, encoding='utf-8'))['rasmlar']:
        try: seen.setdefault(ahash(os.path.join(src, pid, r['fayl'])), set()).add(pid)
        except Exception: pass
shared = {k for k, v in seen.items() if len(v) > 1}

added = 0
for pid in sorted(os.listdir(src)):
    d = os.path.join(src, pid); mf = os.path.join(d, 'manba.json')
    if not os.path.exists(mf): continue
    m = json.load(open(mf, encoding='utf-8')); host = urllib.parse.urlparse(m['sayt']).netloc.replace('www.', '')
    good = []
    for r in m['rasmlar']:
        try:
            p = os.path.join(d, r['fayl'])
            if ahash(p) not in shared and photo_like(p): good.append(r)
        except Exception: pass
    if len(good) >= 2:
        old = PH.get(pid)
        # Commons rasmlari bor joyda rasmiy rasmlar ularga qo'shilmaydi (to'plam indekslari bitta) — faqat rasmi yo'q joylarga
        if not old:
            cpack[pid] = jpg(os.path.join(d, good[0]['fayl']), 360, 72)
            for n, r in enumerate(good[:6]): gpack[f'{pid}-{n}'] = jpg(os.path.join(d, r['fayl']), 640, 74)
            PH[pid] = {'c': ci, 'g': gi, 'a': [[f'Rasmiy sayt: {host}', 'Egasi ruxsati bilan', r['url']] for r in good[:6]]}
            added += 1; flush()
    t = os.path.join(d, 'menu.txt')
    if os.path.exists(t) and pid not in menus:
        items = []
        for line in open(t, encoding='utf-8'):
            mm = PRICE.search(line)
            if not mm: continue
            name = line[:mm.start()].strip(' -—:–.\t')
            price = int(re.sub(r'\D', '', mm.group(1)) or 0)
            if 2 < len(name) < 80 and 1000 <= price <= 2_000_000: items.append({'sec': '', 'name': name, 'price': price})
        if len(items) >= 3: menus[pid] = {'items': items[:120], 'at': 0, 'src': m['sayt']}
flush(True)
json.dump(PH, open(f'{demo}/photos.json', 'w'), separators=(',', ':'))
json.dump(menus, open(f'{demo}/m.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(f'{added} ta joyga rasm, {len(menus)} ta menyu')
