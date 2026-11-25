import type { Lang, PlaceDto } from './types.js';

const T = {
  free: { uz: 'Bepul', ru: 'Бесплатно', en: 'Free' },
  unknown: { uz: "Narx ko'rsatilmagan", ru: 'Цена не указана', en: 'Price not listed' },
  from: { uz: 'dan', ru: 'от', en: 'from' },
  sum: { uz: "so'm", ru: 'сум', en: 'UZS' },
};

export function money(n: number): string {
  return n.toLocaleString('ru-RU').replace(/ /g, ' ');
}

export function formatPrice(p: PlaceDto['price'], lang: Lang = 'uz'): string {
  const { min, max, note } = p;
  let s: string;
  if (min == null && max == null) s = T.unknown[lang];
  else if (min === 0 && (max == null || max === 0)) s = T.free[lang];
  else if (min != null && max != null && max !== min) s = `${money(min)} – ${money(max)} ${T.sum[lang]}`;
  else {
    const v = (min ?? max)!;
    s = lang === 'uz' ? `${money(v)} ${T.sum[lang]}${max == null ? ` ${T.from.uz}` : ''}` : `${max == null ? T.from[lang] + ' ' : ''}${money(v)} ${T.sum[lang]}`;
  }
  return note ? `${s} (${note})` : s;
}
