/** Oddiy geometriya: OSM relation a'zolaridan halqa yig'ish va nuqta-poligon tekshiruvi (PostGIS'siz). */
export type Pt = [number, number]; // [lon, lat]

const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Way bo'laklarini uchlari bo'yicha ulab, yopiq halqalarga yig'adi */
export function assembleRings(ways: Pt[][]): Pt[][] {
  const pool = ways.filter((w) => w.length > 1).map((w) => [...w]);
  const rings: Pt[][] = [];
  while (pool.length) {
    let ring = pool.shift()!;
    let grown = true;
    while (!same(ring[0], ring[ring.length - 1]) && grown) {
      grown = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i];
        if (same(w[0], end)) ring = ring.concat(w.slice(1));
        else if (same(w[w.length - 1], end)) ring = ring.concat([...w].reverse().slice(1));
        else continue;
        pool.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

export function pointInRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringArea(ring: Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

export interface Shape<T> { data: T; rings: Pt[][]; area: number; bbox: [number, number, number, number] }

export function makeShape<T>(data: T, rings: Pt[][]): Shape<T> {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings) for (const [x, y] of r) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return { data, rings, area: rings.reduce((s, r) => s + ringArea(r), 0), bbox: [minX, minY, maxX, maxY] };
}

/** Nuqtani o'z ichiga olgan eng kichik shakl (tuman ichidagi shahar ustun bo'lishi uchun) */
export function locate<T>(p: Pt, shapes: Shape<T>[]): Shape<T> | null {
  let best: Shape<T> | null = null;
  for (const s of shapes) {
    const [a, b, c, d] = s.bbox;
    if (p[0] < a || p[0] > c || p[1] < b || p[1] > d) continue;
    if (s.rings.some((r) => pointInRing(p, r)) && (!best || s.area < best.area)) best = s;
  }
  return best;
}
