// Forecast and warnings: National Weather Service (api.weather.gov). Free, official, no key.
// Sun and moon are worked out on the phone, so they need no signal.
import SunCalc from 'suncalc';
const HR = 36e5, POINTS = 'N,NNE,NE,ENE,E,ESE,SE,SSE,S,SSW,SW,WSW,W,WNW,NW,NNW'.split(',');
const WORDS = { N: 'north', S: 'south', E: 'east', W: 'west' };
export const compass = deg => POINTS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
// "NNW" is said "north-northwest".
export const spoken = deg => { const c = compass(deg); return c.length === 3 ? `${WORDS[c[0]]}-${WORDS[c[1]]}${WORDS[c[2]]}` : [...c].map(x => WORDS[x]).join(''); };

async function get(url) {
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    catch (e) { if (i) throw e; await new Promise(r => setTimeout(r, 1500)); }
  }
}
// Grid values cover a span, such as "2026-12-26T14:00:00+00:00/PT3H".
function spread(series) {
  const at = new Map();
  for (const { validTime, value } of series?.values || []) {
    const [start, dur] = validTime.split('/'), m = dur.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/) || [];
    const n = (+m[1] || 0) * 24 + (+m[2] || 0) || 1, t0 = Math.floor(Date.parse(start) / HR) * HR;
    if (value != null) for (let i = 0; i < n; i++) at.set(t0 + i * HR, value);
  }
  return at;
}
export async function forecast(lat, lng) {
  const at = `${+lat.toFixed(2)},${+lng.toFixed(2)}`; // About half a mile. The exact spot is never sent.
  const p = (await get(`https://api.weather.gov/points/${at}`)).properties;
  const [hourly, grid, alerts] = await Promise.all([get(p.forecastHourly), get(p.forecastGridData).catch(() => null), get(`https://api.weather.gov/alerts/active?point=${at}`).catch(() => null)]);
  const gust = spread(grid?.properties?.windGust), dir = spread(grid?.properties?.windDirection), mph = /km_h/.test(grid?.properties?.windGust?.uom || 'km_h') ? .621371 : 2.23694;
  const hours = hourly.properties.periods.slice(0, 96).map(h => {
    const t = Math.floor(Date.parse(h.startTime) / HR) * HR, nums = String(h.windSpeed || '').match(/\d+/g) || [0], g = gust.get(t), i = POINTS.indexOf(h.windDirection);
    const wind = Math.max(...nums.map(Number));
    return { t, temp: h.temperature, rain: h.probabilityOfPrecipitation?.value ?? 0, wind, gust: g == null ? null : Math.max(wind, Math.round(g * mph)), dir: dir.get(t) ?? (i < 0 ? null : i * 22.5), text: h.shortForecast };
  });
  return { at: Date.now(), hours, checked: !!alerts, alerts: (alerts?.features || []).map(f => ({ event: f.properties.event, headline: f.properties.headline, ends: Date.parse(f.properties.ends || f.properties.expires) || null })) };
}
export const ahead = wx => (wx?.hours || []).filter(h => h.t + HR > Date.now());

export const sun = (d, lat, lng) => SunCalc.getTimes(d, lat, lng);
export const moonTimes = (d, lat, lng) => SunCalc.getMoonTimes(d, lat, lng);
export function moon(d) {
  const { fraction, phase } = SunCalc.getMoonIllumination(d), near = q => Math.abs(phase - q) < .017 || Math.abs(phase - q) > .983;
  const name = near(0) ? 'New moon' : near(.25) ? 'First quarter' : near(.5) ? 'Full moon' : near(.75) ? 'Last quarter' : phase < .25 ? 'Waxing crescent' : phase < .5 ? 'Waxing gibbous' : phase < .75 ? 'Waning gibbous' : 'Waning crescent';
  return { fraction, phase, name };
}
export function nextPhase(q, from = Date.now()) {
  let was = SunCalc.getMoonIllumination(new Date(from)).phase;
  for (let t = from + HR; t < from + 31 * 24 * HR; t += HR) { const p = SunCalc.getMoonIllumination(new Date(t)).phase; if (q === 0 ? p < was - .5 : was < q && p >= q) return new Date(t); was = p; }
}
export function moonIcon({ phase }) {
  const k = Math.cos(2 * Math.PI * phase), rx = Math.abs(k) * 20;
  return `<svg viewBox="-23 -23 46 46" class="moon" aria-hidden="true"><circle r="21.5" fill="#26313C"/><path fill="#F4EFD9" ${phase > .5 ? 'transform="scale(-1 1)"' : ''} d="M0-20A20 20 0 0 1 0 20A${rx.toFixed(2)} 20 0 0 ${k > 0 ? 0 : 1} 0-20Z"/></svg>`;
}
// Points the way the wind is blowing: a north wind points down the page.
export const windArrow = (deg, size = 30) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" class="arrow" aria-hidden="true"><path transform="rotate(${Math.round(deg + 180)} 12 12)" fill="currentColor" d="M12 2 18.5 12H14v10h-4V12H5.5z"/></svg>`;

// Scent cone, blown downwind. Light wind swirls, so its cone is wider.
export const spreadOf = mph => mph < 4 ? 40 : mph < 8 ? 22 : 14;
export function cone(lat, lng, from, mph, yards = 250) {
  const m = yards / 1.09361, half = spreadOf(mph), to = from + 180, out = [[lat, lng]], cos = Math.cos(lat * Math.PI / 180);
  for (let a = -half; a <= half; a += half / 6) { const r = (to + a) * Math.PI / 180; out.push([lat + m * Math.cos(r) / 110574, lng + m * Math.sin(r) / (111320 * cos)]); }
  return out;
}
// Drifting streaks over the map, all moving with the wind.
export function streaks(canvas) {
  let raf = 0, dir = 0, mph = 0, pts = [], last = 0; const still = matchMedia('(prefers-reduced-motion:reduce)');
  const size = () => { const r = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (canvas.width !== Math.round(r.width * d) || canvas.height !== Math.round(r.height * d)) { canvas.width = Math.round(r.width * d); canvas.height = Math.round(r.height * d); } return [r.width, r.height, d]; };
  const frame = now => {
    raf = still.matches ? 0 : requestAnimationFrame(frame); const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const [w, h, d] = size(), g = canvas.getContext('2d'); if (!w) return; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    const n = Math.round(w * h / 9000); while (pts.length < n) pts.push({ x: Math.random() * w, y: Math.random() * h, a: Math.random() }); pts.length = n;
    const r = (dir + 180) * Math.PI / 180, vx = Math.sin(r), vy = -Math.cos(r), v = 14 + mph * 7, len = 12 + mph * 2;
    g.lineCap = 'round'; g.lineWidth = 2;
    for (const p of pts) { p.x += vx * v * dt; p.y += vy * v * dt; p.a += dt * .45; if (p.a > 1 || p.x < -40 || p.y < -40 || p.x > w + 40 || p.y > h + 40) { p.x = Math.random() * w; p.y = Math.random() * h; p.a = 0; }
      const o = Math.sin(p.a * Math.PI) * .75; g.strokeStyle = `rgba(20,40,60,${o * .5})`; g.lineWidth = 3.6; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - vx * len, p.y - vy * len); g.stroke(); g.strokeStyle = `rgba(255,255,255,${o})`; g.lineWidth = 1.8; g.stroke(); }
  };
  return { set(d, m) { dir = d; mph = m; if (still.matches || !raf) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); } canvas.hidden = false; }, stop() { cancelAnimationFrame(raf); raf = 0; canvas.hidden = true; } };
}
