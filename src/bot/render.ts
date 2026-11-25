import { InlineKeyboard } from 'grammy';
import { config } from '../core/config.js';
import { formatPrice } from '../core/format.js';
import type { PlaceDto } from '../core/types.js';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SUITABLE_UZ: Record<string, string> = {
  family: 'oila', kids: 'bolalar', couples: 'juftliklar', friends: "do'stlar", solo: 'yakka sayohatchi', elderly: 'keksalar',
};

/** Yo'l havolasi: ommaviy https manzil bo'lsa, bosishlar statistikasi uchun o'zimizning redirect orqali */
export function routeUrl(p: PlaceDto, provider: 'google' | 'yandex' | 'twoGis'): string {
  if (config.publicBaseUrl.startsWith('https://')) return `${config.publicBaseUrl}/go/${p.id}/${provider}?c=bot`;
  return p.nav[provider];
}

export function placeCard(p: PlaceDto): { text: string; keyboard: InlineKeyboard } {
  const lines: string[] = [];
  lines.push(`${p.category.icon ?? '📍'} <b>${esc(p.name)}</b>`);
  lines.push(`<i>${esc(p.category.name)} · ${p.district ? esc(p.district.name) + ', ' : ''}${esc(p.region.name)}</i>`);
  if (p.description) lines.push('', esc(p.description));
  lines.push('');
  if (p.address) lines.push(`📍 ${esc(p.address)}`);
  if (p.distanceKm != null) lines.push(`🚶 ${p.distanceKm} km uzoqlikda`);
  lines.push(`💰 ${esc(formatPrice(p.price, 'uz'))}`);
  if (p.openingHours) lines.push(`🕘 ${esc(p.openingHours)}`);
  if (p.stars) lines.push(`⭐ ${'★'.repeat(p.stars)}`);
  if (p.rooms) lines.push(`🛏 ${p.rooms} xona${p.beds ? `, ${p.beds} o‘rin` : ''}`);
  if (p.phone) lines.push(`📞 ${esc(p.phone)}`);
  if (p.telegram) lines.push(`✈️ ${esc(p.telegram)}`);
  if (p.instagram) lines.push(`📸 ${esc(p.instagram)}`);
  if (p.suitableFor.length) lines.push(`👥 Kimlar uchun: ${p.suitableFor.map((s) => SUITABLE_UZ[s] ?? s).join(', ')}`);
  if (p.photos[0]?.author) lines.push('', `<i>📷 ${esc(p.photos[0].author)}${p.photos[0].license ? ` · ${esc(p.photos[0].license.replace(/\s*\(https?:[^)]*\)/, ''))}` : ''}</i>`);
  if (p.locationPrecision === 'district') lines.push('', '<i>📍 Xaritadagi aniq nuqtasi hali yo‘q — navigator manzil bo‘yicha qidiradi</i>');
  else if (!p.coordinatesVerified) lines.push('', '<i>⚠️ Manzil hali tekshirilmagan</i>');

  const kb = new InlineKeyboard()
    .url('🗺 Google Maps', routeUrl(p, 'google'))
    .url('🧭 Yandex', routeUrl(p, 'yandex'))
    .row()
    .url('📌 2GIS', routeUrl(p, 'twoGis'));
  if (p.website) kb.url('🌐 Sayt', p.website);
  return { text: lines.join('\n'), keyboard: kb };
}

export const PAGE = 8;

export function placeListKeyboard(items: PlaceDto[], total: number, offset: number, cbPrefix: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of items) {
    const dist = p.distanceKm != null ? ` · ${p.distanceKm} km` : '';
    kb.text(`${p.category.icon ?? '📍'} ${p.name}${dist}`.slice(0, 60), `p:${p.id}`).row();
  }
  const nav: [string, string][] = [];
  if (offset > 0) nav.push(['⬅️ Oldingi', `${cbPrefix}:${Math.max(offset - PAGE, 0)}`]);
  if (offset + PAGE < total) nav.push(['Keyingi ➡️', `${cbPrefix}:${offset + PAGE}`]);
  for (const [label, data] of nav) kb.text(label, data);
  return kb;
}
