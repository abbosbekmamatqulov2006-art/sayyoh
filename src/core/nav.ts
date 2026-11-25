import type { NavLinks } from './types.js';

/**
 * Navigatorga yo'naltiruvchi havolalar.
 * Hammasi https — Telegram inline tugmalari faqat http(s) havolani qabul qiladi.
 * Telefonda ilova o'rnatilgan bo'lsa, havola o'sha ilovada ochiladi.
 */
export function navLinks(lat: number, lon: number): NavLinks {
  const la = lat.toFixed(6);
  const lo = lon.toFixed(6);
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${la},${lo}`,
    yandex: `https://yandex.uz/maps/?rtext=~${la}%2C${lo}&rtt=auto`,
    twoGis: `https://2gis.uz/geo/${lo}%2C${la}`,
  };
}
