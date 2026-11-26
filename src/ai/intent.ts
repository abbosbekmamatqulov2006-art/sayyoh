/**
 * Foydalanuvchi so'rovini (o'zbek, rus, ingliz tilida) tuzilgan filtrga aylantirish.
 * Bu qoidaga asoslangan zaxira usul: AI kaliti bo'lmasa yoki AI javob bermasa ishlaydi.
 */
import { slugify } from '../core/slug.js';
import type { SuitableFor } from '../core/types.js';

export interface Intent {
  categories: string[];
  regions: string[];
  suitableFor: SuitableFor[];
  tags: string[];
  maxPrice?: number;
  freeOnly?: boolean;
  nearMe?: boolean;
  radiusKm?: number;
  keywords?: string;
  /** Foydalanuvchi qaysi shahardan chiqadi (CITY_COORDS kaliti) */
  fromCity?: string;
  /** Safar necha kunlik (dam olish kunlari = 2) */
  days?: number;
}

/** Chiqish shaharlari markazi: qisqa safarlarda masofani cheklash uchun */
export const CITY_COORDS: Record<string, [number, number]> = {
  toshkent: [41.311, 69.28], samarqand: [39.654, 66.975], buxoro: [39.768, 64.421], xiva: [41.378, 60.364], urganch: [41.55, 60.631],
  nukus: [42.46, 59.61], termiz: [37.224, 67.278], qarshi: [38.86, 65.79], jizzax: [40.116, 67.842], guliston: [40.49, 68.78],
  navoiy: [40.103, 65.374], andijon: [40.783, 72.344], fargona: [40.384, 71.786], namangan: [40.998, 71.672], qoqon: [40.528, 70.943],
};
/** Safar davomiyligiga qarab chiqish shahridan maksimal masofa (to'g'ri chiziqda, km) */
export const maxKmForDays = (days?: number) => (days == null ? undefined : days <= 1 ? 120 : days <= 2 ? 250 : undefined);

type Rule = { re: RegExp; categories?: string[]; tags?: string[]; suitableFor?: SuitableFor[]; regions?: string[] };

// Tartib muhim: aniqroq qoidalar (masalan "hayvonot bog'i") umumiyroqdan ("bog'") oldin turadi.
const RULES: Rule[] = [
  { re: /hayvonot\s*bog|zoopark|zoo\b|hayvon|зоопарк|животн/, categories: ['zoo'], suitableFor: ['kids', 'family'] },
  { re: /botanika|ботаническ/, categories: ['park'], tags: ['nature'] },
  { re: /akvapark|aquapark|аквапарк|water\s*park/, categories: ['kongilochar'], tags: ['water'], suitableFor: ['kids', 'friends'] },
  { re: /attraksion|attraktsion|kongil\s*och|ko'ngil\s*och|аттракцион|развлеч|amusement|theme\s*park|magic\s*city/, categories: ['kongilochar'] },
  { re: /\bpark|bog'|xiyobon|сквер|парк|garden/, categories: ['park'] },
  { re: /ziyorat|masjid|maqbara|qadamjo|avliyo|зиярат|мечеть|мавзолей|pilgrim|mosque|shrine/, categories: ['ziyoratgoh'], tags: ['pilgrimage'] },
  { re: /muzey|музей|museum/, categories: ['muzey'] },
  { re: /tarix|qadimiy|obida|madrasa|qal'a|истори|древн|медресе|histor|ancient/, categories: ['tarixiy'], tags: ['history'] },
  { re: /chang'i|chang‘i|лыж|ski/, categories: ['dam-olish', 'tabiat'], tags: ['ski', 'mountain'] },
  { re: /tog'|tog‘|горы|гор[аы]?\b|mountain|hiking|piyoda\s*sayr/, categories: ['tabiat', 'dam-olish'], tags: ['mountain'] },
  { re: /sharshara|водопад|waterfall/, categories: ['tabiat'], tags: ['waterfall'] },
  { re: /ko'l|suv\s*ombor|suzish|daryo|озер|водохран|купа|lake|swim/, categories: ['tabiat', 'dam-olish'], tags: ['water'] },
  { re: /tabiat|manzara|toza\s*havo|природ|nature|scenic/, categories: ['tabiat'], tags: ['nature'] },
  { re: /dam\s*olish\s*(maskan|zona|uy)|kurort|sanatoriy|zona\s*otdыx|курорт|санатор|база\s*отдыха|resort/, categories: ['dam-olish'] },
  { re: /restoran|kafe|ovqat|taom|osh\b|palov|tushlik|kechki\s*ovqat|ресторан|кафе|поесть|плов|restaurant|cafe|food|eat/, categories: ['restoran'] },
  { re: /hostel|xostel|хостел/, categories: ['hostel'] },
  { re: /mehmon\s*uy|oilaviy\s*uy|guest\s*house|guesthouse|гостев\w*\s*дом/, categories: ['mehmon-uyi'] },
  { re: /mehmonxona|otel|hotel|tunash|tunab|yotoq|гостиниц|отел|ночев/, categories: ['mehmonxona'] },
  { re: /diqqatga\s*sazovor|ko'rish\s*kerak|ko'rish\s*mumkin|nima\s*ko'r|qayerni\s*ko'r|mashhur\s*joy|достопримеч|что\s*посмотреть|sightseeing|landmark|must\s*see|what\s*to\s*see/, categories: ['diqqatga-sazovor', 'tarixiy', 'muzey'] },

  { re: /bola|farzand|o'g'lim|qizim|детьми|дети|ребен|kids|children|child/, suitableFor: ['kids', 'family'] },
  { re: /oila|семь|family/, suitableFor: ['family'] },
  { re: /sevgili|turmush\s*o'rtog|xotinim|erim|juftlik|romantik|романт|вдвоем|couple|romantic|date/, suitableFor: ['couples'], tags: ['romantic'] },
  { re: /do'st|o'rtoq|jo'ra|друз|friends/, suitableFor: ['friends'] },
  { re: /keksa|ota-ona|buvi|bobo|qariya|пожил|бабуш|дедуш|elderly|parents/, suitableFor: ['elderly'] },
  { re: /yolg'iz|o'zim\s*bir|один|одна|solo|alone/, suitableFor: ['solo'] },

  { re: /chimyon|chimgan|чимган|amirsoy|amirsay|beldersoy|bo'stonliq|chorvoq|charvak|чарвак|toshkent\s*viloyat|ташкентск\w*\s*обл/, regions: ['toshkent-v'] },
  { re: /samarqand|samarkand|самарканд/, regions: ['samarqand'] },
  { re: /buxoro|bukhara|бухар/, regions: ['buxoro'] },
  { re: /xiva|khiva|хив[аеуы]|xorazm|khorezm|хорезм|urganch|urgench|ургенч/, regions: ['xorazm'] },
  { re: /nukus|нукус|qoraqalpog|karakalpak|каракалпак|moynoq|mo'ynoq|muynak|муйнак/, regions: ['qoraqalpogiston'] },
  { re: /farg'ona|fergana|фергана|qo'qon|kokand|коканд|marg'ilon|margilan|маргилан|rishton|риштан/, regions: ['fargona'] },
  { re: /andijon|andijan|андижан/, regions: ['andijon'] },
  { re: /namangan|наманган/, regions: ['namangan'] },
  { re: /qashqadaryo|qarshi|karshi|карши|shahrisabz|shakhrisabz|шахрисабз|кашкадар/, regions: ['qashqadaryo'] },
  { re: /surxondaryo|termiz|termez|термез|boysun|байсун|сурхандар/, regions: ['surxondaryo'] },
  { re: /jizzax|jizzakh|джизак|zomin|zaamin|заамин|зомин/, regions: ['jizzax'] },
  { re: /sirdaryo|guliston|гулистан|сырдар/, regions: ['sirdaryo'] },
  { re: /navoiy|navoi|навои|nurota|нурата/, regions: ['navoiy'] },
];

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', ъ: "'",
  ь: '', э: 'e', ю: 'yu', я: 'ya', ў: "o'", қ: 'q', ғ: "g'", ҳ: 'h',
};
const UZ_CYR_ONLY = /[ўқғҳ]/;

export function normalize(text: string): string {
  let t = text.toLowerCase().replace(/[ʻʼ`‘’]/g, "'");
  // O'zbek kirill matnini lotinga o'giramiz (rus matniga tegmaymiz)
  if (UZ_CYR_ONLY.test(t)) t = t.replace(/[Ѐ-ӿ]/g, (c) => CYR[c] ?? c);
  return t.replace(/\s+/g, ' ').trim();
}

function parseBudget(t: string): { maxPrice?: number; freeOnly?: boolean } {
  if (/bepul|tekin|pulsiz|бесплатн|free\b/.test(t)) return { freeOnly: true, maxPrice: 0 };
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*(ming|тыс|k\b|mln|million|миллион|млн)?\s*(so'm|сум|sum|uzs)?/g);
  if (!m) return {};
  for (const chunk of m) {
    const mm = chunk.match(/(\d+(?:[.,]\d+)?)\s*(ming|тыс|k\b|mln|million|миллион|млн)?\s*(so'm|сум|sum|uzs)?/);
    if (!mm) continue;
    const n = parseFloat(mm[1].replace(',', '.'));
    const unit = mm[2];
    const cur = mm[3];
    if (!unit && !cur) continue; // shunchaki raqam (masalan "4 kishi") — byudjet emas
    let v = n;
    if (unit && /ming|тыс|k/.test(unit)) v = n * 1_000;
    if (unit && /mln|million|миллион|млн/.test(unit)) v = n * 1_000_000;
    if (v >= 1000) return { maxPrice: Math.round(v) };
  }
  return {};
}

// Shahar va qishloq nomlari (o'zak). So'rovda bo'lsa, nomi yoki tavsifida shu so'z bor joylar yuqoriga chiqadi.
const CITY_STEMS = [
  'toshkent', 'samarqand', 'buxoro', 'xiva', 'urganch', 'nukus', "mo'ynoq", 'termiz', 'boysun', 'denov', 'shahrisabz',
  'qarshi', 'kitob', "qo'qon", "marg'ilon", 'rishton', "farg'ona", 'andijon', 'namangan', 'jizzax', 'zomin', 'guliston',
  'navoiy', 'nurota', 'karmana', 'chimyon', 'chorvoq', 'burchmulla', 'parkent', 'chirchiq', 'yangiobod', 'urgut',
  'konigil', "g'ijduvon", 'vobkent', 'hazorasp', "jarqo'rg'on", 'shohimardon', 'miraki',
];
const CITY_ALIASES: Record<string, string> = {
  tashkent: 'toshkent', ташкент: 'toshkent', samarkand: 'samarqand', самарканд: 'samarqand', bukhara: 'buxoro',
  бухар: 'buxoro', khiva: 'xiva', хив: 'xiva', termez: 'termiz', термез: 'termiz', нукус: 'nukus',
  shakhrisabz: 'shahrisabz', шахрисабз: 'shahrisabz', kokand: "qo'qon", коканд: "qo'qon", margilan: "marg'ilon",
  маргилан: "marg'ilon", fergana: "farg'ona", фергана: "farg'ona", andijan: 'andijon', андижан: 'andijon',
  наманган: 'namangan', муйнак: "mo'ynoq", гулистан: 'guliston', навои: 'navoiy', джизак: 'jizzax', риштан: 'rishton', байсун: 'boysun', zaamin: 'zomin', заамин: 'zomin', chimgan: 'chimyon', чимган: 'chimyon',
  charvak: 'chorvoq', чарвак: 'chorvoq', karshi: 'qarshi', карши: 'qarshi', urgench: 'urganch', ургенч: 'urganch',
};

export function findCities(text: string): string[] {
  const t = normalize(text);
  const out = new Set<string>();
  for (const c of CITY_STEMS) if (t.includes(c)) out.add(c);
  for (const [alias, c] of Object.entries(CITY_ALIASES)) if (t.includes(alias)) out.add(c);
  return [...out];
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}

export function parseIntentRules(text: string): Intent {
  const t = normalize(text);
  const intent: Intent = { categories: [], regions: [], suitableFor: [], tags: [] };

  let zooMatched = false;
  for (const r of RULES) {
    if (!r.re.test(t)) continue;
    // "hayvonot bog'i" topilgan bo'lsa, umumiy "bog'" qoidasi parkni qo'shmasin
    if (r.categories?.includes('zoo')) zooMatched = true;
    if (zooMatched && r.categories?.length === 1 && r.categories[0] === 'park' && !/\bpark|xiyobon|парк/.test(t)) continue;
    intent.categories.push(...(r.categories ?? []));
    intent.tags.push(...(r.tags ?? []));
    intent.suitableFor.push(...(r.suitableFor ?? []));
    intent.regions.push(...(r.regions ?? []));
  }
  // "Toshkent" — agar viloyat aniqlanmagan bo'lsa, shahar deb olamiz
  if (/toshkent|tashkent|ташкент/.test(t) && !intent.regions.includes('toshkent-v')) intent.regions.push('toshkent-sh');

  Object.assign(intent, parseBudget(t));
  if (/yaqin|yonimda|atrofimda|shu\s*yer|рядом|близко|поблизости|near/.test(t)) {
    intent.nearMe = true;
    intent.radiusKm = /piyoda|пешком|walk/.test(t) ? 3 : 15;
  }
  const km = t.match(/(\d+)\s*(km|км)/);
  if (km) intent.radiusKm = Number(km[1]);

  // So'zlashuv: "shanba-bozor", "dam olish kunlari", "vixodnoy" — 2 kun; "bugun/ertaga/bir kunga" — 1 kun
  if (/shanba.?(bozor|yakshanba)|dam olish kun|vixod|выходн|weekend|2 kun|ikki kun/.test(t)) intent.days = 2;
  else if (/bugun|ertaga|bir kun|1 kun|сегодня|завтра|one day/.test(t)) intent.days = 1;
  for (const c of findCities(text)) { const k = c.replace(/[^a-z]/g, ''); if (CITY_COORDS[k] && /dan\b|из\s|from\s/.test(t)) intent.fromCity = k; }

  intent.categories = uniq(intent.categories);
  intent.regions = uniq(intent.regions);
  intent.suitableFor = uniq(intent.suitableFor);
  intent.tags = uniq(intent.tags);
  if (!intent.categories.length && !intent.tags.length) intent.keywords = slugify(text).replace(/-/g, ' ').slice(0, 60);
  return intent;
}
