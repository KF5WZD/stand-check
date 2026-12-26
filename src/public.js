// Public land in Mississippi, drawn in red. The outlines are in public-land.json, so they work without signal.
// Sources: USGS PAD-US 4.1 (forests, refuges, parkway, coast), MDWFP (WMAs, state parks) and
// the 2024 county tax parcels owned by the United States around each Corps of Engineers project.
import L from 'leaflet';
export const KINDS = {
  wma: ['Wildlife management area', 'Each WMA has its own permit, seasons and rules. Check yours at mdwfp.com before you hunt.'],
  corps: ['U.S. Army Corps of Engineers', 'The Corps sets its own permits, seasons and closed areas here, and they can differ from the state’s. Check with the lake or waterway office.'],
  forest: ['National forest', 'Parts of the forest are also WMAs with their own rules. Check with the Forest Service and mdwfp.com.'],
  refuge: ['U.S. Fish and Wildlife Service', 'Refuges have their own permits, seasons and closed areas. Check with the refuge before you hunt.'],
  park: ['State park or historic site', 'Assume there’s no hunting unless the park says so.'],
  nps: ['National Park Service', 'Assume there’s no hunting unless the Park Service says so.'],
  coast: ['State coastal preserve', 'Preserve outlines can include private tracts. Check the owner before you go in.'],
  lake: ['State fishing lake', 'Check the lake’s own rules at mdwfp.com.'],
  fed: ['Federal land', 'We don’t know if this is open to hunting. Ask the owner first.']
};
let areas = null, loading = null;
const ring = f => { let x = 0, y = 0; const r = []; for (let i = 0; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; r.push([y / 1e5, x / 1e5]); } return r; };
export function loadPublic() {
  return areas ? Promise.resolve(areas) : loading ??= fetch('public-land.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(rows => areas = rows.map(a => {
    const polys = a.g.map(p => p.map(ring));
    return { name: a.n, kind: a.k, acres: a.a, at: a.p, polys, box: L.latLngBounds(polys.flatMap(p => p[0])), boxes: polys.map(p => L.latLngBounds(p[0])) };
  })).catch(e => { loading = null; throw e; });
}
const inside = (y, x, r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [yi, xi] = r[i], [yj, xj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit; } return hit; };
const has = (a, lat, lng) => { const p = L.latLng(lat, lng); return a.box.contains(p) && a.polys.some((r, i) => a.boxes[i].contains(p) && inside(lat, lng, r[0]) && !r.slice(1).some(h => inside(lat, lng, h))); };
// Every public area at a spot. A WMA inside a national forest gives both, smallest first.
export const publicAt = (lat, lng) => (areas || []).filter(a => has(a, lat, lng)).sort((a, b) => a.acres - b.acres);
export function publicLayer(map) {
  map.createPane('public').style.cssText += 'z-index:405;pointer-events:none';
  map.createPane('publicnames').style.cssText += 'z-index:450;pointer-events:none';
  const canvas = L.canvas({ pane: 'public', padding: .3 }), g = L.layerGroup(), names = L.layerGroup(); let edge = [], halo = [];
  const style = () => { const z = map.getZoom(); return { w: z < 9 ? 1.2 : z < 12 ? 1.8 : 3, fill: z < 13 ? .16 : 0, halo: z < 12 ? 0 : .5 }; };
  function restyle() {
    const s = style(); edge.forEach(l => l.setStyle({ weight: s.w, fillOpacity: s.fill })); halo.forEach(l => l.setStyle({ opacity: s.halo })); label();
  }
  // When an area's usual label point is off the screen, use the part of it nearest the middle.
  function spot(a) {
    const { x, y } = map.getSize(); let best = null, far = 1e9;
    for (let i = 1; i < 8; i++) for (let j = 2; j < 8; j++) {
      const px = [x * i / 8, y * j / 10], d = Math.hypot(px[0] - x / 2, px[1] - y / 2); if (d >= far) continue;
      const ll = map.containerPointToLatLng(px); if (has(a, ll.lat, ll.lng)) { best = [ll.lat, ll.lng]; far = d; }
    }
    return best;
  }
  // Name what fits on the screen, biggest first, without stacking names on each other.
  function label() {
    names.clearLayers(); const z = map.getZoom(); if (z < 9 || !map.hasLayer(g)) return;
    const view = map.getBounds(), used = [];
    for (const a of [...(areas || [])].sort((a, b) => b.acres - a.acres)) {
      if (!view.intersects(a.box)) continue;
      const p = map.latLngToContainerPoint(a.box.getNorthWest()), q = map.latLngToContainerPoint(a.box.getSouthEast());
      if (Math.max(q.x - p.x, q.y - p.y) < 60) continue;
      const at = view.contains(a.at) ? a.at : spot(a); if (!at) continue;
      const c = map.latLngToContainerPoint(at), w = Math.min(150, a.name.length * 8) / 2 + 6, h = a.name.length > 18 ? 20 : 11;
      if (used.some(u => Math.abs(u.x - c.x) < u.w + w && Math.abs(u.y - c.y) < u.h + h)) continue;
      used.push({ x: c.x, y: c.y, w, h });
      const el = document.createElement('span'); el.textContent = a.name;
      L.marker(at, { pane: 'publicnames', interactive: false, keyboard: false, icon: L.divIcon({ className: 'pubname', iconSize: [150, 0], html: el }) }).addTo(names);
    }
  }
  map.on('zoomend', () => map.hasLayer(g) && restyle()); map.on('moveend', label);
  return { async show() {
    await loadPublic();
    if (!edge.length) for (const a of areas) {
      halo.push(L.polygon(a.polys, { renderer: canvas, interactive: false, color: '#2A0305', weight: 6, opacity: 0, fill: false }).addTo(g));
      edge.push(L.polygon(a.polys, { renderer: canvas, interactive: false, color: '#FF2A2A', weight: 1.2, fillColor: '#FF2A2A', fillOpacity: .16 }).addTo(g));
    }
    g.addTo(map); names.addTo(map); restyle();
  }, hide() { g.remove(); names.remove(); } };
}
