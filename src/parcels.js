import { COUNTIES } from './counties.js';
import { ALABAMA, alAt, alById, alByOwner, alCounty, alLines, alNear, alTile, vecBlock } from './alabama.js';
// Mississippi statewide parcels: MDEQ / MARIS, compiled from the 82 county tax offices.
// Layer 1 is the west half of the state, layer 2 the east half.
// When MARIS posts a newer year, change YEAR and SERVICE here and rebuild.
export const YEAR = 2024;
const SERVICE = 'https://gis.mississippi.edu/server/rest/services/Cadastral/MS_Parcels_August_2024/MapServer';
const LAYERS = [1, 2];
const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/';
const FIELDS = 'FID,PARNO,OWNNAME,TAXACRES,GISACRES,CNTYNAME,SECTION,TWSP,RANGE';
const HALF = 20037508.342789244;

const style = JSON.stringify(LAYERS.map(id => ({
  id, source: { type: 'mapLayer', mapLayerId: id },
  drawingInfo: { showLabels: false, renderer: { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSNull',
    outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 214, 64, 255], width: 2.4 } } } }
})));
function parcelTile(z, x, y) {
  const s = 2 * HALF / 2 ** z;
  return SERVICE + '/export?' + new URLSearchParams({ f: 'image', format: 'png32', transparent: 'true', size: '512,512', dpi: '96',
    bboxSR: '3857', imageSR: '3857', bbox: [x * s - HALF, HALF - (y + 1) * s, (x + 1) * s - HALF, HALF - y * s].join(','), dynamicLayers: style });
}
// Everything needed to draw the lines on one map square: Mississippi's map, plus any Alabama counties it touches.
const inMiss = (z, x, y) => { const n = 2 ** z, w = x / n * 360 - 180, e = (x + 1) / n * 360 - 180; return e > -91.7 && w < -88.05 && !alTile(z, x, y).inside; };
export const lineParts = (z, x, y) => [...(inMiss(z, x, y) ? [{ img: parcelTile(z, x, y) }] : []), ...alLines(z, x, y)];
export const baseTile = (kind, z, x, y) => kind === 'street' ? `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
  : `${USGS}${kind === 'topo' ? 'USGSTopo' : 'USGSImageryOnly'}/MapServer/tile/${z}/${y}/${x}`;
// 2025 statewide photos at 30 cm a pixel, for close zoom where the USGS photos turn blurry.
const boxOf = (z, x, y) => { const s = 2 * HALF / 2 ** z; return [x * s - HALF, HALF - (y + 1) * s, (x + 1) * s - HALF, HALF - y * s].join(','); };
const alSharp = (z, x, y) => 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?'
  + new URLSearchParams({ f: 'image', format: 'jpg', size: '512,512', bboxSR: '3857', imageSR: '3857', bbox: boxOf(z, x, y) });
export const sharpTile = (z, x, y) => alTile(z, x, y).center ? alSharp(z, x, y) : 'https://gis.mississippi.edu/server/rest/services/Raster/MS_NAIP_2025_Cache/MapServer/export?'
  + new URLSearchParams({ f: 'image', format: 'jpg', size: '512,512', bboxSR: '3857', imageSR: '3857', bbox: boxOf(z, x, y) });

async function query(layer, params) {
  const r = await fetch(`${SERVICE}/${layer}/query?` + new URLSearchParams(params), { signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'The parcel server refused the request');
  return j;
}
const clean = v => String(v ?? '').trim();
const shape = (layer, p, geometry) => ({
  id: `${YEAR}_${layer}_${p.FID}`, layer, fid: p.FID, owner: clean(p.OWNNAME) || 'Owner not listed', parcel: clean(p.PARNO),
  acres: Number(p.TAXACRES) || Number(p.GISACRES) || null, county: clean(p.CNTYNAME),
  str: [p.SECTION, p.TWSP, p.RANGE].map(clean).filter(Boolean).join('-'), geometry
});
async function missAt(lng, lat) {
  const res = await Promise.all(LAYERS.map(l => query(l, { f: 'geojson', geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint',
    inSR: 4326, outSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: FIELDS, returnGeometry: true, geometryPrecision: 6 })
    .then(j => (j.features || []).filter(f => f.geometry).map(f => shape(l, f.properties, f.geometry)))));
  return res.flat();
}
export async function parcelsAt(lng, lat) {
  const al = alNear(lng, lat), jobs = al.counties.filter(c => c.url).map(c => alAt(c, lng, lat));
  if (!al.only) jobs.push(missAt(lng, lat));
  const done = await Promise.allSettled(jobs), found = done.flatMap(d => d.value || []), bad = done.find(d => d.reason);
  if (!found.length && bad) throw bad.reason;
  return found;
}
// The Alabama county at a spot, if its lines aren't available.
export const noLines = (lng, lat) => { const c = alCounty(lng, lat); return c && !c.url ? c.name : ''; };
export const inAlabama = (lng, lat) => !!alCounty(lng, lat);
export async function parcelById(layer, fid) {
  if (String(layer).startsWith('al')) return alById(layer, fid);
  const j = await query(layer, { f: 'geojson', objectIds: fid, outFields: FIELDS, outSR: 4326, returnGeometry: true, geometryPrecision: 6 });
  const f = j.features?.[0];
  return f?.geometry ? shape(layer, f.properties, f.geometry) : null;
}
export async function parcelsByOwner(fips, name) {
  const words = name.toUpperCase().replace(/[^A-Z0-9 &.-]/g, ' ').split(/\s+/).filter(Boolean);
  if (!/^(al)?\d{3}$/.test(fips) || words.join('').length < 3) throw new Error('Type at least three letters of the name');
  if (fips.startsWith('al')) return alByOwner(fips, words);
  const where = [`CNTYFIPS='${fips}'`, ...words.map(w => `OWNNAME LIKE '%${w}%'`)].join(' AND ');
  const c = COUNTIES.find(c => c.fips === fips);
  const j = await query(c.layer, { f: 'json', where, outFields: FIELDS, returnGeometry: false,
    geometry: c.box, geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' });
  return (j.features || []).map(f => shape(c.layer, f.attributes, null)).sort((a, b) => (b.acres || 0) - (a.acres || 0));
}
export { COUNTIES, ALABAMA, vecBlock };
