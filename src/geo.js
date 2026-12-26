// Geometry helpers. Points are [lng, lat]. Land is a list of GeoJSON geometries.
const M_LAT = 110574, YD = 1.09361;
const mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);

function inRing([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
export const polys = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
export const inGeom = (p, g) => polys(g).some(rings => inRing(p, rings[0]) && !rings.slice(1).some(h => inRing(p, h)));
export const inLand = (p, land) => land.some(g => inGeom(p, g));

// Where a point stands against our land. Looks outward in rings, so a line shared by two
// of our own parcels does not count as a property line.
export function landCheck(p, land, accuracyM = 0) {
  if (!land.length) return { state: 'none' };
  const on = inLand(p, land), accYd = accuracyM * YD;
  let yards = null;
  search: for (let d = 5; d <= 150; d += 5) {
    for (let a = 0; a < 360; a += 10) {
      const m = d / YD, r = a * Math.PI / 180;
      const q = [p[0] + m * Math.sin(r) / mLng(p[1]), p[1] + m * Math.cos(r) / M_LAT];
      if (inLand(q, land) !== on) { yards = d; break search; }
    }
  }
  const unsure = accYd > 150 || (yards !== null && yards <= accYd);
  return { state: unsure ? 'unsure' : on ? 'on' : 'off', on, yards, accYd: Math.round(accYd) };
}

export function bounds(points) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of points) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return points.length ? { w, s, e, n } : null;
}
export const geomPoints = g => polys(g).flatMap(r => r[0]);
export function pad(b, miles) {
  const m = miles * 1609.34, dy = m / M_LAT, dx = m / mLng((b.s + b.n) / 2);
  return { w: b.w - dx, e: b.e + dx, s: b.s - dy, n: b.n + dy };
}
export function tilesIn(b, z) {
  const n = 2 ** z, X = l => Math.floor((l + 180) / 360 * n);
  const Y = l => { const r = l * Math.PI / 180; return Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n); };
  const out = [];
  for (let x = X(b.w); x <= X(b.e); x++) for (let y = Y(b.n); y <= Y(b.s); y++) out.push([z, x, y]);
  return out;
}
// Sunset, good to a couple of minutes at Mississippi latitudes.
export function sunset(date, lat, lng) {
  const day = Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 864e5);
  const g = 2 * Math.PI / 365 * (day - 1 + .75), c = Math.cos, s = Math.sin;
  const eq = 229.18 * (.000075 + .001868 * c(g) - .032077 * s(g) - .014615 * c(2 * g) - .040849 * s(2 * g));
  const dec = .006918 - .399912 * c(g) + .070257 * s(g) - .006758 * c(2 * g) + .000907 * s(2 * g) - .002697 * c(3 * g) + .00148 * s(3 * g);
  const la = lat * Math.PI / 180;
  const ha = Math.acos(c(90.833 * Math.PI / 180) / (c(la) * c(dec)) - Math.tan(la) * Math.tan(dec)) * 180 / Math.PI;
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) + (720 - 4 * (lng - ha) - eq) * 6e4);
}
