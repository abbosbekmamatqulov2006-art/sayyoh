import compress from '@fastify/compress';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import { recommend } from '../ai/recommend.js';
import { call as callLLM, llmEnabled } from '../ai/llm.js';
import fs from 'node:fs';
import {
  approveSubmission, createSubmission, setMenu, listAdminPlaces, listSubmissions, patchPlace, placeInput, rejectSubmission,
  upsertPlace,
} from '../core/admin.js';
import { config } from '../core/config.js';
import { query } from '../core/db.js';
import {
  coverageReport, getMenu, getPlace, listCategories, mapPoints, listDistricts, listRegions, logEvent, normLang, placeStats, searchPlaces,
} from '../core/places.js';
import { SUITABLE_FOR } from '../core/types.js';

const csv = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined));
const num = z.coerce.number().optional();

const searchQuery = z.object({
  q: z.string().max(100).optional(),
  category: csv,
  region: csv,
  district: csv,
  tags: csv,
  suitable: csv.pipe(z.array(z.enum(SUITABLE_FOR)).optional()),
  maxPrice: num,
  free: z.enum(['1', 'true']).optional(),
  lat: num,
  lon: num,
  radiusKm: num,
  limit: num,
  offset: num,
  lang: z.string().optional(),
});

// Kam o'zgaradigan ma'lumotlar (kategoriyalar, hududlar, xarita nuqtalari) uchun qisqa muddatli xotira keshi
const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_MS = 60_000;
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export function clearCache() {
  cache.clear();
}

function requireAdmin(req: FastifyRequest, reply: FastifyReply, done: () => void) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(token);
  const b = Buffer.from(config.adminToken);
  if (!config.adminToken || a.length !== b.length || !timingSafeEqual(a, b)) {
    reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  done();
}

export async function buildServer() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', trustProxy: true });
  await app.register(cors, { origin: true });
  await app.register(compress, { threshold: 1024 });
  // Admin o'zgartirishlari keshni darhol eskirtiradi
  app.addHook('onResponse', async (req) => {
    if (req.method !== 'GET' && req.url.startsWith('/api/admin')) clearCache();
  });

  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public');
  // Asosiy sayt — demo/ (bo'limlar, galereya, AI chat). Eski oddiy sahifa /v1/ da qoladi.
  const webDir = path.join(publicDir, '../demo');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, maxAge: '1h' });
    await app.register(fastifyStatic, { root: publicDir, prefix: '/v1/', decorateReply: false, maxAge: '1h' });
  } else {
    await app.register(fastifyStatic, { root: publicDir, maxAge: '1h' });
  }
  // Xarita kutubxonasi CDN'siz, o'zimizdan beriladi
  await app.register(fastifyStatic, {
    root: path.join(publicDir, '../node_modules/leaflet/dist'),
    prefix: '/vendor/leaflet/',
    decorateReply: false,
    maxAge: '7d',
    immutable: true,
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'validation', issues: err.issues });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    if (/Noma'lum (kategoriya|hudud)/.test(e.message ?? '')) return reply.code(400).send({ error: e.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'internal' });
  });

  // Brauzer uchun ochiq sozlamalar (Google Maps Embed kaliti — referrer bilan cheklanadi, maxfiy emas)
  app.get('/config.js', async (_req, reply) => {
    reply.type('application/javascript').header('cache-control', 'public, max-age=300');
    return `window.SAYYOH=${JSON.stringify({ gmapsKey: process.env.GOOGLE_MAPS_EMBED_KEY || '' })};`;
  });

  // ---------- AI chat (saytdagi yordamchi uchun Anthropic proksi) ----------
  // Har IP uchun soatiga 60 ta so'rov; javob uzunligi va kontekst cheklangan — xarajat nazorat ostida
  const aiHits = new Map<string, { n: number; t: number }>();
  const AiBody = z.object({
    messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.any() })).min(1).max(40),
    tools: z.array(z.object({ name: z.string().max(64), description: z.string().max(2000), input_schema: z.any() })).max(8).optional(),
  });
  app.post('/api/ai/chat', { bodyLimit: 400_000 }, async (req, reply) => {
    if (!llmEnabled()) return reply.code(503).send({ error: 'ai_disabled' });
    const ip = req.ip, now = Date.now(), h = aiHits.get(ip);
    if (!h || now - h.t > 3_600_000) aiHits.set(ip, { n: 1, t: now });
    else if (++h.n > 60) return reply.code(429).send({ error: 'rate_limited' });
    if (aiHits.size > 50_000) aiHits.clear();
    const b = AiBody.parse(req.body);
    const r = await callLLM({ max_tokens: 1500, messages: b.messages, ...(b.tools?.length ? { tools: b.tools } : {}) }, 60_000);
    if (!r) return reply.code(502).send({ error: 'ai_failed' });
    return { content: r.content, stop_reason: r.stop_reason };
  });

  app.get('/health', async () => {
    await query('SELECT 1');
    return { ok: true };
  });

  // ---------- Ommaviy API ----------
  const pub = (reply: FastifyReply) => reply.header('cache-control', 'public, max-age=300');
  app.get('/api/categories', async (req, reply) => {
    const lang = normLang((req.query as any).lang);
    pub(reply);
    return cached(`cat:${lang}`, () => listCategories(lang));
  });
  app.get('/api/regions', async (req, reply) => {
    const lang = normLang((req.query as any).lang);
    pub(reply);
    return cached(`reg:${lang}`, () => listRegions(lang));
  });
  app.get('/api/regions/:region/districts', async (req, reply) => {
    const region = String((req.params as any).region);
    const lang = normLang((req.query as any).lang);
    pub(reply);
    return cached(`dist:${region}:${lang}`, () => listDistricts(region, lang));
  });
  // Xarita uchun barcha aniq koordinatali joylar ixcham ko'rinishda: [id, lat, lon, kategoriya, nom]
  app.get('/api/map', async (req, reply) => {
    const lang = normLang((req.query as any).lang);
    pub(reply);
    return cached(`map:${lang}`, () => mapPoints(lang));
  });

  app.get('/api/places', async (req) => {
    const q = searchQuery.parse(req.query);
    return searchPlaces(
      {
        q: q.q, category: q.category, region: q.region, district: q.district, tags: q.tags, suitableFor: q.suitable,
        maxPrice: q.maxPrice, freeOnly: Boolean(q.free), lat: q.lat, lon: q.lon, radiusKm: q.radiusKm,
        limit: q.limit, offset: q.offset,
      },
      normLang(q.lang),
    );
  });

  app.get('/api/places/:slug', async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const place = await getPlace(slug, normLang((req.query as any).lang));
    if (!place) return reply.code(404).send({ error: 'not_found' });
    logEvent(place.id, 'view', 'web').catch(() => {});
    return place;
  });

  app.get('/api/places/:id/menu', async (req) => getMenu(Number((req.params as any).id)));

  app.post('/api/recommend', async (req) => {
    const body = z
      .object({
        text: z.string().min(2).max(500),
        lat: z.number().optional(),
        lon: z.number().optional(),
        lang: z.enum(['uz', 'ru', 'en']).optional(),
        limit: z.number().int().min(1).max(10).optional(),
      })
      .parse(req.body);
    return recommend({ ...body, channel: 'web' });
  });

  app.post('/api/events', async (req, reply) => {
    const b = z
      .object({ placeId: z.number().int(), kind: z.enum(['route_click', 'call_click']) })
      .parse(req.body);
    await logEvent(b.placeId, b.kind, 'web');
    return reply.code(204).send();
  });

  // Navigatorga yo'naltirish + statistika (bot va sayt tugmalari shu orqali o'tadi)
  app.get('/go/:id/:provider', async (req, reply) => {
    const { id, provider } = req.params as { id: string; provider: string };
    if (!['google', 'yandex', 'twoGis'].includes(provider) || !/^\d+$/.test(id)) return reply.code(404).send();
    const place = await getPlace(id);
    if (!place) return reply.code(404).send();
    const channel = (req.query as any).c === 'bot' ? 'bot' : 'web';
    await logEvent(place.id, 'route_click', channel).catch(() => {});
    return reply.redirect(place.nav[provider as 'google' | 'yandex' | 'twoGis'], 302);
  });

  app.post('/api/submissions', async (req, reply) => {
    const id = await createSubmission({ ...(req.body as object), channel: 'web' });
    return reply.code(201).send({ id, status: 'pending' });
  });

  // ---------- Admin API (Bearer ADMIN_TOKEN) ----------
  await app.register(async (admin) => {
    admin.addHook('onRequest', requireAdmin);

    admin.get('/api/admin/places', async (req) => {
      const q = req.query as { status?: string; limit?: string; offset?: string };
      return listAdminPlaces(q.status, Number(q.limit ?? 50), Number(q.offset ?? 0));
    });
    admin.post('/api/admin/places', async (req, reply) => {
      const id = await upsertPlace(placeInput.parse(req.body));
      return reply.code(201).send({ id });
    });
    admin.patch('/api/admin/places/:id', async (req, reply) => {
      const ok = await patchPlace(Number((req.params as any).id), req.body as Record<string, unknown>);
      return ok ? { ok } : reply.code(404).send({ error: 'not_found' });
    });
    admin.get('/api/admin/places/:id/stats', async (req) => placeStats(Number((req.params as any).id)));

    admin.put('/api/admin/places/:id/menu', async (req) => {
      const body = z.object({ items: z.array(z.object({ section: z.string().max(60).nullish(), name: z.string().min(1).max(120),
        price: z.number().int().min(0).nullish() })).max(300) }).parse(req.body);
      return { saved: await setMenu(Number((req.params as any).id), body.items) };
    });
    admin.get('/api/admin/coverage', async (req) => coverageReport(Number((req.query as any).target ?? 10)));
    admin.get('/api/admin/submissions', async (req) => listSubmissions((req.query as any).status ?? 'pending'));
    admin.post('/api/admin/submissions/:id/approve', async (req, reply) => {
      const placeId = await approveSubmission(Number((req.params as any).id), (req.body as any)?.note);
      return placeId ? { placeId } : reply.code(404).send({ error: 'not_found_or_reviewed' });
    });
    admin.post('/api/admin/submissions/:id/reject', async (req, reply) => {
      const ok = await rejectSubmission(Number((req.params as any).id), (req.body as any)?.note);
      return ok ? { ok } : reply.code(404).send({ error: 'not_found_or_reviewed' });
    });
  });

  return app;
}
