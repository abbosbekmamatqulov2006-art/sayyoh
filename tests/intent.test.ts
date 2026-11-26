import { describe, expect, it } from 'vitest';
import { normalize, parseIntentRules } from '../src/ai/intent.js';
import { navLinks } from '../src/core/nav.js';
import { formatPrice } from '../src/core/format.js';
import { mapCategory, toPlace } from '../scripts/import-osm.js';

describe('intent (qoidaga asoslangan)', () => {
  it("bolali oila + Toshkent + byudjet", () => {
    const i = parseIntentRules("Shanba kuni 2 ta bolam bilan Toshkentda boradigan joy, 300 ming so'mgacha");
    expect(i.suitableFor).toEqual(expect.arrayContaining(['kids', 'family']));
    expect(i.regions).toEqual(['toshkent-sh']);
    expect(i.maxPrice).toBe(300_000);
  });

  it("hayvonot bog'i parkka aylanib ketmaydi", () => {
    const i = parseIntentRules("hayvonot bog'iga bormoqchimiz");
    expect(i.categories).toContain('zoo');
    expect(i.categories).not.toContain('park');
  });

  it("Chimyon -> Toshkent viloyati, tog' -> tabiat", () => {
    const i = parseIntentRules("Chimyon atrofida tog'da dam olish");
    expect(i.regions).toEqual(['toshkent-v']);
    expect(i.categories).toContain('tabiat');
    expect(i.tags).toContain('mountain');
  });

  it('ruscha so‘rov', () => {
    const i = parseIntentRules('Где поесть плов в Ташкенте');
    expect(i.categories).toContain('restoran');
    expect(i.regions).toEqual(['toshkent-sh']);
  });

  it("o'zbek kirill matni", () => {
    expect(normalize('Ҳайвонот боғи')).toBe("hayvonot bog'i");
    expect(parseIntentRules('Самарқанддаги зиёратгоҳлар').regions).toEqual(['samarqand']);
  });

  it('yaqin joy va bepul', () => {
    const i = parseIntentRules('yaqin atrofda bepul park bormi');
    expect(i.nearMe).toBe(true);
    expect(i.freeOnly).toBe(true);
    expect(i.categories).toContain('park');
  });

  it('oddiy raqam byudjet deb olinmaydi', () => {
    expect(parseIntentRules('4 kishi Samarqandga').maxPrice).toBeUndefined();
    expect(parseIntentRules('1,5 mln so‘m').maxPrice).toBe(1_500_000);
  });
});

describe('yordamchi funksiyalar', () => {
  it('navigator havolalari https', () => {
    const n = navLinks(41.3112, 69.2797);
    expect(n.google).toBe('https://www.google.com/maps/dir/?api=1&destination=41.311200,69.279700');
    expect(n.yandex).toContain('rtext=~41.311200%2C69.279700');
    expect(n.twoGis).toBe('https://2gis.uz/geo/69.279700%2C41.311200');
  });

  it('narx formati', () => {
    expect(formatPrice({ min: 0, max: null, note: null })).toBe('Bepul');
    expect(formatPrice({ min: null, max: null, note: null })).toBe("Narx ko'rsatilmagan");
    expect(formatPrice({ min: 50000, max: 120000, note: null })).toBe("50 000 – 120 000 so'm");
    expect(formatPrice({ min: 30000, max: null, note: 'kattalar' })).toBe("30 000 so'm dan (kattalar)");
  });

  it('OSM teglarini moslash', () => {
    expect(mapCategory({ tourism: 'zoo' })).toBe('zoo');
    expect(mapCategory({ amenity: 'place_of_worship', historic: 'yes' })).toBe('ziyoratgoh');
    // Oddiy masjid ham olinadi, lekin 'local' tegi bilan (faqat joy kam tumanlarda e'lon qilinadi)
    expect(mapCategory({ amenity: 'place_of_worship' })).toBe('ziyoratgoh');
    expect(toPlace({ type: 'node', id: 8, lat: 41.3, lon: 69.2, tags: { amenity: 'place_of_worship', name: 'Ko‘kcha masjidi' } }, 'toshkent-sh')?.tags).toContain('local');
    expect(toPlace({ type: 'node', id: 9, lat: 41.3, lon: 69.2, tags: { amenity: 'place_of_worship', historic: 'yes', name: 'Juma masjidi' } }, 'toshkent-sh')?.tags).not.toContain('local');
    expect(mapCategory({ leisure: 'park' })).toBe('park');
    const p = toPlace({ type: 'way', id: 7, center: { lat: 41.3, lon: 69.2 }, tags: { tourism: 'museum', name: 'Muzey', 'name:ru': 'Музей' } }, 'toshkent-sh');
    expect(p).toMatchObject({ category: 'muzey', source: 'osm', source_ref: 'way/7', status: 'draft', lat: 41.3 });
  });
});

describe('intent — 26-noyabr tuzatishlari', () => {
  it('hostel va mehmon uyini mehmonxonadan ajratadi', () => {
    expect(parseIntentRules('arzon hostel buxoro').categories).toEqual(['hostel']);
    expect(parseIntentRules('Xivada mehmon uyi kerak').categories).toEqual(['mehmon-uyi']);
  });
  it('kirillcha shahar nomlaridan hududni topadi', () => {
    expect(parseIntentRules('Нукусда музей').regions).toContain('qoraqalpogiston');
    expect(parseIntentRules('Что посмотреть в Термезе').regions).toContain('surxondaryo');
  });
  it('"nima ko\'rish mumkin" diqqatga sazovor joylarni so\'raydi', () => {
    expect(parseIntentRules("Xivada nima ko'rish mumkin").categories).toEqual(['diqqatga-sazovor', 'tarixiy', 'muzey']);
  });
});

describe("intent — so'zlashuv va qisqa safar", () => {
  it('shanba-bozor = 2 kun, chiqish shahri', () => {
    const it1 = parseIntentRules('hop shanba bozor kunga togirlab dam olishga chiqmoqchiman oilam bilan');
    expect(it1.days).toBe(2);
    expect(it1.suitableFor).toContain('family');
    expect(parseIntentRules('Samarqanddan ertaga bir kunga qayerga borsak').fromCity).toBe('samarqand');
  });
});
