/** O'zbek kirill yozuvini lotinga o'girish (rasmiy qoidalar asosida, soddalashtirilgan). */
const MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ч: 'ch', ш: 'sh', щ: 'sh', ъ: "'",
  ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: "o'", қ: 'q', ғ: "g'", ҳ: 'h',
};
const VOWELS = 'аеёиоуэюяўАЕЁИОУЭЮЯЎ';

export function hasCyrillic(s: string): boolean {
  return /[Ѐ-ӿ]/.test(s);
}

export function cyrToLat(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const lower = ch.toLowerCase();
    const prev = s[i - 1] ?? ' ';
    let r: string;
    if (lower === 'е') r = /[\s\-"«(]/.test(prev) || i === 0 || VOWELS.includes(prev) ? 'ye' : 'e';
    else if (lower === 'ц') r = VOWELS.includes(prev) ? 'ts' : 's';
    else r = MAP[lower] ?? ch;
    if (ch !== lower && r.length) r = r[0].toUpperCase() + r.slice(1);
    out += r;
  }
  return out;
}

/** Nomni ko'rinish uchun tozalash: KATTA HARFLI yozuvni Bosh harfli qilish, ortiqcha bo'shliqlar */
export function tidyName(s: string): string {
  let t = s.replace(/\s+/g, ' ').replace(/[“”„]/g, '"').trim();
  if (hasCyrillic(t)) t = cyrToLat(t);
  if (t === t.toUpperCase() && /[A-Z]{3}/.test(t)) {
    t = t.toLowerCase().replace(/(^|[\s"(«\-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  }
  return t;
}
