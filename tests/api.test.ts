import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/api/server.js';
import { closePool, query } from '../src/core/db.js';
import { placeCard } from '../src/bot/render.js';
import { resetDb } from './helpers.js';

let app: FastifyInstance;
const ADMIN = { authorization: 'Bearer test-admin-token' };

beforeAll(async () => {
  await resetDb();
  app = await buildServer();
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('ommaviy API', () => {
  it('health', async () => {
    const r = await app.inject('/health');
    expect(r.json()).toEqual({ ok: true });
  });

  it('kategoriyalar va hududlar soni bilan', async () => {
    const cats = (await app.inject('/api/categories')).json();
    expect(cats).toHaveLength(13);
    expect(cats.find((c: any) => c.slug === 'zoo').count).toBe(1);
    const regs = (await app.inject('/api/regions?lang=ru')).json();
    expect(regs).toHaveLength(14);
    expect(regs[0].name).toBe('г. Ташкент');
  });

  it('kategoriya + hudud filtri', async () => {
    const r = (await app.inject('/api/places?category=tarixiy&region=samarqand')).json();
    expect(r.items.map((p: any) => p.slug).sort()).toEqual(['bibixonim-masjidi', 'guri-amir', 'registon-maydoni']);
  });

  it('qidiruv matni bo‘yicha', async () => {
    const r = (await app.inject('/api/places?q=registon')).json();
    expect(r.items[0].slug).toBe('registon-maydoni');
  });

  it('yaqin joylar masofa bo‘yicha tartiblanadi', async () => {
    // Amir Temur xiyoboni atrofi, 3 km
    const r = (await app.inject('/api/places?lat=41.3112&lon=69.2797&radiusKm=3')).json();
    expect(r.items.length).toBeGreaterThan(3);
    expect(r.items[0].slug).toBe('amir-temur-xiyoboni');
    const d = r.items.map((p: any) => p.distanceKm);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
    expect(d.every((x: number) => x <= 3)).toBe(true);
    expect(r.items.some((p: any) => p.region.slug === 'samarqand')).toBe(false);
  });

  it('bepul joylar', async () => {
    const r = (await app.inject('/api/places?free=1')).json();
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.every((p: any) => p.price.min === 0)).toBe(true);
  });

  it('joy tafsiloti + ruscha nom + navigator', async () => {
    const r = await app.inject('/api/places/toshkent-hayvonot-bogi?lang=ru');
    const p = r.json();
    expect(p.name).toBe('Ташкентский зоопарк');
    expect(p.nav.google).toMatch(/^https:\/\/www\.google\.com\/maps\/dir/);
    expect((await app.inject('/api/places/yoq-joy')).statusCode).toBe(404);
  });

  it('noto‘g‘ri parametr 400 qaytaradi', async () => {
    expect((await app.inject('/api/places?suitable=dinozavr')).statusCode).toBe(400);
  });

  it('navigator redirect statistikaga yoziladi', async () => {
    const p = (await app.inject('/api/places/magic-city')).json();
    const r = await app.inject(`/go/${p.id}/yandex`);
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toContain('yandex.uz/maps');
    const ev = await query(`SELECT kind FROM events WHERE place_id = $1 AND kind = 'route_click'`, [p.id]);
    expect(ev.rowCount).toBe(1);
  });
});

describe('AI tavsiya (kalitsiz — qoida rejimi)', () => {
  it('bolali oila Toshkentda', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: "Dam olish kuni bolalar bilan Toshkentda qayerga borsak bo'ladi" } })).json();
    expect(r.engine).toBe('rules');
    expect(r.places.length).toBeGreaterThan(0);
    expect(r.places.every((p: any) => p.region.slug === 'toshkent-sh')).toBe(true);
    expect(r.places.every((p: any) => p.suitableFor.includes('kids') || p.suitableFor.includes('family'))).toBe(true);
    expect(r.message).toContain('1.');
  });

  it("hayvonot bog'i birinchi chiqadi", async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'zooparkka bormoqchimiz' } })).json();
    expect(r.places[0].slug).toBe('toshkent-hayvonot-bogi');
  });

  it("tog' + Chimyon", async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: "Chimyon tomonda tog'da dam olish" } })).json();
    expect(r.places.length).toBeGreaterThan(0);
    expect(r.places.every((p: any) => p.region.slug === 'toshkent-v')).toBe(true);
  });

  it('yaqin joy so‘ralsa, joylashuv so‘raladi', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'yaqin atrofda park' } })).json();
    expect(r.needLocation).toBe(true);
    const r2 = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'yaqin atrofda park', lat: 41.3412, lon: 69.2886 } })).json();
    expect(r2.needLocation).toBe(false);
    expect(r2.places[0].slug).toBe('yapon-bogi');
  });

  it('aniq hudud aytilsa, boshqa hududga chiqib ketmaydi', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'Oilam bilan Samarqandda tarixiy joylarni ko‘rmoqchiman' } })).json();
    expect(r.places.length).toBeGreaterThanOrEqual(3);
    expect(r.places.every((p: any) => p.region.slug === 'samarqand')).toBe(true);
    expect(r.relaxed).not.toContain('hudud');
  });

  it('so‘rovdagi shahar nomi hisobga olinadi', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: "Xivada nima ko'rish kerak" } })).json();
    expect(r.places[0].region.slug).toBe('xorazm');
    expect(r.places.map((p: any) => p.slug)).not.toContain('hazorasp-qalasi');
    const s = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'Shahrisabzga oilam bilan' } })).json();
    expect(s.places.slice(0, 2).map((p: any) => p.slug)).toContain('oqsaroy');
  });

  it('mos joy bo‘lmasa, shartlar yumshatiladi', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: "Sirdaryodagi hayvonot bog'i" } })).json();
    expect(r.relaxed).toContain('hudud');
    expect(r.places.length).toBeGreaterThan(0);
  });
});

describe('ariza -> moderatsiya -> e’lon', () => {
  it('to‘liq oqim', async () => {
    const sub = await app.inject({
      method: 'POST', url: '/api/submissions',
      payload: { contact: '+998901234567', place: { category: 'restoran', region: 'toshkent-sh', name_uz: 'Test oshxonasi', lat: 41.30, lon: 69.25, price_min: 40000 } },
    });
    expect(sub.statusCode).toBe(201);
    const { id } = sub.json();

    expect((await app.inject('/api/places?q=Test oshxonasi')).json().total).toBe(0);
    expect((await app.inject(`/api/admin/submissions`)).statusCode).toBe(401);

    const list = (await app.inject({ url: '/api/admin/submissions', headers: ADMIN })).json();
    expect(list.map((s: any) => s.id)).toContain(id);

    const ap = await app.inject({ method: 'POST', url: `/api/admin/submissions/${id}/approve`, headers: ADMIN, payload: {} });
    expect(ap.statusCode).toBe(200);
    const found = (await app.inject('/api/places?q=Test oshxonasi')).json();
    expect(found.total).toBe(1);
    expect(found.items[0].slug).toBe('test-oshxonasi');

    // Ikkinchi marta tasdiqlab bo'lmaydi
    expect((await app.inject({ method: 'POST', url: `/api/admin/submissions/${id}/approve`, headers: ADMIN, payload: {} })).statusCode).toBe(404);
  });

  it('noto‘g‘ri koordinata rad etiladi', async () => {
    const r = await app.inject({
      method: 'POST', url: '/api/submissions',
      payload: { contact: '+998901234567', place: { category: 'park', region: 'toshkent-sh', name_uz: 'Parij', lat: 48.85, lon: 2.35 } },
    });
    expect(r.statusCode).toBe(400);
  });

  it('admin joyni tasdiqlaydi va telefon qo‘shadi', async () => {
    const p = (await app.inject('/api/places/chorsu-bozori')).json();
    const r = await app.inject({ method: 'PATCH', url: `/api/admin/places/${p.id}`, headers: ADMIN, payload: { coordinates_verified: true, opening_hours: 'Har kuni 06:00–19:00' } });
    expect(r.statusCode).toBe(200);
    const p2 = (await app.inject('/api/places/chorsu-bozori')).json();
    expect(p2.coordinatesVerified).toBe(true);
    expect(p2.openingHours).toBe('Har kuni 06:00–19:00');
  });
});

describe('bot kartochkasi', () => {
  it('HTML xavfsiz va navigator tugmalari bor', async () => {
    const p = (await app.inject('/api/places/magic-city')).json();
    p.description = '<script>x</script>';
    const { text, keyboard } = placeCard(p);
    expect(text).toContain('&lt;script&gt;');
    expect(text).toContain('<b>Magic City</b>');
    const urls = keyboard.inline_keyboard.flat().map((b: any) => b.url);
    expect(urls.every((u: string) => u.startsWith('https://'))).toBe(true);
    expect(urls).toHaveLength(3);
  });
});

describe('menyu', () => {
  it('admin menyu kiritadi, ommaviy API qaytaradi', async () => {
    const p = (await app.inject('/api/places?limit=1')).json().items[0];
    const headers = { authorization: 'Bearer test-admin-token' };
    expect((await app.inject({ method: 'PUT', url: `/api/admin/places/${p.id}/menu`, payload: { items: [] } })).statusCode).toBe(401);
    const r = await app.inject({ method: 'PUT', url: `/api/admin/places/${p.id}/menu`, headers,
      payload: { items: [{ section: 'Issiq taomlar', name: 'Osh', price: 45000 }, { name: "Lag'mon", price: 35000 }] } });
    expect(r.json().saved).toBe(2);
    const m = (await app.inject(`/api/places/${p.id}/menu`)).json();
    expect(m.items.map((x: any) => x.name)).toEqual(['Osh', "Lag'mon"]);
    expect(m.avgPrice).toBe(40000);
  });
});

describe('qisqa safar masofasi', () => {
  it("hudud aytilmagan dam olish kunlari so'rovi Toshkentdan 250 km ichidagi joylarni beradi", async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/recommend', payload: { text: 'shanba-bozor oilam bilan dam olish' } })).json();
    expect(r.intent.days).toBe(2);
    for (const p of r.places) {
      const d = Math.hypot((p.lat - 41.311) * 111, (p.lon - 69.28) * 84);
      expect(d).toBeLessThan(260);
    }
  });
});
