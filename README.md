# Sayyoh — O'zbekiston sayohat platformasi (MVP)

O'zbekistondagi qadamjolar, tarixiy obidalar, ziyoratgohlar, tabiat, bog'lar, hayvonot bog'lari, ko'ngilochar joylar,
restoran va mehmonxonalarni bitta tizimda jamlaydi. Ichida: AI tavsiya, navigatorga yo'naltirish, Telegram bot,
joy egalari uchun ariza va moderatsiya.

> "Sayyoh" — ishchi nom, keyin o'zgartirish mumkin.

## Tarkibi

| Qism | Texnologiya | Fayl |
|---|---|---|
| API | Node.js 20+, TypeScript, Fastify 5 | `src/api/server.ts` |
| Ma'lumotlar bazasi | PostgreSQL 14+ (PostGIS shart emas) | `migrations/` |
| AI tavsiya | Claude API (ixtiyoriy) + kalit so'z zaxira rejimi | `src/ai/` |
| Telegram bot | grammY | `src/bot/` |
| Sayt | Oddiy HTML + Leaflet xarita | `public/` |
| Ma'lumot importi | OpenStreetMap (Overpass API) | `scripts/import-osm.ts` |

## Ishga tushirish (lokal)

```bash
npm install
cp .env.example .env          # DATABASE_URL, ADMIN_TOKEN, TELEGRAM_BOT_TOKEN ni to'ldiring
npm run migrate               # jadvallarni yaratadi
npm run seed                  # 11 kategoriya, 14 hudud, 115 ta joy
npm run dev                   # API + bot: http://localhost:3000
```

Docker bilan (Postgres ham birga):

```bash
docker compose up -d --build
docker compose exec app npm run migrate
docker compose exec app npm run seed
```

Testlar (alohida `sayyoh_test` bazasi kerak):

```bash
createdb sayyoh_test
npm test
```

## Rejimlar

`MODE=api` — faqat sayt va API, `MODE=bot` — faqat bot, `MODE=all` — ikkalasi bitta jarayonda.

## AI tavsiya qanday ishlaydi

1. Foydalanuvchi erkin yozadi: *"4 kishimiz, 2 ta bola, 300 ming so'mgacha, Toshkent atrofida"*.
2. Matn tuzilgan filtrga aylantiriladi: kategoriya, hudud, kimlar uchun, byudjet, teglar, "yaqinimda".
   `ANTHROPIC_API_KEY` bo'lsa Claude qiladi, bo'lmasa yoki xato bersa — kalit so'zlar bo'yicha qoidalar (uz/ru/en, o'zbek kirill ham).
3. Filtr bo'yicha **faqat bizning bazadan** joy tanlanadi, mos kelishi bo'yicha saralanadi.
4. Mos joy kam bo'lsa, shartlar bosqichma-bosqich yumshatiladi (avval yaqin kategoriyalar). Aniq aytilgan hudud
   faqat umuman natija bo'lmasa yumshatiladi.
5. Javob matnini AI faqat topilgan joylar asosida yozadi — o'zidan joy, narx yoki telefon o'ylab topmaydi.

## API

Ommaviy:

| Metod | Yo'l | Izoh |
|---|---|---|
| GET | `/api/categories?lang=uz` | soni bilan |
| GET | `/api/regions?lang=ru` | soni bilan |
| GET | `/api/places` | `q, category, region, tags, suitable, maxPrice, free, lat, lon, radiusKm, limit, offset, lang` |
| GET | `/api/places/:slug` | tafsilot + navigator havolalari |
| POST | `/api/recommend` | `{ text, lat?, lon?, lang?, limit? }` |
| POST | `/api/submissions` | joy egasi arizasi → moderatsiyaga |
| POST | `/api/events` | `{ placeId, kind: route_click \| call_click }` |
| GET | `/go/:id/:provider` | google / yandex / twoGis ga yo'naltiradi va bosishni hisoblaydi |

Admin (`Authorization: Bearer $ADMIN_TOKEN`):

| Metod | Yo'l |
|---|---|
| GET | `/api/admin/places?status=draft` |
| POST | `/api/admin/places` |
| PATCH | `/api/admin/places/:id` — masalan `{"coordinates_verified": true, "phone": "..."}` |
| GET | `/api/admin/places/:id/stats` — 30 kunlik ko'rish / yo'l / qo'ng'iroq |
| GET | `/api/admin/submissions` |
| POST | `/api/admin/submissions/:id/approve` va `/reject` |

## Ma'lumot yig'ish

**Boshlang'ich ro'yxat** (`data/places.seed.json`): barcha 14 hudud bo'yicha 115 ta asosiy joy — UNESCO va dastlabki
ro'yxat obyektlari, viloyatlarning asosiy ziyoratgohlari, muzeylari, tabiat maskanlari. Har bir joyda `info_source`
(ma'lumot olingan sahifa) bor. 14 tasining koordinatasi OpenStreetMap'dan olingan va tasdiqlangan (`coord_source`),
qolganlari taxminiy, lekin hammasi viloyat chegarasi ichida ekani tekshirilgan.

**OpenStreetMap importi** — bu yerda asosiy hajm keladi (parklar, mehmonxonalar, muzeylar, sharsharalar, restoranlar):

```bash
npm run import:osm -- --all --dry-run      # avval: har bir hududda nechta obyekt chiqishini ko'rish
npm run import:osm -- --all                # barcha 14 hudud (so'rovlar orasida 10 s tanaffus)
npm run import:osm -- --all --with-food    # restoran va kafelar ham
npm run import:osm -- --region samarqand   # bitta hudud
npm run import:osm -- --link-only          # faqat bog'lash qadami
```

- OSM'dan kelgan joylar `draft` holatida tushadi. `npm run publish:open` aniq koordinatali OSM/Wikidata joylarini
  `published` qiladi (ochiq litsenziya); reyestr yozuvlari esa egasi tasdiqlaguncha `draft` qoladi.
- "Masjid", "Park" kabi umumiy nomli obyektlar o'tkazib yuboriladi; teglar va "kimlar uchun" OSM teglaridan to'ldiriladi.
- Import oxirida **bog'lash** ishlaydi: qo'lda kiritilgan joy bir hududda, 5 km ichida va nomi o'xshash OSM obyekti
  topilsa, koordinatasi OSM'dan olinib tasdiqlanadi, OSM dublikati arxivlanadi.
- Saytda "© OpenStreetMap contributors" yozuvi turishi shart (ODbL).

### Rasmiy reyestrlar (Turizm qo'mitasi)

`data/registry/` — Turizm qo'mitasining 2026-yil avgust holatidagi PDF reyestrlaridan ajratilgan ma'lumotlar
([manba](https://gov.uz/oz/uzbektourism/sections/oilaviy-mehmon-uylari-reyestri)):

| Fayl | Nima | Soni |
|---|---|---|
| `objects.json` | Turistik yo'nalish obyektlarining yagona reyestri (koordinata, ish vaqti, tavsif) | 356 |
| `hotels.json` | Sertifikatlangan joylashtirish vositalari (xona, o'rin, yulduz) | 1 608 |
| `hostels.json` | Hostellar yagona reyestri (faoliyatini to'xtatganlar chiqarilgan) | 1 259 |
| `guesthouses.json` | Oilaviy mehmon uylari reyestri | 4 439 |

Egasining F.I.O., STIR va shaxsiy e-mail manzillari olinmagan; shaxs ismi bilan atalgan mehmon uylari
"Oilaviy mehmon uyi" deb nomlangan. Hammasi `draft` holatida import qilinadi — telefon va ma'lumotlarni
joy egasi bilan tasdiqlagandan keyin e'lon qiling.

```bash
npm run import:registry                       # OSM importidan KEYIN ishga tushiring (tumanlar OSM'dan keladi)
```

Reyestrda koordinata bo'lmasa, joy OSM'dagi shu tumandagi o'xshash nomli obyektga bog'lanadi; topilmasa,
tuman markazi qo'yiladi (`location_precision = 'district'`). Bunday joylar xaritada ko'rsatilmaydi va
navigator tugmalari manzil bo'yicha qidiradi.

### Wikidata va Wikimedia Commons

`data/wikidata/` — Wikidata'dan (CC0) olingan 173 ta tuman (markaz koordinatasi bilan) va 2 018 ta joy: tarixiy obidalar,
ziyoratgohlar, muzeylar, tabiat obyektlari. 744 tasida Wikimedia Commons'dan erkin litsenziyali rasm bor
(CC0, CC BY, CC BY-SA, Public domain). Muallif va litsenziya `place_photos.author/license` da saqlanadi va
saytda hamda botda rasm ostida ko'rsatiladi — CC BY/BY-SA litsenziyasi shuni talab qiladi.

Butun importni bir buyruqda (tartib muhim):

```bash
OSM_DIR=~/Downloads npm run import:all   # migrate → seed → wikidata → osm → reyestrlar → publish:open
```

### Tumanlar va qamrov

OSM importi har bir obyektni tumanga (admin_level=6) bog'laydi. Qaysi tumanda joy kamligini ko'rish uchun:

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" "http://localhost:3000/api/admin/coverage?target=10"
```

**To'liq OSM (tavsiya):** Overpass og'ir so'rovlarda tez-tez to'xtaydi, shuning uchun Geofabrik'ning
butun O'zbekiston faylidan (~120 MB) foydalaning:

```bash
pip install osmium shapely
# https://download.geofabrik.de/asia/uzbekistan-latest.osm.pbf
python3 scripts/pbf_to_regions.py uzbekistan-latest.osm.pbf osm/regions   # ~4 daqiqa, 14 hudud fayli
OSM_DIR=osm/regions npm run import:all
```

Qoraqalpog'iston OSM'da `admin_level=3`, Farg'ona chegarasi esa a'zo chiziqlardan zaxira usulda tiklanadi.
Tumanlar kesimidagi qamrov jadvali: `data/coverage/tumanlar.csv`.

**Joy egalari:** `/add.html` formasi yoki botdagi "➕ Joy qo'shish". **Qo'lda:** admin API.

Boshqa saytlar va Telegram kanallaridan matn yoki rasmni ruxsatsiz ko'chirmang: rasmlarga mualliflik huquqi bor.
Rasmlarni joy egasidan, o'zimiz olgan suratlardan yoki ochiq litsenziyali manbalardan (Wikimedia Commons) oling
va `place_photos.author/license` ni to'ldiring.

## Muhim eslatmalar

- Seed'dagi tasdiqlanmagan koordinatalar (`coordinates_verified=false`) bot va saytda "⚠️ Manzil hali tekshirilmagan"
  deb chiqadi. Telefon va narxlar ataylab bo'sh — faqat joy egasi yoki rasmiy manbadan olinadi.
- Xarita plitkalari hozir `tile.openstreetmap.org` dan olinadi. Bu server katta trafik uchun mo'ljallanmagan —
  ishga tushirishdan oldin tijoriy provayderga (MapTiler, Stadia va h.k.) yoki o'z plitka serverimizga o'tish kerak.
- Bot `long polling` rejimida ishlaydi. Serverda webhook'ga o'tkazish 2-haftaning vazifasi.
