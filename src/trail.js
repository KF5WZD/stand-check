// A private trail for scouting. Walks and marked spots stay in this phone's own storage and are never sent anywhere.
import L from 'leaflet';
const KEEP = 20;
export const SPOTS = { rub: 'Rub', scrape: 'Scrape', bed: 'Bedding', path: 'Deer trail', food: 'Food', water: 'Water', tree: 'Good tree', other: 'Other' };
const yards = (a, b) => L.latLng(a[0], a[1]).distanceTo([b[0], b[1]]) * 1.09361;
export const length = w => (w?.segs || []).reduce((n, s) => n + s.reduce((m, p, i) => i ? m + yards(s[i - 1], p) : m, 0), 0);
export const far = yd => yd < 880 ? `${Math.round(yd)} yards` : `${(yd / 1760).toFixed(1)} miles`;

export function makeTrail({ ls, rand, map }) {
  const layer = L.layerGroup().addTo(map); let camp = null, D = { walks: [], spots: [] }, saved = 0, lock = null, gap = false, onSpot = () => {}, showing = null;
  const save = () => { saved = Date.now(); const t = JSON.stringify(D); ls.set('trail-' + camp, t); return ls.get('trail-' + camp) === t; };
  const now = () => D.walks.find(w => !w.end);
  async function awake() { try { if (now() && !document.hidden && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => lock = null); if (!now()) lock?.release(); } } catch (e) { console.warn(e); } }
  function draw() {
    layer.clearLayers(); const w = now() || D.walks.find(w => w.id === showing);
    if (w) {
      for (const s of w.segs) if (s.length) { const pts = s.map(p => [p[0], p[1]]); L.polyline(pts, { color: '#fff', weight: 7, opacity: .9, interactive: false }).addTo(layer); L.polyline(pts, { color: '#2F7DFF', weight: 4, interactive: false }).addTo(layer); }
      // Where the phone was asleep, we don't know the way walked. Show a dashed guess.
      const full = w.segs.filter(s => s.length); full.slice(1).forEach((s, i) => L.polyline([full[i].at(-1), s[0]].map(p => [p[0], p[1]]), { color: '#2F7DFF', weight: 3, dashArray: '2 8', interactive: false }).addTo(layer));
    }
    for (const s of D.spots) { const el = document.createElement('span'); el.textContent = s.name;
      L.marker([s.lat, s.lng], { title: s.name, zIndexOffset: 300, icon: L.divIcon({ className: 'spot', iconSize: [34, 34], html: el }) }).addTo(layer).on('click', () => onSpot(s.id)); }
  }
  return {
    now, awake, draw, onSpot: f => onSpot = f, get spots() { return D.spots; }, get walks() { return D.walks; }, get showing() { return showing; },
    canStayOn: () => 'wakeLock' in navigator,
    open(id) { camp = id; showing = null; D = { walks: [], spots: [] }; try { D = { ...D, ...JSON.parse(ls.get('trail-' + id) || '{}') }; } catch {}
      const w = now(); if (w && Date.now() - (w.last || w.at) > 12 * 36e5) { w.end = w.last || w.at; save(); } if (now()) gap = true; draw(); },
    start() { showing = null; D.walks.unshift({ id: rand(8), at: Date.now(), segs: [[]] }); D.walks.splice(KEEP); gap = false; save(); awake(); draw(); },
    stop() { const w = now(); if (!w) return null; w.end = Date.now(); w.segs = w.segs.filter(s => s.length); lock?.release().catch(() => {}); lock = null;
      if (length(w) < 10) D.walks = D.walks.filter(x => x !== w); else showing = w.id; save(); draw(); return w; },
    // GPS wanders while you stand still, so only count a real move.
    add(p) { const w = now(); if (!w || p.acc > 40) return false; w.last = Date.now(); if (gap) { if (w.segs.at(-1).length) w.segs.push([]); gap = false; }
      const s = w.segs.at(-1), q = [+p.lat.toFixed(6), +p.lng.toFixed(6)], last = s.at(-1); if (last && yards(last, q) < Math.max(7, p.acc * .6)) return false;
      s.push(q); draw(); if (Date.now() - saved > 8000) save(); return true; },
    asleep() { if (!now()) return; gap = true; save(); },
    keep: () => now() && save(),
    show(id) { showing = id; draw(); const w = D.walks.find(w => w.id === id), pts = w?.segs.flat().map(p => [p[0], p[1]]); if (pts?.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 17 }); },
    dropWalk(id) { D.walks = D.walks.filter(w => w.id !== id); if (showing === id) showing = null; save(); draw(); },
    putSpot(s) { const i = D.spots.findIndex(x => x.id === s.id); if (i < 0) D.spots.unshift(s); else D.spots[i] = { ...D.spots[i], ...s }; const ok = save(); draw(); return ok; },
    dropSpot(id) { D.spots = D.spots.filter(s => s.id !== id); save(); draw(); }
  };
}
