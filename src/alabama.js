// Alabama property lines and owners, read from each county's own map service.
import { AL } from './al-counties.js';
const HALF = 20037508.342789244, D = Math.PI / 180;
const toX = lng => lng / 180 * HALF, toY = lat => Math.log(Math.tan(Math.PI / 4 + lat * D / 2)) / Math.PI * HALF;
export const ALABAMA = AL.map(([fips, name, src, rings]) => {
  const shape = rings.map(r => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i] / 1000, r[i + 1] / 1000]); return o; });
  const xs = shape.flat().map(p => p[0]), ys = shape.flat().map(p => p[1]);
  const c = { fips, name, shape, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  if (src) { const [url, how, oid, own, pid, ac, str] = src; Object.assign(c, { url, how, oid, own, pid, ac: ac.split(' ').filter(Boolean), str: str.split(' ').filter(Boolean) }); }
  return c;
});
const inRing = (x, y, r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit; } return hit; };
export const alCounty = (lng, lat) => ALABAMA.find(c => lng >= c.box[0] && lng <= c.box[2] && lat >= c.box[1] && lat <= c.box[3] && c.shape.some(r => inRing(lng, lat, r)));
// The outlines are rounded off, so near a county or state line more than one county can be the right one.
const NEAR = .004;
export function alNear(lng, lat) {
  const spots = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]].map(([a, b]) => alCounty(lng + a * NEAR, lat + b * NEAR));
  return { counties: [...new Set(spots.filter(Boolean))], only: spots.every(Boolean) };
}
const crosses = (a, b, [w, s, e, n]) => { // Does a segment touch a box?
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - w], [dx, e - a[0]], [-dy, a[1] - s], [dy, n - a[1]]]) { if (!p) { if (q < 0) return false; } else { const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } } }
  return true;
};
const lngOf = (z, x) => x / 2 ** z * 360 - 180, latOf = (z, y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) / D;
const seen = new Map();
// Which counties a map tile touches, and whether it sits wholly inside Alabama.
export function alTile(z, x, y) {
  const key = z + '/' + x + '/' + y; if (seen.has(key)) return seen.get(key);
  const w = lngOf(z, x), e = lngOf(z, x + 1), n = latOf(z, y), s = latOf(z, y + 1), b = [w - NEAR, s - NEAR, e + NEAR, n + NEAR], cx = (w + e) / 2, cy = (n + s) / 2;
  const counties = ALABAMA.filter(c => c.box[0] < b[2] && c.box[2] > b[0] && c.box[1] < b[3] && c.box[3] > b[1] && c.shape.some(r => inRing(cx, cy, r) || r.some((p, i) => crosses(p, r[(i + 1) % r.length], b))));
  const out = { counties, inside: counties.length > 0 && [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].every(p => alCounty(...p)), center: !!alCounty(cx, cy) };
  if (seen.size > 3000) seen.clear(); seen.set(key, out); return out;
}
const boxOf = (z, x, y) => { const s = 2 * HALF / 2 ** z; return [x * s - HALF, HALF - (y + 1) * s, (x + 1) * s - HALF, HALF - y * s]; };
const imgUrl = (c, z, x, y) => { const [, svc, id] = c.url.match(/(.*)\/(\d+)$/);
  return svc + '/export?' + new URLSearchParams({ f: 'image', format: 'png32', transparent: 'true', size: '512,512', dpi: '96', bboxSR: 3857, imageSR: 3857, bbox: boxOf(z, x, y).join(','),
    dynamicLayers: JSON.stringify([{ id: +id, source: { type: 'mapLayer', mapLayerId: +id }, minScale: 0, maxScale: 0, drawingInfo: { showLabels: false, renderer: { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSNull', outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 214, 64, 255], width: 2.4 } } } } }]) }); };
const vecUrl = (c, z, x, y) => c.url + '/query?' + new URLSearchParams({ f: 'json', where: '1=1', geometry: boxOf(z, x, y).join(','), geometryType: 'esriGeometryEnvelope', inSR: 3857, outSR: 3857,
  spatialRel: 'esriSpatialRelIntersects', returnGeometry: 'true', outFields: c.oid, geometryPrecision: 1, maxAllowableOffset: z > 14 ? 1 : 3 });
// Counties we draw ourselves are fetched in blocks at zoom 14 or 15, whatever the map zoom.
function blocks(z, x, y) {
  if (z < 14) { const k = 2 ** (14 - z), o = []; for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) o.push([14, x * k + i, y * k + j]); return o; }
  const k = 2 ** Math.max(0, z - 15); return [[Math.min(z, 15), Math.floor(x / k), Math.floor(y / k)]];
}
export const alLines = (z, x, y) => alTile(z, x, y).counties.filter(c => c.url).map(c => c.how === 'x' ? { img: imgUrl(c, z, x, y) } : { vec: blocks(z, x, y).map(b => ({ c, b, url: vecUrl(c, ...b) })) });
const kids = ({ c, b: [z, x, y] }) => [0, 1].flatMap(i => [0, 1].map(j => { const b = [z + 1, x * 2 + i, y * 2 + j]; return { c, b, url: vecUrl(c, ...b) }; }));
// A crowded block comes back cut short, so ask again in quarters.
export async function vecBlock(v, get = u => fetch(u, { signal: AbortSignal.timeout(30000) })) {
  const r = await get(v.url); if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); if (j.error) throw new Error(j.error.message || 'The county’s map refused the request');
  if (j.exceededTransferLimit && v.b[0] < 18) return (await Promise.all(kids(v).map(k => vecBlock(k, get)))).flat();
  return (j.features || []).flatMap(f => f.geometry?.rings || []);
}
const recent = new Map();
export function vecRings(v) {
  if (!recent.has(v.url)) { const p = vecBlock(v); p.catch(() => recent.delete(v.url)); recent.set(v.url, p); if (recent.size > 60) recent.delete(recent.keys().next().value); }
  return recent.get(v.url);
}
export function drawRings(ctx, size, z, x, y, rings) {
  const [w, , e, n] = boxOf(z, x, y), k = size / (e - w); ctx.beginPath();
  for (const r of rings) r.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo']((p[0] - w) * k, (n - p[1]) * k));
  ctx.stroke();
}

const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const area = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
// These servers list a parcel's outside edge clockwise and its cutouts counterclockwise.
export function toGeo(rings) {
  const outer = [], holes = []; for (const r of rings || []) if (r.length > 3) (area(r) <= 0 ? outer : holes).push(r);
  if (!outer.length) return holes.length ? { type: 'MultiPolygon', coordinates: holes.map(h => [h]) } : null;
  const polys = outer.map(o => [o]); for (const h of holes) (polys.find(p => inRing(h[0][0], h[0][1], p[0])) || polys[0]).push(h);
  return { type: 'MultiPolygon', coordinates: polys };
}
const measure = rings => { const k = Math.cos((rings[0]?.[0]?.[1] || 33) * D) * 111320 * 110900 / 4046.856; return Math.abs(rings.reduce((s, r) => s + area(r), 0)) * k; };
const shape = (c, a, rings) => {
  const pid = clean(a[c.pid]), num = v => { const n = Number(v); return n > 0 ? n : null; };
  return { id: `${c.fips}_${pid.replace(/[^A-Za-z0-9]/g, '')}_${a[c.oid]}`, layer: c.fips, fid: a[c.oid], owner: clean(a[c.own]) || 'Owner not listed', parcel: pid,
    acres: c.ac.map(f => num(a[f])).find(Boolean) || (rings ? measure(rings) : null), county: `${c.name} County, AL`, str: c.str.map(f => clean(a[f])).filter(Boolean).join('-'), geometry: rings ? toGeo(rings) : null };
};
async function query(c, params) {
  const r = await fetch(c.url + '/query?' + new URLSearchParams({ f: 'json', outFields: [...new Set([c.oid, c.own, c.pid, ...c.ac, ...c.str])].filter(Boolean).join(','), outSR: 4326, geometryPrecision: 6, ...params }), { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); if (j.error) throw new Error('That county’s map didn’t answer. Try again in a minute.'); return j.features || [];
}
export const alAt = (c, lng, lat) => query(c, { geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', returnGeometry: true })
  .then(fs => fs.filter(f => f.geometry?.rings).map(f => shape(c, f.attributes, f.geometry.rings)));
export async function alById(fips, fid) { const c = ALABAMA.find(c => c.fips === fips), f = (await query(c, { objectIds: fid, returnGeometry: true }))[0]; return f?.geometry ? shape(c, f.attributes, f.geometry.rings) : null; }
export async function alByOwner(fips, words) {
  const c = ALABAMA.find(c => c.fips === fips);
  return (await query(c, { where: words.map(w => `UPPER(${c.own}) LIKE '%${w}%'`).join(' AND '), returnGeometry: false })).map(f => shape(c, f.attributes, null)).sort((a, b) => (b.acres || 0) - (a.acres || 0));
}
