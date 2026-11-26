/**
 * Anthropic Messages API bilan ishlash (SDK'siz, oddiy fetch).
 * Kalit yo'q bo'lsa yoki xato bo'lsa, null qaytaradi — chaqiruvchi zaxira usulga o'tadi.
 */
import { config } from '../core/config.js';
import { SUITABLE_FOR } from '../core/types.js';
import type { Intent } from './intent.js';

const API_URL = 'https://api.anthropic.com/v1/messages';

export function llmEnabled() {
  return Boolean(config.anthropicKey);
}

export async function call(body: Record<string, unknown>, timeoutMs = 20_000): Promise<any | null> {
  if (!llmEnabled()) return null;
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model: config.anthropicModel, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn('[llm] HTTP', res.status, (await res.text()).slice(0, 300));
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn('[llm] xato:', (e as Error).message);
    return null;
  }
}

export async function parseIntentLLM(
  text: string,
  categories: { slug: string; name: string }[],
  regions: { slug: string; name: string }[],
): Promise<Intent | null> {
  const tool = {
    name: 'set_filters',
    description: "Foydalanuvchi so'rovidan joy qidirish filtrlarini ajratib oladi.",
    input_schema: {
      type: 'object',
      properties: {
        categories: { type: 'array', items: { type: 'string', enum: categories.map((c) => c.slug) } },
        regions: { type: 'array', items: { type: 'string', enum: regions.map((r) => r.slug) } },
        suitableFor: { type: 'array', items: { type: 'string', enum: [...SUITABLE_FOR] } },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Inglizcha qisqa teglar: mountain, water, ski, nature, history, pilgrimage, romantic, waterfall, view, food',
        },
        maxPrice: { type: 'integer', description: "Kishi boshiga maksimal narx, so'mda" },
        freeOnly: { type: 'boolean' },
        nearMe: { type: 'boolean', description: 'Foydalanuvchi o‘ziga yaqin joyni so‘rayaptimi' },
        radiusKm: { type: 'number' },
        keywords: { type: 'string', description: "Agar aniq joy nomi aytilgan bo'lsa" },
        fromCity: { type: 'string', enum: ['toshkent', 'samarqand', 'buxoro', 'xiva', 'urganch', 'nukus', 'termiz', 'qarshi', 'jizzax', 'guliston', 'navoiy', 'andijon', 'fargona', 'namangan', 'qoqon'], description: 'Foydalanuvchi qayerdan chiqadi (aytilgan bo‘lsa)' },
        days: { type: 'integer', description: 'Safar necha kun: shanba-yakshanba / dam olish kunlari = 2, bugun/ertaga = 1' },
      },
      required: ['categories', 'regions', 'suitableFor', 'tags'],
    },
  };
  const system =
    "Sen O'zbekiston bo'yicha sayohat yordamchisining filtr ajratuvchi qismisan. Faqat set_filters asbobini chaqir.\n" +
    `Kategoriyalar: ${categories.map((c) => `${c.slug}=${c.name}`).join('; ')}\n` +
    `Hududlar: ${regions.map((r) => `${r.slug}=${r.name}`).join('; ')}\n` +
    `Bugun ${new Date().toISOString().slice(0, 10)}. Foydalanuvchi so'zlashuv tilida, xato bilan yozishi mumkin: "hop/xop" — rozilik, ` +
    `"shanba-bozor", "dam olish kunlari", "vixodnoy" — 2 kunlik safar (days=2), "oilam bilan" — family, "bolalar bilan" — kids.\n` +
    "Aytilmagan narsani taxmin qilma. 'Toshkent' deyilsa va viloyat aytilmasa — toshkent-sh. " +
    "Agar u qayerdan chiqishini aytsa (\"Samarqanddan\"), fromCity'ni to'ldir, regions'ga esa qo'shma.";
  const out = await call({
    max_tokens: 400,
    system,
    tools: [tool],
    tool_choice: { type: 'tool', name: 'set_filters' },
    messages: [{ role: 'user', content: text }],
  });
  const block = out?.content?.find((b: any) => b.type === 'tool_use');
  if (!block?.input) return null;
  const i = block.input;
  return {
    categories: Array.isArray(i.categories) ? i.categories : [],
    regions: Array.isArray(i.regions) ? i.regions : [],
    suitableFor: Array.isArray(i.suitableFor) ? i.suitableFor.filter((s: string) => (SUITABLE_FOR as readonly string[]).includes(s)) : [],
    tags: Array.isArray(i.tags) ? i.tags.map((t: string) => String(t).toLowerCase()) : [],
    maxPrice: typeof i.maxPrice === 'number' ? i.maxPrice : undefined,
    freeOnly: i.freeOnly === true || undefined,
    nearMe: i.nearMe === true || undefined,
    radiusKm: typeof i.radiusKm === 'number' ? i.radiusKm : undefined,
    keywords: typeof i.keywords === 'string' && i.keywords.trim() ? i.keywords.trim() : undefined,
    fromCity: typeof i.fromCity === 'string' ? i.fromCity : undefined,
    days: typeof i.days === 'number' && i.days > 0 ? i.days : undefined,
  };
}

/** Topilgan joylarni foydalanuvchiga qisqa tushuntirish. Faqat berilgan ro'yxatdan foydalanadi. */
export async function explainLLM(
  text: string,
  places: { name: string; category: string; region: string; description: string | null; distanceKm: number | null; price: string }[],
  lang: 'uz' | 'ru' | 'en',
): Promise<string | null> {
  const langName = { uz: "o'zbek (lotin)", ru: 'rus', en: 'ingliz' }[lang];
  const system =
    `Sen O'zbekiston bo'yicha sayohat maslahatchisisan. ${langName} tilida javob ber. ` +
    "FAQAT quyida berilgan joylar ro'yxatidan foydalan, yangi joy, narx, telefon yoki ish vaqtini o'ylab topma. " +
    "Birinchi jumlada so'rovni qanday tushunganingni ayt (masalan: 'Shanba-yakshanba, oila bilan, Toshkentdan 2 kunlik safar deb tushundim'). " +
    "Qayerdan chiqishi aytilmagan bo'lsa, Toshkent deb olganingni ayt. Har bir joy uchun bitta qisqa jumla: nega mos. " +
    "Joy haqida ro'yxatda yo'q tafsilot (ko'l, kanat yo'li, narx) yozma. Jami 150 so'zdan oshmasin. Markdown ishlatma.";
  const list = places
    .map((p, i) => `${i + 1}. ${p.name} — ${p.category}, ${p.region}${p.distanceKm != null ? `, ${p.distanceKm} km` : ''}; narx: ${p.price}; ${p.description ?? ''}`)
    .join('\n');
  const out = await call({
    max_tokens: 500,
    system,
    messages: [{ role: 'user', content: `So'rov: ${text}\n\nJoylar:\n${list}` }],
  });
  const t = out?.content?.find((b: any) => b.type === 'text')?.text;
  return typeof t === 'string' && t.trim() ? t.trim() : null;
}
