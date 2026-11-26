import { formatPrice } from '../core/format.js';
import { listCategories, listRegions, logEvent, searchPlaces } from '../core/places.js';
import type { Lang, PlaceDto, PlaceFilters } from '../core/types.js';
import { CITY_COORDS, findCities, maxKmForDays, normalize, parseIntentRules, type Intent } from './intent.js';
import { explainLLM, llmEnabled, parseIntentLLM } from './llm.js';

export interface RecommendInput {
  text: string;
  lat?: number;
  lon?: number;
  lang?: Lang;
  channel?: 'web' | 'bot';
  limit?: number;
}

export interface RecommendResult {
  engine: 'llm' | 'rules';
  intent: Intent;
  relaxed: string[];
  needLocation: boolean;
  places: PlaceDto[];
  message: string;
}

// Bir-biriga yaqin kategoriyalar: aniq mos joy kam bo'lsa, avval shular qo'shiladi
const RELATED: string[][] = [
  ['tarixiy', 'ziyoratgoh', 'muzey', 'diqqatga-sazovor'],
  ['tabiat', 'dam-olish', 'park'],
  ['kongilochar', 'zoo', 'park'],
];

function relatedCategories(cats: string[]): string[] {
  const out = new Set(cats);
  for (const c of cats) for (const g of RELATED) if (g.includes(c)) g.forEach((x) => out.add(x));
  return [...out];
}

function score(p: PlaceDto, intent: Intent, cities: string[] = []): number {
  let s = 0;
  if (cities.length) {
    const hay = normalize(`${p.name} ${p.description ?? ''} ${p.district?.name ?? ''}`);
    if (cities.some((c) => hay.includes(c))) s += 3;
  }
  s += 3 * p.suitableFor.filter((x) => intent.suitableFor.includes(x as any)).length;
  s += 2 * p.tags.filter((x) => intent.tags.includes(x)).length;
  if (intent.regions.includes(p.region.slug)) s += 4;
  if (intent.categories.includes(p.category.slug)) s += 2;
  if (intent.categories[0] && p.category.slug === intent.categories[0]) s += 1;
  if (p.isFeatured) s += 1;
  s += (p.quality ?? 0) / 20; // mashhur va to'liq ma'lumotli joylar (0–5 ball)
  if (intent.maxPrice != null && p.price.min != null && p.price.min <= intent.maxPrice) s += 1;
  if (p.distanceKm != null) s -= p.distanceKm / 10;
  return s;
}

function origin(intent: Intent, hasPoint: boolean) {
  const maxKm = maxKmForDays(intent.days);
  if (!maxKm || intent.regions.length || (intent.nearMe && hasPoint)) return null;
  const c = CITY_COORDS[intent.fromCity ?? 'toshkent'] ?? CITY_COORDS.toshkent;
  return { fromLat: c[0], fromLon: c[1], maxKm };
}

function toFilters(intent: Intent, input: RecommendInput): PlaceFilters {
  const hasPoint = input.lat != null && input.lon != null;
  return {
    category: intent.categories.length ? intent.categories : undefined,
    // Kategoriya aytilmagan umumiy so'rovda ovqatlanish va turar joylar dam olish joylarini siqib chiqarmasin
    excludeCategory: intent.categories.length ? undefined : ['restoran', 'mehmonxona', 'hostel', 'mehmon-uyi'],
    region: intent.regions.length && !(intent.nearMe && hasPoint) ? intent.regions : undefined,
    suitableFor: intent.suitableFor.length ? intent.suitableFor : undefined,
    tags: intent.tags.length && !intent.categories.length ? intent.tags : undefined,
    maxPrice: intent.maxPrice,
    freeOnly: intent.freeOnly,
    q: !intent.categories.length && !intent.tags.length ? intent.keywords : undefined,
    lat: hasPoint ? input.lat : undefined,
    lon: hasPoint ? input.lon : undefined,
    radiusKm: hasPoint && intent.nearMe ? intent.radiusKm ?? 15 : undefined,
    // Qisqa safar va hudud aytilmagan: chiqish shahridan (aytilmasa Toshkent) safar kuniga mos masofa ichida
    ...(origin(intent, hasPoint) ?? {}),
    limit: 50,
  };
}

type RelaxStep = { key: keyof PlaceFilters | 'relatedCategories'; label: string; onlyIfEmpty?: boolean };
const RELAX_STEPS: RelaxStep[] = [
  { key: 'tags', label: 'teglar' },
  { key: 'relatedCategories', label: 'yaqin kategoriyalar' },
  { key: 'suitableFor', label: 'kimlar uchun' },
  { key: 'maxPrice', label: 'byudjet' },
  { key: 'freeOnly', label: 'faqat bepul' },
  { key: 'radiusKm', label: 'masofa' },
  { key: 'q', label: "kalit so'z" },
  { key: 'maxKm', label: 'masofa', onlyIfEmpty: true },
  // Foydalanuvchi aniq hududni aytgan bo'lsa, boshqa hududni faqat umuman natija bo'lmasa ko'rsatamiz
  { key: 'region', label: 'hudud', onlyIfEmpty: true },
];

const MSG = {
  none: {
    uz: "Afsuski, so'rovingizga mos joy topilmadi. Boshqacha yozib ko'ring yoki kategoriyadan tanlang.",
    ru: 'К сожалению, подходящих мест не найдено. Попробуйте переформулировать запрос или выберите категорию.',
    en: 'Sorry, nothing matched. Try rephrasing or pick a category.',
  },
  intro: { uz: 'Sizga mos joylar:', ru: 'Подходящие места:', en: 'Places that fit:' },
  relaxed: {
    uz: "Aniq mos joy kam edi, shuning uchun ba'zi shartlarni yumshatdim",
    ru: 'Точных совпадений мало, поэтому я ослабил некоторые условия',
    en: 'Few exact matches, so I relaxed some conditions',
  },
  needLoc: {
    uz: "Yaqin joylarni topish uchun joylashuvingizni yuboring.",
    ru: 'Чтобы найти места рядом, отправьте свою геолокацию.',
    en: 'Share your location to find places nearby.',
  },
};

function templateMessage(places: PlaceDto[], relaxed: string[], lang: Lang): string {
  if (!places.length) return MSG.none[lang];
  const lines = places.map((p, i) => {
    const dist = p.distanceKm != null ? ` · ${p.distanceKm} km` : '';
    return `${i + 1}. ${p.name} — ${p.category.name}, ${p.region.name}${dist}`;
  });
  const head = relaxed.length ? `${MSG.relaxed[lang]} (${relaxed.join(', ')}).\n${MSG.intro[lang]}` : MSG.intro[lang];
  return `${head}\n${lines.join('\n')}`;
}

export async function recommend(input: RecommendInput): Promise<RecommendResult> {
  const lang = input.lang ?? 'uz';
  const limit = Math.min(input.limit ?? 5, 10);
  const hasPoint = input.lat != null && input.lon != null;

  let engine: 'llm' | 'rules' = 'rules';
  let intent: Intent | null = null;
  if (llmEnabled()) {
    const [cats, regs] = await Promise.all([listCategories('uz'), listRegions('uz')]);
    intent = await parseIntentLLM(input.text, cats, regs);
    if (intent) engine = 'llm';
  }
  if (!intent) intent = parseIntentRules(input.text);

  const cities = findCities(input.text);
  const needLocation = Boolean(intent.nearMe && !hasPoint);
  let filters = toFilters(intent, input);
  let res = await searchPlaces(filters, lang);
  const relaxed: string[] = [];

  for (const step of RELAX_STEPS) {
    if (res.items.length >= Math.min(3, limit)) break;
    if (step.onlyIfEmpty && res.items.length > 0) continue;
    if (step.key === 'relatedCategories') {
      if (!filters.category?.length) continue;
      const wider = relatedCategories(filters.category);
      if (wider.length === filters.category.length) continue;
      filters = { ...filters, category: wider };
    } else {
      if (filters[step.key] == null) continue;
      filters = { ...filters, [step.key]: undefined };
    }
    relaxed.push(step.label);
    const next = await searchPlaces(filters, lang);
    // Avvalgi aniq natijalarni saqlab, yangilarini qo'shamiz
    const seen = new Set(res.items.map((p) => p.id));
    res = { items: [...res.items, ...next.items.filter((p) => !seen.has(p.id))], total: next.total };
  }

  // So'rovda shahar nomi bo'lsa, o'sha shahardagi yaqin kategoriyadagi joylarni ham nomzodlarga qo'shamiz
  if (cities.length && filters.category?.length) {
    const wider = await searchPlaces({ ...filters, category: relatedCategories(filters.category), limit: 50 }, lang);
    const seen = new Set(res.items.map((p) => p.id));
    res = { ...res, items: [...res.items, ...wider.items.filter((p) => !seen.has(p.id))] };
  }

  const places = res.items
    .map((p, idx) => ({ p, s: score(p, intent!, cities) - idx * 0.001 }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.p);

  let message: string | null = null;
  if (engine === 'llm' && places.length) {
    message = await explainLLM(
      input.text,
      places.map((p) => ({
        name: p.name,
        category: p.category.name,
        region: p.region.name,
        description: p.description,
        distanceKm: p.distanceKm,
        price: formatPrice(p.price, lang),
      })),
      lang,
    );
  }
  message ??= templateMessage(places, relaxed, lang);
  if (needLocation) message = `${MSG.needLoc[lang]}\n\n${message}`;

  await Promise.all(places.map((p) => logEvent(p.id, 'recommended', input.channel ?? 'web').catch(() => {})));
  return { engine, intent, relaxed, needLocation, places, message };
}
