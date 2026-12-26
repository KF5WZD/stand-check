// The four stand types, plus feeders. Feeders sit in the same list but nobody checks in to one. Icons are drawn on a 48 x 48 grid in the current text colour.
const svg = d => `<svg viewBox="0 0 48 48" fill="currentColor" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const line = (d, w) => `<path fill="none" stroke-width="${w}" d="${d}"/>`;
export const TYPES = {
  // Box on tall braced legs, the same stand as the app icon.
  elevated: { label: 'Elevated stand', short: 'Elevated', icon: svg(`<path stroke="none" d="M8 8 37 3h3v4L8 12z"/><path stroke="none" fill-rule="evenodd" d="M11 13 37 9v14H11zM15 15v4h18v-4z"/><path stroke="none" d="M8 23h32v3H8z"/>${line('M13 27 8 45M35 27l5 18M12 31l27 9M36 31 9 40', 2.6)}`) },
  // A hunter seated against the trunk, feet on the lower platform.
  climbing: { label: 'Climbing stand', short: 'Climbing', icon: svg(`<path stroke="none" d="M5 2h8v44H5z"/><circle stroke="none" cx="22" cy="9" r="4.6"/>${line('M21 17v9h10v11', 5)}${line('M13 31h13M13 41.5h27', 3.6)}${line('M14 19 13 31M13 33l14 8', 2)}`) },
  // A pop-up hub blind sitting on the ground.
  blind: { label: 'Ground blind', short: 'Blind', icon: svg(`<path stroke="none" fill-rule="evenodd" d="M24 8 40 14 44 41H4L8 14zM12 20l-1 8h11v-8zM26 20v8h11l-1-8z"/>${line('M2 43h44', 3)}`) },
  // A ladder leaning up to a seat against a tree.
  ladder: { label: 'Ladder stand', short: 'Ladder', icon: svg(`<path stroke="none" d="M34 2h9v44h-9z"/>${line('M16 17h18M18 17V8', 3.6)}${line('M17 18 5 45M27 18 15 45M15 24h9M12 31h9M9 38h9', 2.8)}`) },
  // A barrel on tripod legs, throwing corn.
  feeder: { label: 'Feeder', short: 'Feeder', icon: svg(`<path stroke="none" d="M12 3h24v4H12zM14 8.5h20V22l-6 6h-8l-6-6z"/>${line('M14 21 6 45M34 21l8 24', 2.8)}<path stroke="none" d="M22 29h4v3h-4z"/>${['16 37', '24 36.5', '32 37', '19 43', '29 43'].map(p => `<circle stroke="none" cx="${p.split(' ')[0]}" cy="${p.split(' ')[1]}" r="1.9"/>`).join('')}`) }
};
const plain = svg('<path stroke="none" d="M24 8 40 24 24 40 8 24z"/>');
export const iconOf = t => TYPES[t]?.icon || plain;
export const labelOf = t => TYPES[t]?.label || 'Stand type not set';
// "Ladder stand 3": the first number not already in use.
export function autoName(type, taken) {
  const used = new Set(taken.map(n => n.toLowerCase())); let i = 1;
  while (used.has(`${TYPES[type].label} ${i}`.toLowerCase())) i++;
  return `${TYPES[type].label} ${i}`;
}
export const isFeeder = s => s?.type === 'feeder';
export const wordFor = s => isFeeder(s) ? 'feeder' : 'stand';
// "3 stands and 1 feeder"
export function tally(list) {
  const f = list.filter(isFeeder).length, n = list.length - f, say = (k, w) => k ? `${k} ${w}${k > 1 ? 's' : ''}` : '';
  return [say(n, 'stand'), say(f, 'feeder')].filter(Boolean).join(' and ');
}
