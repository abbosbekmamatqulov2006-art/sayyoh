"""Joy egasi RUXSAT BERGAN rasmiy saytlardan rasm va menyuni yig'ish.

Faqat rasmiy_saytlar.csv faylida "ruxsat_bormi" ustuni "ha" bo'lgan qatorlar olinadi.
Faqat shu saytning o'z sahifalari o'qiladi (boshqa domenlarga o'tilmaydi), robots.txt hurmat qilinadi,
so'rovlar orasida 1 soniya tanaffus. Faqat Python standart kutubxonasi kerak.

    python fetch_official.py rasmiy_saytlar.csv sayyoh_rasmiy

Natija: sayyoh_rasmiy/<joy_id>/ ichida rasmlar (img-1.jpg ...), menu.txt (narxli qatorlar),
menu-*.pdf (agar saytda bo'lsa) va manba.json (qaysi sahifadan olingani). Keyin papkani Claude'ga bering.
"""
import csv, json, os, re, sys, time, urllib.parse, urllib.request, urllib.robotparser
from html.parser import HTMLParser

UA = 'SayyohBot/0.1 (joy egasi ruxsati bilan; sayyoh loyihasi)'
MENU_WORDS = re.compile(r'(menu|menyu|меню|taom|kitchen|food|restoran|restaurant|price|narx|цены|rooms|xona|номер)', re.I)
PRICE = re.compile(r"(\d[\d\s.,]{2,})\s*(so.?m|сум|sum|uzs|000)", re.I)

class Page(HTMLParser):
    def __init__(self):
        super().__init__(); self.imgs = []; self.links = []; self.text = []; self.skip = 0
    def handle_starttag(self, tag, a):
        a = dict(a)
        if tag in ('script', 'style', 'noscript'): self.skip += 1
        if tag == 'meta' and a.get('property', a.get('name', '')) in ('og:image', 'twitter:image') and a.get('content'): self.imgs.insert(0, a['content'])
        if tag == 'img':
            src = a.get('data-src') or a.get('src') or ''
            if src and not src.startswith('data:'): self.imgs.append(src)
        if tag == 'a' and a.get('href'): self.links.append(a['href'])
    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript') and self.skip: self.skip -= 1
    def handle_data(self, d):
        if not self.skip and d.strip(): self.text.append(d.strip())

def get(url, robots):
    if robots and not robots.can_fetch(UA, url): return None, None
    time.sleep(1)
    try:
        req = urllib.request.Request(url, headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read(15_000_000), r.headers.get('content-type', '')
    except Exception:
        return None, None

def main(csv_path, out):
    rows = [r for r in csv.DictReader(open(csv_path, encoding='utf-8-sig')) if r.get('ruxsat_bormi', '').strip().lower() in ('ha', 'yes', 'да', '+', '1')]
    print(len(rows), "ta ruxsatli joy")
    for r in rows:
        site = r['rasmiy_sayt'].strip()
        if not site.startswith('http'): site = 'https://' + site
        host = urllib.parse.urlparse(site).netloc
        d = os.path.join(out, r['id']); os.makedirs(d, exist_ok=True)
        rp = urllib.robotparser.RobotFileParser(); rp.set_url(f'https://{host}/robots.txt')
        try: rp.read()
        except Exception: rp = None
        src = {'joy': r['nomi'], 'sayt': site, 'sahifalar': [], 'rasmlar': [], 'menyu': []}
        pages, seen = [site], set()
        imgs, menu_lines = [], []
        while pages and len(seen) < 6:
            u = pages.pop(0)
            if u in seen: continue
            seen.add(u)
            body, ct = get(u, rp)
            if not body: continue
            if 'pdf' in ct and MENU_WORDS.search(u):
                fn = f'menu-{len(src["menyu"]) + 1}.pdf'; open(os.path.join(d, fn), 'wb').write(body); src['menyu'].append({'fayl': fn, 'url': u}); continue
            if 'html' not in ct: continue
            p = Page(); p.feed(body.decode('utf-8', 'ignore')); src['sahifalar'].append(u)
            for im in p.imgs:
                full = urllib.parse.urljoin(u, im)
                if urllib.parse.urlparse(full).netloc.endswith(host.replace('www.', '')) and full not in imgs: imgs.append(full)
            for t in p.text:
                if PRICE.search(t) and len(t) < 200: menu_lines.append(t)
            for l in p.links:
                full = urllib.parse.urljoin(u, l).split('#')[0]
                if urllib.parse.urlparse(full).netloc == host and MENU_WORDS.search(full) and full not in seen: pages.append(full)
        n = 0
        for im in imgs:
            if n >= 8: break
            body, ct = get(im, rp)
            if not body or 'image' not in (ct or '') or len(body) < 30_000: continue
            n += 1; ext = 'png' if 'png' in ct else 'webp' if 'webp' in ct else 'jpg'
            fn = f'img-{n}.{ext}'; open(os.path.join(d, fn), 'wb').write(body); src['rasmlar'].append({'fayl': fn, 'url': im})
        if menu_lines:
            open(os.path.join(d, 'menu.txt'), 'w', encoding='utf-8').write('\n'.join(dict.fromkeys(menu_lines)))
        json.dump(src, open(os.path.join(d, 'manba.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f"{r['id']} {r['nomi'][:40]}: {n} rasm, {len(menu_lines)} narxli qator, {len(src['menyu'])} PDF")

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'sayyoh_rasmiy')
