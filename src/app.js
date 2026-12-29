import L from 'leaflet';
import { landCheck, bounds, geomPoints, polys, pad, tilesIn, sunset } from './geo.js';
import { YEAR, COUNTIES, ALABAMA, lineParts, baseTile, sharpTile, parcelsAt, parcelsByOwner, parcelById, noLines, inAlabama, vecBlock } from './parcels.js';
import { drawRings, vecRings } from './alabama.js';
import { makeStore } from './store.js';
import { forecast, ahead, sun, moon, moonTimes, nextPhase, moonIcon, windArrow, compass, spoken, cone, streaks } from './weather.js';
import { makeTrail, SPOTS, length, far as farText } from './trail.js';
import { KINDS, loadPublic, publicAt, publicLayer } from './public.js';
import * as alerts from './alerts.js';
import { TYPES, iconOf, labelOf, autoName, groupOf, wordFor, tally } from './stands.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VERSION = '1.15.0', MIN = 6e4, HR = 60 * MIN;
// Practice camps (no database) and shared camps are remembered separately.
const PRE = window.STAND_CHECK_CONFIG?.projectId ? 'sc-' : 'cb-';
const ls = { get: k => { try { return localStorage.getItem(PRE + k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(PRE + k) : localStorage.setItem(PRE + k, v); } catch {} } };
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rand = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => ALPHA[b % 32]).join('');
const pretty = c => c.replace(/(.{4})(?=.)/g, '$1-');
const S = { camp: {}, members: [], stands: [], land: [], checkins: [], changes: [], requests: [], logKind: 'hunts', stale: false, tab: 'board', fix: null, mode: null, loaded: new Set() };
let campId = ls.get('camp'), me = ls.get('me'), subs = [];
// Every camp this phone belongs to: { id, name, me: which tag is mine there, in: am I checked in there }.
let camps = []; try { camps = JSON.parse(ls.get('camps')) || []; } catch {}
const here = () => camps.find(c => c.id === campId);
const saveCamps = () => ls.set('camps', JSON.stringify(camps));
if (campId && !here()) { camps.push({ id: campId, name: '', me }); saveCamps(); for (const k of ['offline', 'seen']) { ls.set(`${k}-${campId}`, ls.get(k)); ls.set(k, null); } }
function setMe(id) { me = id; ls.set('me', id); const c = here(); if (c) { c.me = id; saveCamps(); } }
function openCamp(id) { // Starts the page fresh so nothing carries over from the last camp.
  let c = camps.find(c => c.id === id); if (!c) camps.push(c = { id, name: '', me: null });
  saveCamps(); ls.set('camp', id); ls.set('me', c.me); history.replaceState(null, '', location.pathname + location.search); location.reload();
}
const store = makeStore(window.STAND_CHECK_CONFIG, e => { console.error(e);
  toast(e.code === 'permission-denied' ? 'The camp database refused that, so it was undone. An admin may need to do it.' : 'Something didn’t save: ' + (e.message || e)); });

/* ---------- small helpers ---------- */
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const when = t => sameDay(t, Date.now()) ? clock(t) : new Date(t).toLocaleDateString([], { weekday: 'short' }) + ' ' + clock(t);
const span = ms => { const m = Math.max(1, Math.round(ms / MIN)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`; };
const acres = a => a ? `${a >= 10 ? Math.round(a) : a.toFixed(1)} acres` : 'Acres not listed';
const member = id => S.members.find(m => m.id === id);
const active = () => { const seen = new Set(); return S.checkins.filter(c => !c.outAt && !seen.has(c.memberId) && seen.add(c.memberId)); };
const geoms = () => S.land.map(l => l.geom);
let toastT; function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 5000); }
const put = (col, id, d) => store.set(campId, col, id, d), patch = (col, id, d) => store.update(campId, col, id, d), drop = (col, id) => store.remove(campId, col, id);
// Every change anyone makes to the camp is written down for all to see. Text is a phrase that follows the person's name.
const note = text => store.note(campId, rand(16), { at: Date.now(), by: me || null, name: member(me)?.name || '', text: text.slice(0, 300) });
const called = s => `the ${s.type ? labelOf(s.type).toLowerCase() : wordFor(s)} “${s.name}”`;
/* A name with a login (its "owner") can only be used by that login. Admins are logins or phones, never just names, since anyone can tap a name. */
const admins = () => S.camp.admins || {}, isAdmin = () => store.uid() in admins();
const idsOf = m => m.owner ? [m.owner] : Object.keys(m.phones || {}), isAdminName = m => idsOf(m).some(u => u in admins());
const mineToUse = m => !m.owner || m.owner === store.uid();
let claimed = '';
// Called with a fresh list of people: takes my name if I have a login, and lets go of a name someone else has locked.
function claimName() {
  const u = store.uid(); if (!u) return;
  const own = store.account() && S.members.find(m => m.owner === u); if (own && own.id !== me) { setMe(own.id); draw(); }
  const m = member(me); if (!m) { if (!sheet.open) whoSheet(); return; }
  if (!mineToUse(m)) { setMe(null); draw(); if (!sheet.open || !sheet.querySelector('[data-form=login]')) whoSheet(m); return; }
  if (claimed === campId + me + u) return; claimed = campId + me + u;
  if (store.account()) { if (!m.owner) store.claim(campId, m.id).then(() => note('protected their name with a login')).catch(e => console.warn(e)); store.keepCamp(campId, S.camp.name || here()?.name || ''); }
  else if (!m.phones?.[u] || S.members.some(x => x !== m && x.phones?.[u] > m.phones[u])) store.entry(campId, 'members', me, 'phones', u, Date.now());
}
/* ---------- who's in the camp ----------
   camp.blocked = { id: { name, at } } never gets in. camp.crew = { id: at }, when it's there, lists everyone who does; anyone else has to ask. */
const access = () => { const u = store.uid(), c = S.camp; return !u ? 'in' : u in (c.blocked || {}) ? 'blocked' : c.crew && !(u in c.crew) && !(u in admins()) ? 'ask' : 'in'; };
// The phones and logins behind one name. A phone that has used two names counts for the one it used last.
function phonesFor(m) {
  if (m.owner) return [m.owner, ...Object.keys(m.phones || {}).filter(u => u !== m.owner && lastName(u) === m)];
  return Object.keys(m.phones || {}).filter(u => lastName(u) === m);
}
const lastName = u => S.members.find(m => m.owner === u) || S.members.filter(m => m.phones?.[u]).sort((a, b) => b.phones[u] - a.phones[u])[0];
// Names we have no phone for. Often kids, but it could be someone who hasn't opened the app lately.
const strangers = m0 => { const n = S.members.filter(m => m !== m0 && !phonesFor(m).length).map(m => m.name); return n.length ? ` There’s no phone on record for ${n.join(', ')}. If they use the app themselves, they’ll have to ask once.` : ''; };
async function crewNow(without = []) {
  const crew = {}, now = Date.now(); for (const m of S.members) for (const u of phonesFor(m)) crew[u] = now; for (const u in admins()) crew[u] = now;
  if (alertsOn) { const h = await alerts.helper().catch(() => null); if (h) crew[h] = now; }
  for (const u of [...without, ...Object.keys(S.camp.blocked || {})]) delete crew[u]; return crew;
}
async function blockThem(ids, name, m) {
  const now = Date.now(), pairs = ids.map(u => [['blocked', u], { name, at: now }]);
  if (S.camp.crew) ids.forEach(u => u in S.camp.crew && pairs.push([['crew', u], null])); else pairs.push([['crew'], await crewNow(ids)]);
  await store.setCamp(campId, pairs);
  ids.forEach(u => S.requests.some(q => q.id === u) && store.remove(campId, 'requests', u));
  if (m) { for (const s of S.stands) for (const [id, r] of Object.entries(s.res || {})) if (r.memberId === m.id || ids.includes(r.uid)) r.to > now ? setBook(s.id, id, null) : store.entry(campId, 'stands', s.id, 'res', id, null); drop('members', m.id); }
  note(`blocked ${name} from the camp`);
}
// Admins see who's asking. If the database refuses, the new rules haven't been published yet.
let asksFor = null; function watchAsks() {
  if (!isAdmin() || asksFor === campId) return; asksFor = campId;
  subs.push(store.watch(campId, 'requests', async (rows, fromCache) => { S.requests = rows.sort((a, b) => a.at - b.at); if (!fromCache) S.guardOk = true; draw();
    if (S.guardOk && S.camp.crew && alertsOn && !S.helped) { S.helped = true; const h = await alerts.helper().catch(() => null); if (h && S.camp.crew && !(h in S.camp.crew)) store.setCamp(campId, [[['crew', h], Date.now()]]).catch(e => console.warn(e)); }
  }, e => { console.warn(e); S.guardOk = false; }));
}
const askNote = () => isAdmin() ? S.requests.map(q => `<div class="note"><p><b>${esc(q.name)} wants to join.</b> ${q.phone ? `Their number is <a href="tel:${esc(q.phone.replace(/[^\d+]/g, ''))}">${esc(q.phone)}</a>. ` : ''}Asked ${when(q.at)}. Anyone can type any name, so make sure it’s really them.</p><div class="acts"><button class="btn main" data-act="letin" data-id="${q.id}">Let them in</button><button class="btn" data-act="notin" data-id="${q.id}">No</button><button class="btn" data-act="blockask" data-id="${q.id}">Block</button></div></div>`).join('') : '';
function joinView() {
  const on = !!S.camp.crew, out = Object.entries(S.camp.blocked || {}), names = [...new Set(out.map(([, b]) => b.name))];
  if (!isAdmin()) return on ? '<section><h2>Who can join</h2><p>New people and new phones need an admin’s OK.</p></section>' : '';
  return `<section><h2>Who can join</h2><p style="margin-bottom:10px">${on ? 'New people and new phones need an admin’s OK. You’ll see them on the board when they ask.' : 'Anyone with the camp code can join. To block someone, tap Edit by their name under People.'}</p><button class="btn" data-act="${on ? 'openup' : 'lockup'}">${on ? 'Let anyone with the code join' : 'Require an OK for new people'}</button>
   ${names.length ? `<h3 style="font-size:19px;margin:16px 0 8px">Blocked</h3><ul class="rows">${names.map(n => `<li><div class="grow"><b>${esc(n)}</b></div><button class="btn" data-act="unblock" data-n="${esc(n)}">Unblock</button></li>`).join('')}</ul>` : ''}</section>`;
}
// Stops the camp from showing when this phone isn't allowed in.
function gate() {
  const a = access(); if (a === 'in') { if (S.gate === 'ask') location.reload(); return; } if (S.gate === a) return; S.gate = a;
  if (a === 'blocked') return thrownOut();
  if (sheet.open) closeSheet(); $('#app').classList.add('solo'); $('#nav').hidden = true; $('#mapui').hidden = true; $('#panel').hidden = false; $('#panel').shown = null; $('#title').textContent = S.camp.name || 'Stand Check'; $('#sub').textContent = ''; askScreen();
}
function askScreen() {
  const sent = +ls.get('asked-' + campId), others = camps.filter(c => c.id !== campId);
  $('#panel').innerHTML = `<div class="start"><div><h2>${sent ? 'Waiting for an OK' : `Ask to join ${esc(S.camp.name || 'this camp')}`}</h2><p>${sent ? `You asked ${when(sent)}. This opens by itself as soon as an admin lets you in. If it’s taking a while, give them a call.` : 'An admin has to OK each new person and each new phone.'}</p></div>
   <form data-form="askin" class="stack">${field('Your name', 'name', `value="${esc(ls.get('askname'))}" maxlength="40" autocomplete="name" required`)}${field('Mobile number (so they know it’s you)', 'phone', `type="tel" value="${esc(ls.get('askphone'))}" maxlength="20" autocomplete="tel"`)}<p class="err"></p><button class="btn ${sent ? '' : 'go big'}">${sent ? 'Ask again' : 'Ask to join'}</button></form>
   ${store.logins && !store.account() ? '<button class="btn" data-act="login" data-t="in">I have a login for this camp</button>' : ''}
   ${others.length ? `<div><h3 style="font-size:23px;margin-bottom:10px">Your other camps</h3><ul class="rows">${others.map(c => `<li><div class="grow"><b>${esc(c.name || pretty(c.id))}</b></div><button class="btn" data-act="switch" data-id="${c.id}">Open</button></li>`).join('')}</ul></div>` : ''}<button class="btn" data-act="notjoining">Take this camp off my phone</button></div>`;
}
function forget(id) { camps = camps.filter(c => c.id !== id); saveCamps(); for (const k of ['offline-', 'seen-', 'drafts-', 'wx-', 'alerts-', 'alertmark-', 'bookq-', 'noready-', 'asked-']) ls.set(k + id, null); ls.set('camp', null); ls.set('me', null); }
async function thrownOut() {
  const id = campId, name = S.camp.name || 'that camp'; if (trail.now()) trail.stop(); subs.forEach(f => f()); subs = []; campId = null;
  S.members = []; S.stands = []; S.land = []; S.checkins = []; store.keepCamp(id, null); if (alertsOn) alerts.turnOff(id).catch(() => {}); forget(id); ls.set('notice', `You can’t open ${name} any more. An admin there blocked this phone or login. If that’s a mistake, call them.`);
  $('#panel').innerHTML = '<div class="start"><h2>One moment</h2></div>'; await store.wipe(); location.reload();
}
const mayCancel = r => isAdmin() || (r.uid ? r.uid === store.uid() : r.by === me || r.memberId === me);
const mayFix = c => { const u = store.uid(), m = member(c.memberId); return isAdmin() || (!!u && (c.uid === u || m?.owner === u)) || (!m?.owner && c.memberId === me && (!c.uid || c.uid === u)); };
function locate() {
  return new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lng: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy }),
    e => no(new Error(e.code === 1 ? 'Location is turned off for this app. Turn it on in your phone’s settings, or pick a stand.' : 'Your phone couldn’t find its location. Try again under open sky, or pick a stand.')),
    { enableHighAccuracy: true, timeout: 25000, maximumAge: 5000 }) : no(new Error('This device has no location. Pick a stand instead.')));
}
function verdict(p, who = 'You’re') {
  const r = landCheck([p.lng, p.lat], geoms(), p.acc || 0);
  const near = r.yards && r.yards <= 150 ? `About ${r.yards} yards from the line.` : '';
  if (r.state === 'none') return { ...r, title: 'No land marked yet', text: 'On the map, tap a property and choose “Add to our land”.' };
  if (r.state === 'unsure') return { ...r, title: 'Too close to the line to tell', text: `${near} GPS is only good to about ${r.accYd} yards right now.` };
  return r.on ? { ...r, title: `${who} on our land`, text: near || 'Well inside the line.' } : { ...r, title: `${who} off our land`, text: near || 'More than 150 yards from our line.' };
}

/* ---------- sheets ---------- */
const sheet = $('#sheet');
function openSheet(title, html) { sheet.innerHTML = `<h2 id="sheettitle">${esc(title)}</h2>${html}`; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
const closeSheet = () => sheet.open && sheet.close();
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
function ask(title, text, label, fn, bad) {
  openSheet(title, `<div class="stack"><p>${esc(text)}</p><button class="btn big ${bad ? 'bad' : 'main'}" data-act="yes">${esc(label)}</button><button class="btn" data-act="close">Cancel</button></div>`);
  acts.yes = () => { closeSheet(); fn(); };
}

/* ---------- start, create, join ---------- */
const field = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
const entryForms = code => `<form data-form="join" class="stack">${field('Camp code', 'code', `value="${esc(pretty(code))}" autocapitalize="characters" autocomplete="off" placeholder="ABCD-EFGH-JKLM" required`)}<p class="err"></p><button class="btn go big">Join the camp</button></form>
    <form data-form="create" class="stack"><h3 style="font-size:23px">${camps.length ? 'Or start a new one' : 'Setting it up for the first time?'}</h3>${field('Camp name', 'name', 'maxlength="60" required')}<p class="err"></p><button class="btn main">Start a new camp</button></form>`;
const campList = () => `<ul class="rows">${camps.map(c => `<li><div class="grow"><b>${esc(c.name || pretty(c.id))}</b>${c.id === campId ? '<small>Open now</small>' : ''}${c.in ? '<small><b>You’re checked in here</b></small>' : ''}</div>${c.id === campId ? '' : `<button class="btn" data-act="switch" data-id="${c.id}">Open</button>`}</li>`).join('')}</ul>`;
const campsSheet = () => openSheet('Your camps', `<div class="stack">${campList()}<button class="btn main" data-act="another">Join or start another camp</button><button class="btn" data-act="close">Close</button></div>`);
const anotherSheet = (code = '') => openSheet(code ? 'Join this camp?' : 'Another camp', `<div class="stack">${campId ? `<p>${esc(S.camp.name || 'Your current camp')} stays on this phone. You can switch back any time.</p>` : ''}${entryForms(code)}<button class="btn" data-act="close">Cancel</button></div>`);
function startScreen() {
  const code = (location.hash.match(/join=([\w-]+)/) || [])[1] || '';
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) && !navigator.standalone;
  $('#app').classList.add('solo'); $('#nav').hidden = true; $('#mapui').hidden = true;
  $('#panel').hidden = false;
  const notice = ls.get('notice'); if (notice) setTimeout(() => ls.set('notice', null), 1500);
  $('#panel').innerHTML = `<div class="start">${notice ? `<p class="note"><b>${esc(notice)}</b></p>` : ''}${camps.length ? `<div><h3 style="font-size:23px;margin-bottom:10px">Your camps</h3>${campList()}</div>` : ''}
    <div><h2>Who’s in the woods, and where</h2><p>Hang your tag when you head out. Pull it when you’re back. The family sees the same board.</p></div>
    ${store.shared ? '' : '<p class="note">Try-out mode: this board stays on this phone. To share it with the family, connect the free database (see README).</p>'}
    ${ios ? `<p class="note">On iPhone, first tap Share, then “Add to Home Screen”, and open Stand Check from there. ${code ? `You’ll type this code: <b>${esc(pretty(code))}</b>` : ''}</p>` : ''}
    ${store.logins && !store.account() ? '<div class="stack"><h3 style="font-size:23px">Already have a login?</h3><button class="btn" data-act="login" data-t="in">Sign in and get my camps</button></div>' : ''}
    ${entryForms(code)}</div>`;
}
function whoSheet(lost) {
  const free = S.members.filter(mineToUse), locked = S.members.filter(m => !mineToUse(m)), ask = store.logins && !store.account();
  openSheet('Which tag is yours?', `<div class="stack">${lost?.name ? `<p class="note" style="margin:0">${esc(lost.name)} has a login now. If that’s you, sign in.</p>` : ''}
   ${free.length ? `<div class="stack">${free.map(m => `<button class="btn" data-act="iam" data-id="${m.id}">${esc(m.name)}</button>`).join('')}</div>` : ''}
   ${locked.length ? `<p class="soft">${esc(locked.map(m => m.name).join(', '))} ${locked.length > 1 ? 'have logins' : 'has a login'}, so nobody else can use ${locked.length > 1 ? 'those names' : 'that name'}.</p>` : ''}${ask && locked.length ? '<button class="btn main" data-act="login" data-t="in">Sign in</button>' : ''}
   ${S.members.length ? '<p class="soft">Not listed? Add yourself.</p>' : ''}
   <form data-form="newme">${field('Your name', 'name', 'maxlength="40" autocomplete="name" required')}${field('Mobile number (so family can call you)', 'phone', 'type="tel" maxlength="20" autocomplete="tel"')}<p class="err"></p><button class="btn main big">Make my tag</button></form></div>`);
}
/* ---------- logins ---------- */
function loginSheet(kind = 'new', email = '') {
  const isNew = kind === 'new', m = member(me);
  openSheet(isNew ? 'Make your login' : 'Sign in', `<form data-form="login" data-kind="${kind}"><p>${isNew ? `${m ? `After this, only you can use the name ${esc(m.name)}` : 'Your name in camp will belong to you'}. Your reservations and settings stay as they are.` : 'Use the email and password from your Stand Check login. This brings back your name and your camps.'}</p>
   ${field('Email', 'email', `type="email" value="${esc(email)}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="120" required`)}${field(isNew ? 'Make up a password (8 or more characters)' : 'Password', 'pass', `type="password" autocomplete="${isNew ? 'new-password' : 'current-password'}" ${isNew ? 'minlength="8"' : ''} maxlength="200" required`)}
   ${isNew ? '<p class="soft">Let your phone save it when it asks. Use a real email, because that’s how you’d reset a forgotten password. The camp never sees your email.</p>' : ''}
   <p class="err"></p><button class="btn go big">${isNew ? 'Make my login' : 'Sign in'}</button>
   ${isNew ? '<button type="button" class="btn" data-act="login" data-t="in">I already have a login</button>' : '<button type="button" class="btn" data-act="forgot">I forgot my password</button><button type="button" class="btn" data-act="login" data-t="new">Make a new login</button>'}<button type="button" class="btn" data-act="close">Not now</button></form>`);
}
const loginProblem = e => ({ 'auth/email-already-in-use': 'That email already has a login. Tap “I already have a login”.', 'auth/credential-already-in-use': 'That email already has a login. Tap “I already have a login”.', 'auth/invalid-email': 'That email address doesn’t look right.', 'auth/missing-email': 'Type your email first.', 'auth/weak-password': 'Pick a longer password.',
  'auth/invalid-credential': 'That email and password don’t match a login. Check them, or tap “I forgot my password”.', 'auth/wrong-password': 'That email and password don’t match a login. Check them, or tap “I forgot my password”.', 'auth/user-not-found': 'That email and password don’t match a login. Check them, or tap “I forgot my password”.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.', 'auth/operation-not-allowed': 'Logins aren’t turned on for Stand Check yet. Everything else still works.' })[e.code];
// When a phone signs in to a login made somewhere else, its admin rights and reservations in this camp move to that login.
function handover(uid) {
  const m = member(me); if (!m || !mineToUse(m) || S.members.some(x => x.owner === uid && x.id !== me)) return;
  const old = store.uid(); if (isAdmin()) store.admin(campId, uid, true);
  for (const st of S.stands) for (const [id, r] of Object.entries(st.res || {})) if (r.uid === old && r.to > Date.now()) store.entry(campId, 'stands', st.id, 'res', id, { ...r, uid });
}
async function bringCamps() { // Adds the camps this login belongs to. Returns how many were new.
  let n = 0; try { for (const [id, c] of Object.entries(await store.myCamps())) if (/^[A-Z0-9]{12}$/.test(id) && !camps.some(x => x.id === id)) { camps.push({ id, name: c.name || '', me: null }); n++; } } catch (e) { console.warn(e); }
  if (n) saveCamps(); return n;
}
const loginNote = () => store.logins && !store.account() && store.uid() && member(me) && navigator.onLine && !(+ls.get('nologin') > Date.now() - 3 * 24 * HR) ? `<p class="note"><b>Protect your name.</b> Right now anyone in camp could tap ${esc(member(me).name)}. Make a login so only you can use it.<br><button class="btn" style="margin:8px 8px 0 0" data-act="login" data-t="new">Make my login</button><button class="btn" style="margin-top:8px" data-act="nologin">Not now</button></p>` : '';
const loginView = () => !store.logins ? '' : `<section><h2>Your login</h2>${store.account() ? `<p>Signed in as ${esc(store.account().email)}.</p><p class="soft" style="margin-bottom:10px">Sign in with this on any phone or computer to get your name and camps back.</p><div class="pair"><button class="btn" data-act="newpass">Change password</button><button class="btn" data-act="signout">Sign out</button></div>` : '<p style="margin-bottom:10px">You don’t have a login on this phone. With one, nobody else can use your name, and a new phone can pick up where you left off.</p><div class="pair"><button class="btn main" data-act="login" data-t="new">Make my login</button><button class="btn" data-act="login" data-t="in">Sign in</button></div>'}</section>`;
function setCamp(id) {
  campId = id; ls.set('camp', id); history.replaceState(null, '', location.pathname + location.search); S.loaded.clear();
  subs.forEach(f => f()); subs = [];
  $('#app').classList.remove('solo'); $('#nav').hidden = false; $('#mapui').hidden = false; map.invalidateSize();
  S.camp = {}; S.gate = null; S.requests = []; asksFor = null;
  subs.push(store.watchCamp(id, d => { S.camp = d; const c = here(); if (c && d.name && c.name !== d.name) { c.name = d.name; saveCamps(); } gate(); if (S.gate) return; watchAsks(); draw(); }));
  for (const col of ['members', 'stands', 'land', 'checkins']) subs.push(store.watch(id, col, (rows, fromCache) => {
    if (col === 'members') rows.sort((a, b) => a.name.localeCompare(b.name));
    if (col === 'stands') rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (col === 'land') rows = rows.map(r => ({ ...r, geom: r.geom || JSON.parse(r.geometry) }));
    S[col] = rows; S.loaded.add(col);
    if (col === 'checkins') { S.stale = fromCache; if (!fromCache) ls.set('seen-' + campId, Date.now()); }
    draw(); if (col !== 'members') drawMap(); if (col === 'land') firstView();
    if (col === 'checkins') reportChanges(); if (col === 'stands') reportBooks();
    if (col === 'members') { S.fresh = !fromCache; if (S.fresh && !S.gate) claimName(); }
  }, e => { console.warn(e); if (e.code === 'permission-denied') setTimeout(() => S.gate || !campId || toast('The camp wouldn’t open. Close Stand Check and open it again.'), 4000); else toast('Something didn’t load: ' + (e.message || e)); }));
  trail.open(id); if (trail.now()) { S.watch = true; startGps(); }
  S.changes = []; S.noChanges = false;
  subs.push(store.watch(id, 'changes', rows => { S.changes = rows; draw(); }, e => { console.warn(e); S.noChanges = true; draw(); }));
  setTab('board');
}

/* ---------- panels ---------- */
function draw() {
  if (!campId || S.gate) return; watchSending();
  const out = active(), late = out.filter(c => c.dueAt < Date.now()).length, mineIn = out.some(c => c.memberId === me), h = here();
  if (h && S.loaded.has('checkins') && !!h.in !== mineIn) { h.in = mineIn; saveCamps(); }
  $('#title').textContent = S.camp.name || 'Stand Check';
  $('#sub').textContent = out.length ? `${out.length} in the woods${late ? `, ${late} late` : ''}` : 'Everyone’s out of the woods';
  $('#nav').querySelectorAll('button').forEach(b => b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const wide = innerWidth >= 900, p = $('#panel');
  p.hidden = S.tab === 'map' && !wide;
  const view = S.tab === 'map' ? 'board' : S.tab;
  const html = { board: boardView, stands: standsView, weather: weatherView, log: logView, camp: campView }[view]();
  // Redraw only when something changed, so a refresh never swaps a button out from under a finger.
  if (html !== p.shown) { const y = p.shownView === view ? p.scrollTop : 0; p.innerHTML = p.shown = html; p.shownView = view; p.scrollTop = y; }
}
const waiting = () => ['checkins', 'stands', 'land', 'members', 'changes'].some(k => S[k].some(x => x.pending));
let stuck = 0; function watchSending() { // Say so when things that were stuck finally go out.
  if (waiting()) stuck ||= Date.now(); else if (stuck) { if (Date.now() - stuck > 6000) toast('Everything has been sent. The camp is up to date.'); stuck = 0; }
}
const wake = () => { if (!document.hidden && navigator.onLine && (waiting() || S.stale)) store.nudge(); };
addEventListener('online', () => setTimeout(wake, 500)); document.addEventListener('visibilitychange', () => setTimeout(wake, 500));
const readyNote = () => S.land.length && !ls.get('offline-' + campId) && !ls.get('noready-' + campId) && navigator.onLine ? `<p class="note"><b>Get this phone ready for no signal.</b> Save the map while you’re on Wi-Fi so it works in the woods.<br><button class="btn" style="margin:8px 8px 0 0" data-act="save">Save the map</button><button class="btn" style="margin-top:8px" data-act="noready">Not now</button></p>` : '';
function signalNote() {
  if (!store.shared) return '<p class="note">Try-out mode: only this phone can see this board.</p>';
  if (waiting()) return `<p class="note"><b>Waiting to send.</b> ${S.checkins.some(c => c.pending) ? 'The rest of the camp can’t see your latest check-in or check-out yet.' : 'The rest of the camp can’t see your latest changes yet.'} Everything is safe on this phone and goes out by itself once you have signal and the app is open.</p>`;
  if (S.stale || !navigator.onLine) { const t = +ls.get('seen-' + campId); return `<p class="note"><b>No signal.</b> ${t ? `This is the board as of ${when(t)}.` : 'The board hasn’t loaded yet.'} It may have changed since.</p>`; }
  return '';
}
function boardView() {
  const out = active(), mine = out.find(c => c.memberId === me), now = Date.now();
  const home = S.members.filter(m => !out.some(c => c.memberId === m.id));
  const tag = c => { const m = member(c.memberId), late = c.dueAt < now, tel = (m?.phone || '').replace(/[^\d+]/g, '');
    return `<li class="tag out"><p class="name">${esc(m?.name || c.name)}</p><p class="where">${esc(c.place)}</p>
     ${late ? `<p class="late">Late by ${span(now - c.dueAt)}</p>` : ''}<p>In at ${when(c.inAt)}${lateIn(c)}, out by ${when(c.dueAt)}</p>${c.edited ? '<p>Time fixed since</p>' : ''}
     ${c.note ? `<p>${esc(c.note)}</p>` : ''}${c.land === 'off' ? '<p><b>Checked in off our land</b></p>' : ''}${c.pending ? '<p><b>Not sent yet</b></p>' : ''}
     <div class="acts">${c.memberId === me ? `<button class="btn" data-act="extend" data-id="${c.id}">Stay 1 hour longer</button><button class="btn" data-act="fix" data-id="${c.id}">Fix time</button>${c.pending ? `<button class="btn" data-act="textit" data-id="${c.id}">Text it instead</button>` : ''}` :
      `${tel ? `<a class="btn" href="tel:${tel}">Call</a>` : ''}<button class="btn" data-act="outfor" data-id="${c.id}">Check out</button>`}
     ${c.lat != null ? `<button class="btn" data-act="show" data-lat="${c.lat}" data-lng="${c.lng}">Show on map</button>` : ''}</div></li>`; };
  const soon = booked().filter(r => r.from < new Date().setHours(48, 0, 0, 0));
  const last = id => S.checkins.find(c => c.memberId === id && c.outAt);
  return `<div class="sticky">${mine ? `<button class="btn main big" data-act="out">Check out, I’m out of the woods</button>` : `<button class="btn go big" data-act="in">Check in to hunt</button><button class="btn main scout" data-act="scout">Check in to scout</button>`}</div>${camps.filter(c => c.in && c.id !== campId).map(c => `<p class="note"><b>You’re still checked in at ${esc(c.name || 'another camp')}.</b><br><button class="btn" style="margin-top:8px" data-act="switch" data-id="${c.id}">Open that camp</button></p>`).join('')}${askNote()}${signalNote()}${loginNote()}${readyNote()}
   <section><h2>In the woods</h2>${out.length ? `<ul class="tags">${out.sort((a, b) => a.dueAt - b.dueAt).map(tag).join('')}</ul>` : '<p class="empty">Nobody is checked in.</p>'}</section>
   ${soon.length ? `<section><h2>Reserved</h2>${bookedList(soon)}</section>` : ''}
   ${home.length ? `<section><h2>Out of the woods</h2><ul class="tags home">${home.map(m => { const l = last(m.id); return `<li class="tag"><p class="name">${esc(m.name)}</p>${l && sameDay(l.outAt, now) ? `<small>Out at ${clock(l.outAt)}</small>${m.id === me && mayFixNow(l) ? `<br><button class="btn" style="margin-top:8px" data-act="fix" data-id="${l.id}">Fix times</button>` : ''}` : ''}</li>`; }).join('')}</ul></section>` : ''}`;
}
/* ---------- reservations ---------- */
// Kept inside each stand's record: stand.res = { id: { memberId, name, from, to, note, by, at } }.
const booked = () => { const all = S.stands.filter(s => groupOf(s) === 'stand').flatMap(s => Object.entries(s.res || {}).map(([id, r]) => ({ ...r, id, stand: s })));
  // Two phones without signal can book the same time. Whoever booked first keeps it.
  for (const r of all) r.first = all.find(o => o !== r && o.stand === r.stand && o.from < r.to && r.from < o.to && (o.at < r.at || (o.at === r.at && o.id < r.id)));
  return all.filter(r => r.to > Date.now()).sort((a, b) => a.from - b.from); };
const whoIs = r => member(r.memberId)?.name || r.name;
const dayOf = t => { const n = new Date(), d = new Date(t), gap = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); return gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }); };
const logDay = t => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const hours = r => `${clock(r.from)} to ${clock(r.to)}`;
function bookedList(list) {
  const days = new Map(); for (const r of list) { const d = dayOf(r.from); days.set(d, [...(days.get(d) || []), r]); }
  return [...days].map(([d, rs]) => `<h3 class="day">${d}</h3><ul class="rows">${rs.map(r => `<li>${badge(r.stand.type)}<div class="grow"><b>${esc(whoIs(r))}</b>, ${esc(r.stand.name)}<small>${hours(r)}${r.note ? `<br>${esc(r.note)}` : ''}${r.first ? `<br><b class="err">${esc(whoIs(r.first))} booked this first, so pick another stand or time.</b>` : ''}${r.stand.pending ? '<br><b>Not sent yet</b>' : ''}</small></div>${mayCancel(r) ? `<button class="btn" data-act="unbook" data-id="${r.id}">Cancel</button>` : ''}</li>`).join('')}</ul>`).join('');
}
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const atTime = (day, time) => { const [y, m, d] = day.split('-').map(Number), [h, n] = time.split(':').map(Number); return +new Date(y, m - 1, d, h, n); };
// Usual sits: in an hour before sunrise, out an hour after sunset.
function slot(day, kind) {
  const [y, m, d] = day.split('-').map(Number), at = campSpot() || { lat: 32.75, lng: -89.7 }, st = sun(new Date(y, m - 1, d, 12), at.lat, at.lng), five = 5 * MIN;
  const early = hhmm(Math.floor((+st.sunrise - HR) / five) * five), late = hhmm(Math.ceil((+st.sunset + HR) / five) * five);
  return { am: [early, '12:00'], pm: ['12:00', late], day: [early, late] }[kind];
}
function bookSheet(standId) {
  const stands = S.stands.filter(s => groupOf(s) === 'stand'); if (!stands.length) return toast('Add a stand first, then you can reserve it.'); if (!member(me)) return whoSheet();
  const now = new Date(), today = new Date().getHours() < 15, d = today ? now : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), day = ymd(d), [from, to] = slot(day, today ? 'pm' : 'am');
  openSheet('Reserve a stand', `<form data-form="book"><label>Stand<select name="stand">${stands.map(s => `<option value="${s.id}" ${s.id === standId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
   ${S.members.length > 1 ? `<label>Who’s it for<select name="who">${S.members.map(m => `<option value="${m.id}" ${m.id === me ? 'selected' : ''}>${esc(m.name)}${m.id === me ? ' (you)' : ''}</option>`).join('')}</select></label>` : ''}
   <label>Day<input type="date" name="day" value="${day}" min="${ymd(now)}" max="${ymd(new Date(+now + 180 * 864e5))}" required></label>
   <div class="pair"><button type="button" class="btn" data-act="slot" data-s="am">Morning</button><button type="button" class="btn" data-act="slot" data-s="pm">Afternoon</button><button type="button" class="btn" data-act="slot" data-s="day">All day</button></div>
   <div class="two"><label>From<input type="time" name="from" value="${from}" required></label><label>To<input type="time" name="to" value="${to}" required></label></div>
   <div id="avail" role="status"></div>
   <label>Note (optional)<input name="note" maxlength="140" autocomplete="off"></label><p class="err"></p><button class="btn go big">Reserve it</button><button type="button" class="btn" data-act="close">Cancel</button></form>`);
  avail();
}
function avail() { const f = sheet.querySelector('[data-form=book]'), el = $('#avail'); if (!f || !el || !f.day.value) return;
  const a = atTime(f.day.value, '00:00'), z = a + 864e5, taken = booked().filter(r => r.stand.id === f.stand.value && r.from < z && r.to > a && !r.first);
  el.innerHTML = `<p class="verdict ${taken.length ? 'unsure' : 'on'}">${taken.length ? `Already taken: ${taken.map(r => `${esc(whoIs(r))}, ${hours(r)}`).join('; ')}` : 'Nobody has it that day.'}</p>`; }
sheet.addEventListener('change', e => { if (e.target.closest('[data-form=book]')) avail(); });
// Someone else's hold on a stand between now and a given time.
const heldBy = (standId, who, until) => booked().find(r => r.stand.id === standId && !r.first && r.memberId !== who && r.from < until);

/* ---------- alerts ---------- */
const alertsOn = store.shared && alerts.available;
const alertPrefs = () => { try { return JSON.parse(ls.get('alerts-' + campId)); } catch { return null; } };
let alertBusy = '', reporting = false;
function alertView() {
  if (!alertsOn) return '';
  const p = alertPrefs(), why = alerts.blocked();
  return `<section><h2>Alerts on this phone</h2>${p && !why ? `<div class="pick" style="margin-bottom:10px">${Object.entries(alerts.KINDS).map(([k, t]) => `<label><input type="checkbox" data-alert="${k}" ${p[k] ? 'checked' : ''} ${alertBusy ? 'disabled' : ''}><span>${t}</span></label>`).join('')}</div><div class="pair"><button class="btn" data-act="alerttest" ${alertBusy ? 'disabled' : ''}>Send a test alert</button><button class="btn" data-act="alertoff" ${alertBusy ? 'disabled' : ''}>Turn off</button></div>`
    : `<p style="margin-bottom:10px">Get a message when someone in ${esc(S.camp.name || 'this camp')} checks in, checks out, runs 30 minutes late or reserves a stand, even with the app closed.</p>${why ? `<p class="note">${why}</p>` : `<button class="btn main" data-act="alerton" ${alertBusy ? 'disabled' : ''}>${alertBusy || 'Turn on alerts'}</button>`}`}
    <p class="soft" style="margin-top:8px">Alerts are a backup. They need signal, so don’t count on them alone.</p></section>`;
}
async function alertWork(label, fn, done) { if (alertBusy) return; alertBusy = label; draw(); try { await fn(); if (done) toast(done); } catch (e) { console.warn(e); toast(e.message); } alertBusy = ''; draw(); }
const keepPrefs = p => ls.set('alerts-' + campId, p && JSON.stringify(p));
document.addEventListener('change', e => { const k = e.target.dataset?.alert; if (!k) return; const p = { ...alertPrefs(), [k]: e.target.checked }, id = campId; alertWork('Saving', async () => { await alerts.signUp(id, me, p); keepPrefs(p); }); });
// Phone alert addresses can change, so sign up again now and then, and when this phone's tag changes.
async function refreshAlerts() {
  const p = alertsOn && me && alertPrefs(); if (!p || alerts.blocked() || !navigator.onLine) return;
  const s = await alerts.current().catch(() => null), mark = `${s?.endpoint}|${me}|${new Date().toDateString()}`; if (ls.get('alertmark-' + campId) === mark) return;
  try { const end = await alerts.signUp(campId, me, p, store.token); ls.set('alertmark-' + campId, `${end}|${me}|${new Date().toDateString()}`); } catch (e) { console.warn(e); }
}
// Once a change of mine has reached the database, tell the helper. Keeps trying until it answers.
async function reportChanges() {
  if (!alertsOn || reporting || !navigator.onLine || S.stale) return; reporting = true; const id = campId;
  try {
    let told = []; try { told = JSON.parse(ls.get('told')) || []; } catch {}
    const key = c => `${c.id}:${c.outAt ? 'out' : c.dueAt}`, recent = Date.now() - 12 * HR;
    for (const c of S.checkins) {
      if (c.pending || Math.max(c.inAt, c.outAt || 0) < recent || told.includes(key(c)) || !(c.by === me || c.outBy === me || c.movedBy === me)) continue;
      try { await alerts.report(id, c.id); } catch (e) { console.warn(e); if (!(e.status >= 400 && e.status < 500)) break; }
      told.push(key(c)); ls.set('told', JSON.stringify(told.slice(-60)));
    }
  } finally { reporting = false; }
}
// Reservations I made or canceled wait here until the helper has seen them in the database.
const bookQ = () => { try { return JSON.parse(ls.get('bookq-' + campId)) || []; } catch { return []; } };
const saveQ = (id, q) => ls.set('bookq-' + id, q.length ? JSON.stringify(q) : null);
function bookNews(stand, id, gone) { if (!alertsOn) return; saveQ(campId, [...bookQ().filter(x => x.id !== id || !!x.gone !== gone), { stand, id, gone, at: Date.now() }]); setTimeout(reportBooks, 1200); }
let booking = false;
async function reportBooks() {
  if (!alertsOn || booking || !navigator.onLine || !bookQ().length) return; booking = true; const camp = campId;
  try { for (const x of bookQ()) {
    if (S.stands.find(s => s.id === x.stand)?.pending) continue; let done = Date.now() - x.at > 24 * HR;
    if (!done) try { await alerts.booked(camp, { stand: x.stand, id: x.id, gone: x.gone, by: me }); done = true; } catch (e) { done = e.status === 400; if (!e.status) break; }
    if (done) saveQ(camp, bookQ().filter(y => y.id !== x.id || !!y.gone !== !!x.gone));
  } } finally { booking = false; }
}
// Every new or canceled reservation goes through here so the family hears about it.
function setBook(stand, id, value) { store.entry(campId, 'stands', stand, 'res', id, value); bookNews(stand, id, !value); }
addEventListener('online', () => setTimeout(() => { reportChanges(); reportBooks(); }, 3000));

const phoneKind = () => { const u = navigator.userAgent; return alerts.isIos ? 'iPhone or iPad' + ((u.match(/OS (\d+[_\d]*)/) || [])[1] ? ', iOS ' + u.match(/OS (\d+[_\d]*)/)[1].replace(/_/g, '.') : '') : /Android/.test(u) ? 'Android ' + ((u.match(/Android (\d+)/) || [])[1] || '') : 'Computer'; };
function ideaSheet() { // What's typed is kept until it's sent.
  openSheet('Make a suggestion', `<form data-form="idea"><label>Your idea or problem<textarea name="text" rows="6" maxlength="1500" required>${esc(ls.get('idea'))}</textarea></label>${field('Your email, if you’d like a reply (optional)', 'reply', `type="email" maxlength="120" autocomplete="email" value="${esc(ls.get('ideamail'))}"`)}<p class="soft">This emails Chris your message, your name, your camp’s name and what kind of phone you have. It doesn’t send your location or camp code.</p><p class="err"></p><button class="btn go big">Send it</button><button type="button" class="btn" data-act="close">Cancel</button></form>`);
}
document.addEventListener('input', e => { if (e.target.closest?.('[data-form=idea]')) ls.set(e.target.name === 'text' ? 'idea' : 'ideamail', e.target.value); });

/* ---------- weather ---------- */
let wx, wxState = '', wxCamp;
const wxNow = () => { if (wxCamp !== campId) { wxCamp = campId; wx = null; try { wx = JSON.parse(ls.get('wx-' + campId)); } catch {} } return wx; };
function campSpot() { const b = campBounds(); if (b) return { lat: (b.n + b.s) / 2, lng: (b.e + b.w) / 2 }; const c = map.getCenter(); return map.getZoom() >= 10 ? { lat: c.lat, lng: c.lng } : null; }
async function loadWx(force) {
  const at = campSpot(), old = wxNow(); if (!at || wxState === 'load' || (!force && old && Date.now() - old.at < 45 * MIN)) return;
  if (!navigator.onLine) { wxState = 'off'; return; }
  const id = campId; wxState = 'load'; draw(); if (S.wind != null) drawMapUi();
  try { const f = await forecast(at.lat, at.lng); wxState = ''; if (id === campId) { wx = f; ls.set('wx-' + id, JSON.stringify(f)); } } catch (e) { console.warn(e); wxState = 'fail'; }
  draw(); if (S.wind != null) { drawMapUi(); drawWind(); }
}
const windLine = h => h.wind < 1 || h.dir == null ? (h.wind < 1 ? 'Calm' : `Wind ${h.wind} mph, shifting`) : `From the ${spoken(h.dir)}, ${h.wind} mph`;
const scentLine = h => h.wind < 1 ? 'Your scent will hang around you.' : h.dir == null ? 'The direction keeps changing.' : `Your scent blows ${spoken(h.dir + 180)}.${h.wind < 4 ? ' Light wind can swirl.' : ''}`;
const hourOf = t => new Date(t).toLocaleTimeString([], { hour: 'numeric' });
function weatherView() {
  const at = campSpot(), f = wxNow(), hrs = ahead(f), now = hrs[0], d = new Date(), spot = at || { lat: 32.75, lng: -89.7 };
  const st = sun(d, spot.lat, spot.lng), mt = moonTimes(d, spot.lat, spot.lng), m = moon(d), day = x => x.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const warn = (f?.alerts || []).filter(a => !a.ends || a.ends > Date.now());
  const status = wxState === 'load' ? 'Getting the latest forecast.' : wxState === 'fail' ? 'The Weather Service didn’t answer.' : !navigator.onLine ? 'No signal.' : '';
  let last = '';
  return `${warn.map(a => `<p class="note alarm"><b>${esc(a.event)}</b><br>${esc(a.headline || '')}</p>`).join('')}
  <section><h2>Wind and weather</h2>${!at ? '<p class="empty">Mark your land or add a stand first, so the app knows where to get the forecast for.</p>' : !now ? `<p class="empty">${status || 'No forecast yet.'} ${wxState === 'load' ? '' : 'The forecast needs signal.'}</p>` : `
   <div class="wxnow"><div class="dial">${now.dir == null || now.wind < 1 ? '' : windArrow(now.dir, 58)}</div><div><p class="name">${windLine(now)}</p><p>${now.gust > now.wind ? `Gusts to ${now.gust} mph. ` : ''}${scentLine(now)}</p></div></div>
   <p class="wxtxt"><b>${now.temp}°F</b>, ${esc((now.text || '').toLowerCase())}, ${now.rain}% chance of rain</p>
   <div class="strip" tabindex="0" aria-label="Hour by hour">${hrs.slice(0, 48).map(h => { const dn = new Date(h.t).toLocaleDateString([], { weekday: 'short' }), nd = dn !== last; last = dn;
     return `<div class="hr"><b>${nd ? dn : '&nbsp;'}</b><span>${hourOf(h.t)}</span>${h.dir == null || h.wind < 1 ? '<i class="arrow"></i>' : windArrow(h.dir)}<b>${h.wind < 1 ? 'Calm' : (h.dir == null ? 'Var ' : compass(h.dir) + ' ') + h.wind}</b><small>${h.gust > h.wind ? 'gust ' + h.gust : '&nbsp;'}</small><span>${h.temp}°</span><small>${h.rain}% rain</small></div>`; }).join('')}</div>
   <div class="pair" style="margin-top:12px"><button class="btn main" data-act="windmap">See the wind on the map</button><button class="btn" data-act="wxload" ${wxState === 'load' ? 'disabled' : ''}>Update</button></div>
   <p class="soft" style="margin-top:8px">${status ? status + ' ' : ''}National Weather Service forecast from ${when(f.at)}. Arrows point the way the wind blows. Speeds are in mph.${f.checked ? '' : ' Storm warnings couldn’t be checked.'}</p>`}
   ${at && !now && wxState !== 'load' ? '<button class="btn main" style="margin-top:12px" data-act="wxload">Get the forecast</button>' : ''}</section>
  <section><h2>Moon and sun</h2><div class="wxnow">${moonIcon(m)}<div><p class="name">${m.name}</p><p>${Math.round(m.fraction * 100)}% lit${mt.rise ? `. Rises ${clock(mt.rise)}` : ''}${mt.set ? `. Sets ${clock(mt.set)}` : ''}</p></div></div>
   <p style="margin:10px 0">Sunrise ${clock(st.sunrise)}, sunset ${clock(st.sunset)}</p>
   <div class="nights">${[0, 1, 2, 3, 4, 5, 6].map(i => { const n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 21), x = moon(n); return `<div>${moonIcon(x)}<b>${i ? n.toLocaleDateString([], { weekday: 'short' }) : 'Tonight'}</b><small>${Math.round(x.fraction * 100)}%</small></div>`; }).join('')}</div>
   <p>Next full moon ${day(nextPhase(.5))}. Next new moon ${day(nextPhase(0))}.</p><p class="soft">Worked out on your phone, so this part needs no signal.</p></section>`;
}
const byDay = (rows, at) => { const days = new Map(); for (const c of rows) { const d = new Date(at(c)).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }); days.set(d, [...(days.get(d) || []), c]); } return [...days]; };
const logPick = () => `<div class="seg logpick" role="group" aria-label="Which log">${[['hunts', 'Check-ins'], ['changes', 'Changes']].map(([k, t]) => `<button data-act="logkind" data-t="${k}" aria-pressed="${S.logKind === k}">${t}</button>`).join('')}</div>`;
function changesView() {
  if (S.noChanges && !S.changes.length) return '<section><h2>Changes</h2><p class="empty">The change log isn’t turned on yet.</p></section>';
  if (!S.changes.length) return '<section><h2>Changes</h2><p class="empty">When someone adds, moves or removes anything, it’s listed here for the whole camp to see.</p></section>';
  return byDay(S.changes, c => c.at).map(([d, cs]) => `<section><h2>${d}</h2><ul class="rows">${cs.map(c => `<li><div><b>${esc(member(c.by)?.name || c.name || 'Someone')}</b> ${esc(c.text)}<small>${clock(c.at)}${c.pending ? '. Not sent yet' : ''}</small></div></li>`).join('')}</ul></section>`).join('');
}
function logView() { return logPick() + (S.logKind === 'changes' ? changesView() : huntsView()); }
function huntsView() {
  if (!S.checkins.length) return '<section><h2>Log</h2><p class="empty">Each check-in and check-out will be listed here.</p></section>';
  return byDay(S.checkins, c => c.inAt).map(([d, cs]) => `<section><h2>${d}</h2><ul class="rows">${cs.map(c => `<li><div class="grow"><b>${esc(member(c.memberId)?.name || c.name)}</b>, ${esc(c.place)}<small>${clock(c.inAt)}${lateIn(c)} to ${c.outAt ? when(c.outAt) : 'still in the woods'}${c.outBy && c.outBy !== c.memberId ? `, checked out by ${esc(member(c.outBy)?.name || 'someone else')}` : ''}${c.note ? `<br>${esc(c.note)}` : ''}${c.edited ? '<br>Times fixed' : ''}</small></div>${mayFixNow(c) ? `<button class="btn" data-act="fix" data-id="${c.id}">Fix</button>` : ''}</li>`).join('')}</ul></section>`).join('');
}
const badge = (t, busy) => `<span class="ico${busy ? ' busy' : t && groupOf({ type: t }) !== 'stand' ? ' ' + groupOf({ type: t }) : ''}">${iconOf(t)}</span>`;
function standsView() {
  const out = active(), d = drafts();
  const row = s => { const who = out.filter(c => c.standId === s.id).map(c => member(c.memberId)?.name || c.name), v = verdict(s);
    return `<li>${badge(s.type, who.length)}<div class="grow"><b>${esc(s.name)}</b><small>${labelOf(s.type)}${who.length ? `<br><b>${esc(who.join(', '))} ${who.length > 1 ? 'are' : 'is'} there now</b>` : ''}${v.state === 'off' ? '<br><b class="err">Off our land</b>' : v.state === 'unsure' ? '<br>Close to the property line' : ''}</small></div><button class="btn" data-act="stand" data-id="${s.id}">Edit</button></li>`; };
  const section = (g, title, none) => { const list = S.stands.filter(s => groupOf(s) === g); return `<section><h2>${title}</h2>${list.length ? `<ul class="rows">${list.map(row).join('')}</ul>` : `<p class="empty">${none}</p>`}</section>`; };
  return `<div class="sticky"><button class="btn go big" data-act="place">${d.length ? `Finish placing ${tally(d)}` : 'Add to the map'}</button></div>${signalNote()}
  <section><h2>Reservations</h2>${booked().length ? bookedList(booked()) : '<p class="empty" style="margin-bottom:12px">Nobody has reserved a stand.</p>'}<button class="btn main" data-act="book">Reserve a stand</button><p class="soft" style="margin-top:8px">A reservation can be canceled only by the person who made it, or by a camp admin.</p></section>
  ${section('stand', 'Our stands', 'No stands yet. Tap the button above, then tap the map wherever there’s a stand.')}
  ${section('feeder', 'Our feeders', 'No feeders yet. Add them the same way, and pick Feeder.')}
  ${section('camera', 'Our trail cameras', 'No cameras yet. Add them the same way, and pick Camera.')}`;
}
function adminView() {
  const list = S.members.filter(isAdminName), any = Object.keys(admins()).length;
  const about = '<p class="soft" style="margin-top:8px">Admins can block people, cancel anyone’s reservation, fix anyone’s times and choose the other admins. Everything else is open to the whole camp and listed in the Log.</p>';
  if (!any) return `<p style="margin-bottom:10px">This camp has no admin yet. Whoever runs it should claim it from their own phone.</p><button class="btn main" data-act="claim">I run this camp</button>${about}`;
  return `<p>${list.length ? esc(list.map(m => m.name).join(', ')) : 'The admin isn’t on the list of people.'}</p>${isAdmin() ? `${list.length < 2 ? '<p class="note" style="margin:10px 0">Name a second admin, so a lost phone doesn’t leave the camp without one.</p>' : ''}<button class="btn" style="margin-top:10px" data-act="adminsheet">Choose admins</button>` : ''}${about}`;
}
function adminSheet() {
  const row = m => { const on = isAdminName(m);
    const btn = on ? (m.id === me ? '' : `<button class="btn" data-act="rmadmin" data-id="${m.id}">Remove</button>`) : m.owner || !store.logins ? `<button class="btn" data-act="mkadmin" data-id="${m.id}">Make admin</button>` : '';
    return `<li><div><b>${esc(m.name)}${m.id === me ? ' (you)' : ''}</b><small>${on ? 'Admin' : m.owner || !store.logins ? 'Not an admin' : 'Needs to make a login first'}</small></div>${btn}</li>`; };
  openSheet('Choose admins', `<div class="stack"><p>Admins can block people, cancel anyone’s reservation, fix anyone’s times and choose other admins.</p><ul class="rows">${S.members.map(row).join('')}</ul><button class="btn" data-act="close">Close</button></div>`);
}
function campView() {
  const total = S.land.reduce((a, l) => a + (l.acres || 0), 0), saved = JSON.parse(ls.get('offline-' + campId) || 'null');
  const row = (a, b, btn) => `<li><div><b>${a}</b>${b ? `<small>${b}</small>` : ''}</div>${btn}</li>`;
  return `${signalNote()}
  ${store.shared ? `<section><h2>Invite the family</h2><p>Anyone with this code can see and change the board, so share it only with people you hunt with. Changes are listed in the Log.</p><p class="code">${pretty(campId)}</p><button class="btn main" data-act="invite">Send an invite</button></section>` : ''}
  <section><h2>Your camps</h2>${campList()}<button class="btn" data-act="another">Join or start another camp</button></section>
  ${loginView()}
  ${alertView()}
  <section><h2>Our land</h2>${S.land.length ? `<p style="margin-bottom:8px">${S.land.length} ${S.land.length === 1 ? 'property' : 'properties'}, ${Math.round(total)} acres</p><ul class="rows">${S.land.map(l => row(esc(l.owner), `${acres(l.acres)}, ${esc(l.county)}`, `<button class="btn" data-act="showland" data-id="${l.id}">Show</button>`)).join('')}</ul>` : '<p class="empty" style="margin-bottom:12px">Mark the land you’re allowed to hunt. The app then warns anyone who’s off it.</p>'}
   <div class="pair"><button class="btn main" data-act="find">Find land by owner</button><button class="btn" data-act="gomap">Pick it on the map</button></div></section>
  <section><h2>Map without signal</h2><p style="margin-bottom:10px">${saved ? `Saved on this phone ${new Date(saved.at).toLocaleDateString()}.` : 'Do this on Wi-Fi before you leave the house. Each phone saves its own copy.'}</p><button class="btn ${saved ? '' : 'main'}" data-act="save" ${S.land.length || S.stands.length ? '' : 'disabled'}>${saved ? 'Save it again' : 'Save our land to this phone'}</button>${S.land.length || S.stands.length ? '' : '<p class="soft">Add your land first.</p>'}</section>
  <section><h2>Google Earth</h2><p style="margin-bottom:10px">Save your land, stands, feeders and cameras as a file you can open in Google Earth. Anyone you send it to can see where they all are.</p><button class="btn" data-act="kml" ${S.land.length || S.stands.length ? '' : 'disabled'}>Save a Google Earth file</button></section>
  <section><h2>Admins</h2>${adminView()}</section>
  ${joinView()}
  <section><h2>People</h2><ul class="rows">${S.members.map(m => row(esc(m.name) + (m.id === me ? ' (you)' : ''), [isAdminName(m) ? 'Admin' : '', m.owner ? 'Has a login' : '', esc(m.phone)].filter(Boolean).join(', '), `<button class="btn" data-act="person" data-id="${m.id}">Edit</button>`)).join('')}</ul><button class="btn" data-act="person">Add someone without a phone</button></section>
  ${alertsOn ? `<section><h2>Suggestion box</h2><p style="margin-bottom:10px">Have an idea, or did something not work? Tell Chris, who runs Stand Check.</p><button class="btn main" data-act="idea">Make a suggestion</button></section>` : ''}
  <section><h2>About the property lines</h2><p>Mississippi lines come from the ${YEAR} statewide parcel map, built from county tax maps. Alabama lines come from each county’s own map, and ${ALABAMA.filter(c => c.url).length} of its ${ALABAMA.length} counties are covered so far. They can be out of date or off by many yards, and they are not a survey. Go by the posted lines, and ask the landowner when it’s close.</p><p style="margin-top:8px">The camp sees a location only when someone checks in or adds something to the map. If you record a trail, it stays on your phone and is never sent.</p></section>
  <button class="btn bad" data-act="leave">Remove this camp from this phone</button>`;
}
function setTab(t) { S.tab = t; if (t === 'weather') loadWx(); draw(); drawMapUi(); if (S.wind != null) setTimeout(drawWind, 60); if (t === 'map') setTimeout(() => map.invalidateSize(), 0); }

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, center: [32.75, -89.7], zoom: 7, minZoom: 6, maxZoom: 19, attributionControl: true });
map.attributionControl.setPrefix('').addAttribution(`Lines: MDEQ, MARIS, counties ${YEAR}, Alabama county offices`);
const Tiles = L.TileLayer.extend({ getTileUrl(c) { return this.options.make(this._getZoomForUrl(), c.x, c.y); } });
const base = (kind, native, attribution) => new Tiles('', { make: (z, x, y) => baseTile(kind, z, x, y), maxNativeZoom: native, maxZoom: 19, crossOrigin: 'anonymous', attribution });
const MAPS = { photo: 'Aerial', street: 'Street', topo: 'Topo' };
const bases = { street: base('street', 19, '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'), topo: base('topo', 16, 'Map: USGS'),
  photo: L.layerGroup([base('photo', 16, 'Photos: USGS, USDA 2025'), new Tiles('', { make: sharpTile, minZoom: 17, maxNativeZoom: 18, maxZoom: 19, crossOrigin: 'anonymous', zIndex: 2, updateWhenIdle: true, keepBuffer: 1 })]) };
let kind = MAPS[ls.get('base')] ? ls.get('base') : 'photo'; bases[kind].addTo(map);
// One square can need several maps at once, such as two Alabama counties, so each square is a stack.
const Lines = L.GridLayer.extend({ createTile({ x, y, z }, done) {
  const el = L.DomUtil.create('div', 'linetile'), px = 256 * Math.min(2, devicePixelRatio || 1);
  const jobs = lineParts(z, x, y).map(p => p.img ? new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.alt = ''; i.onload = ok; i.onerror = () => { i.remove(); no(new Error('line image')); }; i.src = p.img; el.append(i); })
    : Promise.all(p.vec.map(vecRings)).then(b => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = px; g.strokeStyle = '#FFD640'; g.lineWidth = 1.6 * px / 256; g.lineJoin = 'round'; drawRings(g, px, z, x, y, b.flat()); el.append(c); }));
  Promise.allSettled(jobs).then(r => done(r.find(j => j.reason)?.reason || null, el));
  return el;
} });
const lines = new Lines({ minZoom: 13, maxNativeZoom: 17, maxZoom: 19, zIndex: 5, updateWhenIdle: true, keepBuffer: 1 }).addTo(map);
let lineFail = 0; lines.on('tileerror', () => { if (navigator.onLine && Date.now() - lineFail > 3e4) { lineFail = Date.now(); toast('Some property lines didn’t load. Don’t rely on gaps in the lines.'); } });
const gDraft = L.layerGroup().addTo(map), gLand = L.layerGroup().addTo(map), gPts = L.layerGroup().addTo(map), gSel = L.layerGroup().addTo(map), gMe = L.layerGroup().addTo(map);
const trail = makeTrail({ ls, rand, map }); trail.onSpot(id => S.mode || spotSheet(id));
const inkLines = () => { const pale = kind !== 'photo'; lines.getContainer()?.classList.toggle('dark', pale); map.getContainer().classList.toggle('pale', pale); }; inkLines(); // Yellow lines vanish on a pale map.
const gWind = L.layerGroup().addTo(map); let blow;
// Red outlines for WMAs, Corps land, forests, refuges and parks. On unless someone turns them off.
const pub = publicLayer(map); let pubOn = ls.get('public') !== '0';
const showPub = () => pub.show().then(() => { if (!pubOn) pub.hide(); }, () => { if (navigator.onLine) toast('The public land outlines didn’t load. Close and reopen the app to try again.'); });
map.attributionControl.addAttribution('Public land: USGS, MDWFP');
if (pubOn) showPub(); else loadPublic().catch(() => {});
const pubNote = (lat, lng) => publicAt(lat, lng).map(a => `<div class="pub"><b>${esc(a.name)}</b><span>${KINDS[a.kind][0]}, about ${a.acres.toLocaleString()} acres</span><span>${KINDS[a.kind][1]}</span></div>`).join('');
const flip = r => r.map(([x, y]) => [y, x]);
const iconOfPin = t => t === undefined ? '' : iconOf(t); // Check-ins away from a stand have no type.
const standIcon = (icon, name, cls) => L.divIcon({ className: '', iconSize: null, html: `<div class="stand ${cls}">${icon ? `<span class="ico">${icon}</span>` : '<i></i>'}<span class="tagname">${esc(name)}</span></div>` });
function drawMap() {
  gLand.clearLayers(); gPts.clearLayers(); crowd(); if (S.wind != null) drawWind();
  if (S.land.length) {
    // Shade everything that isn't ours.
    const all = S.land.flatMap(l => polys(l.geom));
    L.polygon([[[20, -110], [20, -70], [45, -70], [45, -110]], ...all.map(p => flip(p[0]))], { stroke: false, fillColor: '#07100B', fillOpacity: 1, className: 'shade', interactive: false }).addTo(gLand);
    for (const p of all) { L.polygon(p.map(flip), { color: '#07222B', weight: 7, fill: false, interactive: false }).addTo(gLand); L.polygon(p.map(flip), { color: '#45D3FF', weight: 3.5, fill: false, interactive: false }).addTo(gLand); }
  }
  const out = active();
  const pin = (lat, lng, name, busy, fn, icon) => L.marker([lat, lng], { title: name, zIndexOffset: busy ? 500 : 0, icon: standIcon(iconOfPin(icon), name, busy ? 'busy' : icon ? groupOf({ type: icon }) : '') }).addTo(gPts).on('click', fn);
  for (const s of S.stands) { if (S.moving === s.id) continue; const c = out.filter(c => c.standId === s.id); pin(s.lat, s.lng, c.length ? `${c.map(c => member(c.memberId)?.name || c.name).join(', ')} at ${s.name}` : s.name, c.length, () => S.mode || standSheet(s.id), s.type || null); }
  for (const c of out) if (c.lat != null && !S.stands.some(s => s.id === c.standId)) pin(c.lat, c.lng, member(c.memberId)?.name || c.name, true, () => S.mode || setTab('board'));
}
let viewed = false;
function campBounds() { return bounds([...S.land.flatMap(l => geomPoints(l.geom)), ...S.stands.map(s => [s.lng, s.lat])]); }
function fit(b, o) { if (b) map.fitBounds([[b.s, b.w], [b.n, b.e]], { padding: [40, 40], maxZoom: 17, ...o }); }
function firstView() { if (!viewed && S.land.length) { viewed = true; fit(campBounds(), { animate: false }); } }
function drawMapUi() {
  const ui = $('#mapui'), far = map.getZoom() < 13; $('#cross').hidden = S.mode !== 'checkin';
  if (S.mode === 'stand') return drawPlacing();
  if (S.mode) { ui.innerHTML = `<div id="where"><b>Where will you be?</b>Move the map until the spot is in the circle.</div><div class="mapbtns"><button class="btn go" data-act="usespot">Use this spot</button><button class="btn" data-act="gps">Go to where I am</button><button class="btn" data-act="cancelspot">Cancel</button></div>`; return; }
  const v = S.fix && verdict(S.fix), on = v && !v.on && publicAt(S.fix.lat, S.fix.lng)[0], hrs = S.wind != null ? ahead(wxNow()) : [], c = map.getCenter(), gap = !far && noLines(c.lng, c.lat);
  ui.innerHTML = `<div class="top">${v ? `<div id="where" class="${v.state}" role="status"><b>${v.title}</b>${v.text}${on ? ` The map shows you in ${esc(on.name)}.` : ''}</div>` : S.watch ? '<div id="where" role="status"><b>Finding where you are</b>This needs open sky and can take a minute.</div>' : S.wind != null ? '' : gap ? `<div id="where"><b>No property lines for ${gap} County yet</b>That Alabama county’s map can’t be read here. Stands and check-ins still work.</div>` : `<div id="where"><b>${far ? 'Zoom in to see property lines' : 'Tap a property to see whose it is'}</b>${far ? 'They show once you’re a few miles across.' : 'Or check which side of the line you’re on.'}${pubOn && !inAlabama(c.lng, c.lat) ? ' Red outlines are public land.' : ''}</div>`}
   ${S.wind == null ? '' : `<div class="windbox"><div id="windtxt">${windText()}</div>${hrs.length > 1 ? `<input type="range" id="windhr" min="0" max="${Math.min(47, hrs.length - 1)}" value="${S.wind}" aria-label="Hour">` : ''}</div>`}</div>
  <div class="mapfoot">${trailBar()}<div class="mapbtns"><button class="btn ${trail.now() ? '' : 'go'}" data-act="gps">${trail.now() ? 'Center on me' : S.watch ? 'Stop showing me' : 'Am I on our land?'}</button><button class="btn" data-act="trail">My trail</button>${trail.now() ? '' : `<button class="btn" data-act="wind" aria-pressed="${S.wind != null}">Wind</button><button class="btn pubbtn" data-act="public" aria-pressed="${pubOn}">Public land</button>${S.land.length ? '<button class="btn" data-act="fitland">Our land</button>' : ''}`}</div>
   <div class="mapbtns"><div class="seg" role="group" aria-label="Map type">${Object.entries(MAPS).map(([k, n]) => `<button data-act="base" data-t="${k}" aria-pressed="${k === kind}">${n}</button>`).join('')}</div>${trail.now() ? '' : '<button class="btn" data-act="earth">Google Earth</button>'}</div></div>`;
}
const windHour = () => { const h = ahead(wxNow()); return h[Math.min(S.wind ?? 0, h.length - 1)]; };
function windText() {
  const h = windHour(); if (!h) return `<b>${wxState === 'load' ? 'Getting the wind forecast' : 'No wind forecast'}</b>${wxState === 'load' ? '' : campSpot() ? 'It needs signal. Try again when you’re connected.' : 'Mark your land or add a stand first.'}`;
  return `<b>${S.wind ? when(h.t) : 'Now'}: ${windLine(h)}</b>${h.gust > h.wind ? `Gusts to ${h.gust}. ` : ''}${scentLine(h)}`;
}
function drawWind() {
  gWind.clearLayers(); const h = S.wind != null && windHour(); blow ??= streaks($('#blow'));
  if (!h || h.dir == null || h.wind < 1 || document.hidden || (S.tab !== 'map' && innerWidth < 900)) return blow.stop();
  const spots = [...S.stands.filter(s => groupOf(s) === 'stand'), ...active().filter(c => c.lat != null && !c.standId && c.kind !== 'scout')];
  for (const s of spots) L.polygon(cone(s.lat, s.lng, h.dir, h.wind), { color: '#fff', weight: 1.5, dashArray: '5 5', fillColor: '#fff', fillOpacity: .32, interactive: false }).addTo(gWind);
  blow.set(h.dir, h.wind);
}
document.addEventListener('input', e => { if (e.target.id === 'windhr') { S.wind = +e.target.value; $('#windtxt').innerHTML = windText(); drawWind(); } });
// Google Earth can't run inside another app, so open it at this spot instead.
const earthUrl = (lat, lng, m) => `https://earth.google.com/web/@${lat.toFixed(6)},${lng.toFixed(6)},60a,${Math.round(m)}d,35y,0h,45t,0r`;
function kmlFile() {
  const c = p => p.map(([x, y]) => `${x},${y},0`).join(' '), ring = (t, r) => `<${t}><LinearRing><coordinates>${c(r)}</coordinates></LinearRing></${t}>`;
  const col = { stand: 'ff2e3824', feeder: 'ffb53f7b', camera: 'ff6f20d1' }; // aabbggrr
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(S.camp.name || 'Stand Check')}</name>
<Style id="land"><LineStyle><color>ffffd345</color><width>3</width></LineStyle><PolyStyle><fill>0</fill></PolyStyle></Style>${Object.entries(col).map(([k, v]) => `<Style id="${k}"><IconStyle><color>${v}</color><scale>1.1</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>`).join('')}
<Folder><name>Our land</name>${S.land.map(l => `<Placemark><name>${esc(l.owner)}</name><styleUrl>#land</styleUrl><MultiGeometry>${polys(l.geom).map(p => `<Polygon>${ring('outerBoundaryIs', p[0])}${p.slice(1).map(r => ring('innerBoundaryIs', r)).join('')}</Polygon>`).join('')}</MultiGeometry></Placemark>`).join('')}</Folder>
<Folder><name>Stands, feeders and cameras</name>${S.stands.map(s => `<Placemark><name>${esc(s.name)}</name><description>${labelOf(s.type)}</description><styleUrl>#${groupOf(s)}</styleUrl><Point><coordinates>${s.lng},${s.lat},0</coordinates></Point></Placemark>`).join('')}</Folder></Document></kml>`;
}
async function saveKml() {
  const name = (S.camp.name || 'camp').replace(/[^\w -]/g, '').trim() || 'camp', type = 'application/vnd.google-earth.kml+xml', file = new File([kmlFile()], `${name}.kml`, { type });
  if (/iP(hone|ad|od)|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) { try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; } }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
}
// Pins shrink as you zoom out. Once the whole property is in view, everything but checked-in hunters is a dot.
function crowd() {
  const el = map.getContainer(), z = map.getZoom(), b = campBounds();
  const whole = Math.max(14, Math.min(17, b ? map.getBoundsZoom([[b.s, b.w], [b.n, b.e]], false, L.point(80, 80)) : 14)), up = z - whole;
  const k = z >= 19 || up >= 3 ? 1 : up === 2 ? .82 : .64;
  el.style.setProperty('--k', k); el.style.setProperty('--kh', Math.max(up < 0 ? .7 : .8, k));
  el.classList.toggle('dots', up <= 0); el.classList.toggle('named', up >= 2 || z >= 18);
}
map.on('zoomend resize', crowd); crowd();
map.on('zoomend', () => { if (S.mode !== 'stand') drawMapUi(); });
let area = ''; map.on('moveend', () => { const c = map.getCenter(), a = noLines(c.lng, c.lat) + inAlabama(c.lng, c.lat); if (a !== area) { area = a; if (S.mode !== 'stand') drawMapUi(); } });
document.addEventListener('visibilitychange', () => { if (S.wind != null) drawWind(); });
map.on('click', async e => {
  if (S.mode === 'stand') return tapDrop(e.latlng);
  if (S.mode || !campId) return;
  gSel.clearLayers(); const dot = L.circleMarker(e.latlng, { radius: 7, color: '#1B2A22', fillColor: '#fff', fillOpacity: 1 }).addTo(gSel);
  if (map.getZoom() < 11) { map.setView(e.latlng, 14); return; }
  const note = pubNote(e.latlng.lat, e.latlng.lng);
  const gap = noLines(e.latlng.lng, e.latlng.lat);
  if (gap) return openSheet(`${gap} County isn’t on the map yet`, `<div class="stack"><p>Alabama has no statewide property map, and this county’s own map can’t be read by the app. You can still place stands and check in here.</p><a class="btn" href="https://www.revenue.alabama.gov/property-tax/county-offices/" target="_blank" rel="noopener">Find the county’s own map</a><button class="btn main" data-act="close">Close</button></div>`);
  openSheet('Looking up this property', note + '<p>Asking the public parcel map. This can take a few seconds.</p>');
  const mark = sheet.querySelector('h2');
  try { const ps = await parcelsAt(e.latlng.lng, e.latlng.lat); if (!sheet.open || sheet.querySelector('h2') !== mark) return; S.found = ps; dot.remove(); showParcels(ps, note); }
  catch (err) { if (sheet.querySelector('h2') !== mark) return; const l = S.land.filter(l => landCheck([e.latlng.lng, e.latlng.lat], [l.geom]).on);
    if (l.length) { S.found = l.map(x => ({ ...x, geometry: x.geom })); showParcels(S.found, note); }
    else openSheet(note ? 'Public land here' : 'Couldn’t look that up', `<div class="stack">${note}<p>${navigator.onLine ? 'The parcel server didn’t answer. Try again in a minute.' : 'Owner names need signal. The lines you saved still work.'}</p><button class="btn main" data-act="close">Close</button></div>`); }
});
sheet.addEventListener('close', () => gSel.clearLayers());
function showParcels(ps, note = '') {
  gSel.clearLayers();
  if (!ps.length) return openSheet(note ? 'Public land here' : 'No property record here', '<div class="stack">' + note + '<p>The public map has no parcel at that spot. It may be a road, water, or a gap in the county’s records.</p><button class="btn main" data-act="close">Close</button></div>');
  ps.forEach(p => polys(p.geometry).forEach(r => L.polygon(r.map(flip), { color: '#fff', weight: 4, fillColor: '#fff', fillOpacity: .2, interactive: false }).addTo(gSel)));
  openSheet(ps.length > 1 ? 'Properties here' : ps[0].owner, `<div class="stack">${note}${ps.map((p, i) => { const own = S.land.some(l => l.id === p.id);
    return `<div class="stack">${ps.length > 1 ? `<h3>${esc(p.owner)}</h3>` : ''}<p>${acres(p.acres)}, ${esc(p.county)}<br><span class="soft">${p.str ? `Section, township, range: ${esc(p.str)}<br>` : ''}Parcel ${esc(p.parcel || 'number not listed')}, ${String(p.id).startsWith('al') ? 'county tax map' : `${YEAR} tax records`}</span></p>${ALABAMA.some(c => !c.own && p.id.startsWith(c.fips + '_')) ? '<p class="soft">This county’s public map doesn’t include owner names.</p>' : ''}
    ${own ? `<p class="verdict on">This is marked as our land.</p><button class="btn bad" data-act="dropland" data-id="${p.id}">Remove from our land</button>` : `<button class="btn go big" data-act="addland" data-i="${i}">Add to our land</button><p class="soft">Add it only if you have permission to hunt here.</p>`}</div>`; }).join('')}<button class="btn" data-act="close">Close</button></div>`);
}
function saveLand(p) {
  const { id, layer, fid, owner, parcel, acres, county, str } = p, geometry = JSON.stringify(p.geometry);
  if (geometry.length > 9e5) { toast('That property’s outline is too large to save.'); return; }
  note(`added ${owner}, ${acres ? `${Math.round(acres * 10) / 10} acres` : 'acres not listed'}, to our land`);
  put('land', id, { layer, fid, owner, parcel, acres, county, str, geometry });
}
let gpsId = null;
function stopGps() { if (gpsId != null) navigator.geolocation.clearWatch(gpsId); gpsId = null; S.watch = false; S.fix = null; gMe.clearLayers(); drawMapUi(); }
function startGps() {
  if (!navigator.geolocation) return toast('This device has no location.');
  if (gpsId != null) navigator.geolocation.clearWatch(gpsId);
  let first = true; S.watch = true;
  gpsId = navigator.geolocation.watchPosition(p => {
    S.fix = { lng: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy, at: Date.now() }; gMe.clearLayers(); trail.add(S.fix);
    L.circle([S.fix.lat, S.fix.lng], { radius: S.fix.acc, color: '#fff', weight: 1, fillColor: '#2F7DFF', fillOpacity: .18, interactive: false }).addTo(gMe);
    L.circleMarker([S.fix.lat, S.fix.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#2F7DFF', fillOpacity: 1, interactive: false }).addTo(gMe);
    if (first) { first = false; if (!S.mode) map.setView([S.fix.lat, S.fix.lng], Math.max(map.getZoom(), 16)); } if (S.mode !== 'stand') drawMapUi();
  }, e => { S.fix = null; gMe.clearLayers(); // Never leave an old answer up when GPS drops out.
    if (e.code === 1) { toast('Location is turned off for this app. Turn it on in your phone’s settings.'); if (trail.now()) trail.stop(); stopGps(); } else if (S.mode !== 'stand') drawMapUi(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
  if (S.mode !== 'stand') drawMapUi();
}
function toggleGps() {
  if (trail.now()) { if (S.fix) map.setView([S.fix.lat, S.fix.lng], Math.max(map.getZoom(), 16)); else toast('Still finding where you are.'); return; }
  S.watch ? stopGps() : startGps();
}
// A phone stops web apps from using GPS once the screen is off or another app is open. Pick the trail back up on return.
document.addEventListener('visibilitychange', () => {
  if (trail.now()) { if (document.hidden) trail.asleep(); else { trail.awake(); startGps(); } } else if (document.hidden && S.watch) stopGps();
});
addEventListener('pagehide', () => trail.keep());

/* ---------- my trail: only on this phone ---------- */
function startTrail() {
  if (trail.now()) return; trail.start(); startGps(); if (innerWidth < 900) setTab('map');
  toast(trail.canStayOn() ? 'Recording your trail. Only this phone can see it.' : 'Recording. Keep the screen on, because this phone stops the trail when it’s off.');
}
function stopTrail() { const w = trail.stop(); stopGps(); pocket(false); if (w) toast(length(w) < 10 ? 'Stopped. You hadn’t gone far enough to save a trail.' : `Trail saved on this phone, ${farText(length(w))}`); draw(); }
const walkText = w => { const m = Math.max(1, Math.round(((w.end || Date.now()) - w.at) / MIN)); return `${farText(length(w))}, ${span(m * MIN)}`; };
function trailSheet() {
  const past = trail.walks.filter(w => w.end);
  openSheet('My trail and spots', `<div class="stack"><p class="soft">Only this phone has these. Nobody else in camp can see them, and they’re gone if you delete the app or lose the phone.</p>
   ${trail.now() ? '' : '<button class="btn go big" data-act="trailstart">Start recording</button>'}<button class="btn main" data-act="mark">Mark a spot where I am</button>
   <h3>Spots</h3>${trail.spots.length ? `<ul class="rows">${trail.spots.map(s => `<li><div class="grow"><b>${esc(s.name)}</b><small>${SPOTS[s.type] && s.name !== SPOTS[s.type] ? SPOTS[s.type] + ', ' : ''}${when(s.at)}${s.note ? `<br>${esc(s.note)}` : ''}</small></div><button class="btn" data-act="spot" data-id="${s.id}">Open</button></li>`).join('')}</ul>` : '<p class="empty">No spots yet.</p>'}
   <h3>Trails</h3>${past.length ? `<ul class="rows">${past.map(w => `<li><div class="grow"><b>${logDay(w.at)}, ${clock(w.at)}</b><small>${walkText(w)}</small></div><button class="btn" data-act="walk" data-id="${w.id}">Show</button><button class="btn" data-act="dropwalk" data-id="${w.id}">Delete</button></li>`).join('')}</ul>${past.length >= 19 ? '<p class="soft">The phone keeps your last 20 trails.</p>' : ''}` : '<p class="empty">No trails yet.</p>'}
   ${trail.showing ? '<button class="btn" data-act="hidewalk">Take the trail off the map</button>' : ''}<button class="btn" data-act="close">Close</button></div>`);
}
function spotSheet(id) {
  const s = trail.spots.find(s => s.id === id) || S.newSpot; if (!s) return; const isNew = s === S.newSpot; S.spotType = s.type;
  openSheet(isNew ? 'Mark this spot' : s.name, `<form data-form="spot" data-id="${s.id}">${isNew ? `<p class="soft">Good to about ${Math.max(1, Math.round((s.acc || 0) * 1.09361))} yards. Only this phone can see it.</p>` : ''}
   <div class="kinds" role="group" aria-label="What is it">${Object.entries(SPOTS).map(([k, t]) => `<button type="button" class="btn" data-act="spottype" data-t="${k}" aria-pressed="${k === s.type}">${t}</button>`).join('')}</div>
   ${field('Name (optional)', 'name', `value="${esc(isNew || s.name === SPOTS[s.type] ? '' : s.name)}" maxlength="40" autocomplete="off"`)}<label>Note (optional)<input name="note" maxlength="140" autocomplete="off" value="${esc(s.note)}"></label>
   <button class="btn go big">${isNew ? 'Save spot' : 'Save changes'}</button>${isNew ? '' : `<button type="button" class="btn" data-act="showspot" data-id="${s.id}">Show on map</button><button type="button" class="btn" data-act="spotstand" data-id="${s.id}">Put a stand here for the camp</button><button type="button" class="btn bad" data-act="dropspot" data-id="${s.id}">Delete this spot</button>`}<button type="button" class="btn" data-act="close">${isNew ? 'Cancel' : 'Close'}</button></form>`);
}
async function markSpot() {
  let p = S.fix && Date.now() - S.fix.at < 30000 && S.fix.acc < 60 ? S.fix : null;
  if (!p) { openSheet('Finding where you are', '<p>This needs open sky and can take a minute.</p><button class="btn" style="margin-top:12px" data-act="close">Cancel</button>'); const mark = sheet.querySelector('h2'); try { p = await locate(); } catch (e) { if (sheet.querySelector('h2') === mark) closeSheet(); return toast(e.message); } if (!sheet.open || sheet.querySelector('h2') !== mark) return; }
  S.newSpot = { id: rand(10), lat: p.lat, lng: p.lng, acc: p.acc, type: 'other', name: '', note: '', at: Date.now() }; spotSheet(S.newSpot.id);
}
// The screen has to stay on, so this blacks it out and ignores taps while it's in a pocket.
let holdT; function pocket(on) { $('#pocket').hidden = !on; clearTimeout(holdT); $('#pocket').classList.remove('hold'); }
$('#pocket').addEventListener('pointerdown', () => { $('#pocket').classList.add('hold'); clearTimeout(holdT); holdT = setTimeout(() => pocket(false), 1500); });
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('#pocket').addEventListener(t, () => { clearTimeout(holdT); $('#pocket').classList.remove('hold'); });
$('#pocket').addEventListener('keydown', e => { if (e.key === 'Enter') pocket(false); }); $('#pocket').addEventListener('contextmenu', e => e.preventDefault());
const trailBar = () => { const w = trail.now(); return w ? `<div class="trailbar"><p><b>Recording your trail</b> ${walkText(w)}</p><div class="trio"><button class="btn go" data-act="mark">Mark a spot</button><button class="btn" data-act="pocket">Pocket</button><button class="btn" data-act="trailstop">Stop</button></div></div>` : ''; };

/* ---------- check in ---------- */
let D = null;
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const dueFrom = v => { const [h, m] = v.split(':').map(Number), d = new Date(); d.setHours(h, m, 0, 0); if (d <= Date.now()) d.setDate(d.getDate() + 1); return +d; };
function darkTime() { const b = campBounds(), n = new Date(); const t = +sunset(n, b ? (b.n + b.s) / 2 : 32.75, b ? (b.e + b.w) / 2 : -89.7) + HR; return Math.ceil(t / (5 * MIN)) * 5 * MIN; }
const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${hhmm(t)}`; };
// A clock time that has already happened: today, or last night if it's just after midnight.
function pastTime(v) { const [h, m] = v.split(':').map(Number), now = Date.now(), d = new Date(); d.setHours(h, m, 0, 0); if (d > now + MIN) d.setDate(d.getDate() - 1); if (!(now - d < 12 * HR)) throw new Error('That time hasn’t come yet. Put the time you got there, or leave it as is.'); return Math.min(+d, now); }
const gotHere = () => `<label>I got here at<input type="time" name="at" value="${D.at}" required><small class="soft">Forgot to check in? Put the time you really got here.</small></label>`;
const mayFixNow = c => mayFix(c) && Date.now() - (c.outAt || c.inAt) < 7 * 24 * HR;
const lateIn = c => c.madeAt ? ` (checked in at ${when(c.madeAt)})` : '';
function fixSheet(id) { const c = S.checkins.find(c => c.id === id), m = member(c.memberId)?.name || c.name;
  openSheet(c.memberId === me ? 'Fix your times' : `Fix ${m}’s times`, `<form data-form="times" data-id="${id}"><p class="soft">${esc(c.place)}. The camp can see the old and new times in the Log.</p><label>In the woods<input type="datetime-local" name="in" value="${stamp(c.inAt)}" max="${stamp(Date.now())}" required></label>${c.outAt ? `<label>Out of the woods<input type="datetime-local" name="out" value="${stamp(c.outAt)}" max="${stamp(Date.now())}" required></label>` : `<p class="soft">Due out at ${when(c.dueAt)}. That doesn’t change here.</p>`}<p class="err"></p><button class="btn go big">Save</button><button type="button" class="btn" data-act="close">Cancel</button></form>`); }
function scoutSheet(keep) {
  if (!keep) D = { scout: true, who: me, spot: null, around: true, track: !trail.now(), due: hhmm(Math.ceil((Date.now() + 2 * HR) / (15 * MIN)) * 15 * MIN), note: '' };
  const out = active(), free = S.members.filter(m => !out.some(c => c.memberId === m.id)), dark = darkTime(); if (!free.some(m => m.id === D.who)) D.who = free[0]?.id; D.at ??= D.at0 = hhmm(Date.now());
  const radio = (v, t, sub) => `<label><input type="radio" name="place" value="${v}" ${(D.around && v === 'around') || (D.spot && v === D.spot.via) ? 'checked' : ''}><span>${t}${sub ? `<small>${sub}</small>` : ''}</span></label>`;
  openSheet('Check in to scout', `<form data-form="checkin"><p class="soft">For anything besides hunting, like scouting, filling feeders, checking cameras or working on stands.</p>
   ${free.length > 1 ? `<label>Who’s going in<select name="who">${free.map(m => `<option value="${m.id}" ${m.id === D.who ? 'selected' : ''}>${esc(m.name)}${m.id === me ? ' (you)' : ''}</option>`).join('')}</select></label>` : ''}
   <label>What are you doing (optional)<input name="note" maxlength="140" autocomplete="off" value="${esc(D.note)}" placeholder="Filling the corn feeder"></label>
   <fieldset><legend>Where</legend><div class="pick">${radio('around', 'Around our land')}${radio('gps', 'Starting from where I’m standing', D.spot?.via === 'gps' ? `Found, good to about ${Math.round(D.spot.acc * 1.09361)} yards` : '')}${radio('map', 'A spot on the map', D.spot?.via === 'map' ? 'Spot picked' : '')}</div></fieldset>
   <div id="placev">${placeVerdict()}</div>
   ${gotHere()}
   <label>Out of the woods by<input type="time" name="due" value="${D.due}" required></label>
   <div class="pair"><button type="button" class="btn" data-act="due" data-t="12:00">Noon</button><button type="button" class="btn" data-act="due" data-t="${hhmm(dark)}">After dark (${clock(dark)})</button></div>
   ${trail.now() ? '' : `<div class="pick"><label><input type="checkbox" name="track" ${D.track ? 'checked' : ''}><span>Record my trail<small>Stays on this phone. Nobody else can see it.</small></span></label></div>`}
   <p class="err"></p><button class="btn go big">Check in</button><button type="button" class="btn" data-act="close">Cancel</button></form>`);
}
function checkinSheet(keep) {
  if (keep && D?.scout) return scoutSheet(true);
  if (!keep) { const now = Date.now(), noon = new Date().setHours(12, 0, 0, 0), dark = darkTime();
    const mine = booked().find(r => r.memberId === me && !r.first && r.from < now + 2 * HR);
    D = { who: me, spot: null, stand: mine?.stand.id || null, due: mine ? hhmm(mine.to) : hhmm(now < noon - HR ? noon : now < dark - 30 * MIN ? dark : now + 3 * HR), note: '' }; }
  const out = active(), dark = darkTime();
  const free = S.members.filter(m => !out.some(c => c.memberId === m.id)); if (!free.some(m => m.id === D.who)) D.who = free[0]?.id;
  const radio = (v, t, sub) => `<label><input type="radio" name="place" value="${v}" ${D.stand === v || (D.spot && v === D.spot.via) ? 'checked' : ''}><span>${t}${sub ? `<small>${sub}</small>` : ''}</span></label>`;
  const v = placeVerdict(); D.at ??= D.at0 = hhmm(Date.now());
  openSheet('Check in to hunt', `<form data-form="checkin">
   ${free.length > 1 ? `<label>Who’s going in<select name="who">${free.map(m => `<option value="${m.id}" ${m.id === D.who ? 'selected' : ''}>${esc(m.name)}${m.id === me ? ' (you)' : ''}</option>`).join('')}</select></label>` : ''}
   <fieldset><legend>Where</legend><div class="pick">${S.stands.filter(s => groupOf(s) === 'stand').map(s => { const c = out.filter(c => c.standId === s.id); return radio(s.id, `<span class="inl">${badge(s.type)}${esc(s.name)}</span>`, [c.length ? `${esc(c.map(c => member(c.memberId)?.name || c.name).join(', '))} is there now` : '', (r => r ? `Reserved for ${r.memberId === D.who ? (r.memberId === me ? 'you' : esc(whoIs(r))) : esc(whoIs(r))}, ${dayOf(r.from) === 'Today' ? '' : dayOf(r.from) + ' '}${hours(r)}` : '')(booked().find(r => r.stand.id === s.id && !r.first && r.from < Date.now() + 12 * HR))].filter(Boolean).join('<br>')); }).join('')}
   ${radio('gps', 'Where I’m standing now', D.spot?.via === 'gps' ? `Found, good to about ${Math.round(D.spot.acc * 1.09361)} yards` : '')}${radio('map', 'A spot on the map', D.spot?.via === 'map' ? 'Spot picked' : '')}</div></fieldset>
   <div id="placev">${v}</div>
   ${gotHere()}
   <label>Out of the woods by<input type="time" name="due" value="${D.due}" required></label>
   <div class="pair"><button type="button" class="btn" data-act="due" data-t="12:00">Noon</button><button type="button" class="btn" data-act="due" data-t="${hhmm(dark)}">After dark (${clock(dark)})</button></div>
   <label>Note (optional)<input name="note" maxlength="140" value="${esc(D.note)}" placeholder="Parked at the north gate"></label>
   <p class="err"></p><button class="btn go big">Check in</button><button type="button" class="btn" data-act="close">Cancel</button></form>`);
}
function place() { if (D.stand) { const s = S.stands.find(s => s.id === D.stand); return s && { lat: s.lat, lng: s.lng, acc: s.acc || 0, name: s.name, standId: s.id }; } if (D.around) return { lat: null, lng: null, acc: 0, name: 'around our land', standId: null }; return D.spot && { ...D.spot, name: D.spot.via === 'gps' ? 'Spot from GPS' : 'Spot on the map', standId: null }; }
function placeVerdict() { const p = place(); if (!p || p.lat == null) return ''; const v = verdict(p, 'That’s'); return `<p class="verdict ${v.state}">${v.title}<br><span style="font-weight:400">${v.text}</span></p>`; }
function keepForm() { const f = sheet.querySelector('[data-form=checkin]'); if (f) { D.who = f.who?.value || D.who; D.due = f.due.value; D.note = f.note.value; if (f.at?.value) D.at = f.at.value; if (f.track) D.track = f.track.checked; } }
sheet.addEventListener('change', async e => {
  if (e.target.name !== 'place') return; keepForm(); const v = e.target.value; D.stand = D.spot = null; D.around = v === 'around'; if (D.around) { $('#placev').innerHTML = ''; return; }
  if (v === 'map') { closeSheet(); S.mode = 'checkin'; if (innerWidth < 900) setTab('map'); else drawMapUi(); map.getZoom() < 13 && fit(campBounds()); return; }
  if (v === 'gps') { $('#placev').innerHTML = '<p class="verdict">Finding where you are</p>'; const mark = $('#placev');
    try { const p = await locate(); if ($('#placev') !== mark || sheet.querySelector('[name=place]:checked')?.value !== 'gps') return; keepForm(); D.spot = { ...p, via: 'gps' }; checkinSheet(true); }
    catch (err) { if ($('#placev') === mark) mark.innerHTML = `<p class="err">${esc(err.message)}</p>`; } return; }
  D.stand = v; $('#placev').innerHTML = placeVerdict();
});
function doCheckin(p, v) {
  const m = member(D.who), id = rand(16), now = Date.now(), inAt = D.at && D.at !== D.at0 ? pastTime(D.at) : now, late = now - inAt > 5 * MIN, u = store.uid();
  if (late) note(`checked in ${m.id === me ? '' : m.name + ' '}late: got there at ${clock(inAt)}, checked in at ${clock(now)}`);
  put('checkins', id, { ...(D.scout ? { kind: 'scout' } : {}), memberId: m.id, name: m.name, place: D.scout ? `Scouting, ${p.name[0].toLowerCase()}${p.name.slice(1).replace('gPS', 'GPS')}` : p.name, standId: p.standId, lat: p.lat, lng: p.lng, acc: Math.round(p.acc || 0), land: v.state, inAt, ...(late ? { madeAt: now } : {}), ...(u ? { uid: u } : {}), dueAt: dueFrom(D.due), note: D.note.trim(), outAt: null, by: me || null });
  const track = D.scout && D.track && !trail.now() && m.id === me; closeSheet(); setTab('board'); told(`${m.name} is checked in`); if (track) startTrail();
}
function checkOut(memberId) { S.checkins.filter(c => c.memberId === memberId && !c.outAt).forEach(c => patch('checkins', c.id, { outAt: Date.now(), outBy: me || null })); if (memberId === me && trail.now()) stopTrail(); told('Checked out'); }
// Says it's done only once it has really gone out. A phone can show a bar and still not get through.
function told(text) { if (!store.shared) return toast(text); const t = Date.now(), look = () => !S.checkins.some(c => c.pending) ? toast(text) : Date.now() - t < 4000 && navigator.onLine ? setTimeout(look, 300) : toast(`${text} on this phone, but it hasn’t sent yet. It goes out when you have signal and the app is open.`); setTimeout(look, 150); }

/* ---------- stands, people, offline ---------- */
const typePicker = (cur, act) => `<div class="types" role="group" aria-label="What to place">${Object.entries(TYPES).map(([k, t]) => `<button type="button" data-act="${act}" data-t="${k}" data-g="${groupOf({ type: k })}" aria-pressed="${k === cur}" aria-label="${t.label}">${t.icon}<span>${t.short}</span></button>`).join('')}</div>`;
function standSheet(id) { const s = S.stands.find(s => s.id === id), v = verdict(s, 'It’s'); S.editType = s.type || null; map.setView([s.lat, s.lng], Math.max(15, map.getZoom()));
  openSheet(s.name, `<form data-form="stand" data-id="${id}"><p class="verdict ${v.state}">${v.title}<br><span style="font-weight:400">${v.text}</span></p>${field('Name', 'name', `value="${esc(s.name)}" maxlength="40" required`)}<div><p style="font-weight:600;margin-bottom:6px">What is it?</p>${typePicker(s.type, 'etype')}</div><button class="btn go big">Save changes</button>${groupOf(s) === 'stand' ? `${booked().some(r => r.stand.id === id) ? `<div>${bookedList(booked().filter(r => r.stand.id === id))}</div>` : ''}<button type="button" class="btn main" data-act="book" data-id="${id}">Reserve this stand</button>` : ''}<button type="button" class="btn" data-act="movestand" data-id="${id}">Move it on the map</button><a class="btn" target="_blank" rel="noopener" href="https://maps.google.com/?q=${s.lat},${s.lng}">Open in Google Maps</a><a class="btn" target="_blank" rel="noopener" href="${earthUrl(s.lat, s.lng, 500)}">Open in Google Earth</a><button type="button" class="btn bad" data-act="dropstand" data-id="${id}">Remove this ${wordFor(s)}</button><button type="button" class="btn" data-act="close">Close</button></form>`); }

/* ---------- placing stands: drop as many as you like, then save them all ---------- */
let P = [], sel = -1, kindOf = 'elevated'; // P: stands dropped but not saved. Kept on the phone in case the app closes.
function drafts() { if (S.moving) return []; if (!P.length) { try { const d = JSON.parse(ls.get('drafts-' + campId) || 'null'); if (d?.camp === campId) P = d.list; } catch {} } return P; }
const keep = () => { if (!S.moving) ls.set('drafts-' + campId, P.length ? JSON.stringify({ camp: campId, list: P }) : null); };
const names = () => [...S.stands, ...P].map(s => s.name || '');
function toMap(then) { if (innerWidth < 900) setTab('map'); else { draw(); drawMapUi(); } setTimeout(() => { map.invalidateSize(); then?.(); }, 50); }
function startPlacing() { S.moving = null; drafts(); sel = P.length - 1; S.mode = 'stand'; drawMap(); drawDrafts(); toMap(() => { if (map.getZoom() < 13) fit(campBounds()); }); }
function startMoving(id) { const s = S.stands.find(s => s.id === id); if (drafts().length) return toast('Save the ones you’re placing first.'); S.moving = id; P = [{ ...s }]; sel = 0; S.mode = 'stand'; closeSheet(); drawMap(); drawDrafts(); toMap(() => map.setView([s.lat, s.lng], Math.max(16, map.getZoom()))); }
function endPlacing() { S.mode = S.moving = null; P = []; sel = -1; ls.set('drafts-' + campId, null); gDraft.clearLayers(); drawMap(); setTab('stands'); }
function dropPin(ll, acc = 0) {
  if (S.moving) Object.assign(P[0], { lat: ll.lat, lng: ll.lng, acc });
  else { P.push({ id: rand(12), lat: ll.lat, lng: ll.lng, acc, type: kindOf, name: autoName(kindOf, names()), auto: true }); sel = P.length - 1; }
  keep(); drawDrafts(); drawPlacing();
}
function tapDrop(ll) { if (map.getZoom() < 13) { map.setView(ll, 15); return toast('Zoomed in. Now tap the exact spot.'); } dropPin(ll); }
function drawDrafts() {
  gDraft.clearLayers();
  P.forEach((s, i) => { const m = L.marker([s.lat, s.lng], { draggable: true, autoPan: true, title: s.name, zIndexOffset: i === sel ? 2000 : 1000, icon: standIcon(iconOf(s.type), s.name, 'draft' + (i === sel ? ' sel' : '') + ' ' + groupOf(s)) }).addTo(gDraft);
    m.on('click', () => { sel = i; drawDrafts(); drawPlacing(); });
    m.on('dragend', () => { const p = m.getLatLng(); Object.assign(s, { lat: p.lat, lng: p.lng, acc: 0 }); sel = i; keep(); drawDrafts(); drawPlacing(); }); });
}
function drawPlacing() {
  const s = P[sel], v = s && verdict(s, 'That’s'), n = P.length;
  $('#mapui').innerHTML = `<div id="where" class="${v ? v.state : ''}" role="status">${v ? `<b>${v.title}</b>${v.state === 'none' ? 'Tap to add another, or drag one to adjust it.' : v.text}` : '<b>Pick a type, then tap the map</b>Drop as many as you need, then save.'}</div>
  <div class="placing">${s ? `<label class="nm"><span>Name</span><input id="dname" maxlength="40" autocomplete="off" value="${esc(s.name)}"></label>` : ''}${typePicker(s ? s.type : kindOf, 'dtype')}
   <div class="pair"><button class="btn" data-act="dgps">Drop at my location</button>${s && !S.moving ? '<button class="btn bad" data-act="ddel">Remove</button>' : ''}</div>
   <div class="saverow"><button class="btn" data-act="dcancel">Cancel</button><button class="btn go big" data-act="dsave" ${n ? '' : 'disabled'}>${S.moving ? `Save this ${wordFor(s)}` : n ? `Save ${tally(P)}` : 'Save'}</button></div></div>`;
}
document.addEventListener('input', e => { if (e.target.id !== 'dname' || !P[sel]) return; P[sel].name = e.target.value; P[sel].auto = false; keep(); });
document.addEventListener('change', e => { if (e.target.id === 'dname') drawDrafts(); });
function noteEdit(was, now) {
  if (was.name !== now.name) note(`renamed ${called(was)} to “${now.name}”`);
  if ((was.type || null) !== (now.type || null)) note(`changed “${now.name}” from ${labelOf(was.type).toLowerCase()} to ${labelOf(now.type).toLowerCase()}`);
}
function savePlaced() {
  const said = tally(P), one = P[0], moving = S.moving;
  const from = moving && S.stands.find(x => x.id === moving);
  P.forEach((s, i) => { const name = s.name.trim() || (TYPES[s.type] ? autoName(s.type, names()) : 'Stand'); s.name = name;
    const d = { name, type: s.type || null, lat: s.lat, lng: s.lng, acc: Math.round(s.acc || 0) }; moving ? patch('stands', s.id, d) : put('stands', s.id, d);
    if (!moving) note(`added ${called(d)}`);
    else if (from) { const yd = Math.round(map.distance([from.lat, from.lng], [d.lat, d.lng]) * 1.09361); if (yd) note(`moved ${called(from)} about ${yd.toLocaleString()} yard${yd === 1 ? '' : 's'}`); noteEdit(from, d); } });
  endPlacing(); toast(moving ? `${one.name} saved` : `Saved ${said}`);
}
function leavePlacing(tab) {
  const go = () => { endPlacing(); setTab(tab); };
  if (S.moving || !P.length) return go();
  openSheet(`Save ${tally(P)}?`, `<div class="stack"><button class="btn go big" data-act="yes">Save</button><button class="btn" data-act="close">Keep placing</button><button class="btn bad" data-act="no">Don’t save</button></div>`);
  acts.yes = () => { closeSheet(); savePlaced(); setTab(tab); }; acts.no = () => { closeSheet(); go(); };
}
function personSheet(id) { const m = member(id);
  if (m && !mineToUse(m) && !isAdmin()) return openSheet(m.name, `<div class="stack"><p>${esc(m.name)} has a login, so only ${esc(m.name)} or a camp admin can change this.</p><button class="btn main" data-act="close">OK</button></div>`);
  openSheet(m ? m.name : 'Add someone', `<form data-form="person" data-id="${id || ''}">${m ? '' : '<p>For kids or anyone without the app. You can check them in and out from your phone.</p>'}${field('Name', 'name', `value="${esc(m?.name)}" maxlength="40" required`)}${field('Mobile number (optional)', 'phone', `type="tel" value="${esc(m?.phone)}" maxlength="20"`)}<button class="btn main big">Save</button>${m && id !== me ? `<button type="button" class="btn bad" data-act="dropperson" data-id="${id}">Remove from the board</button>` : ''}${m && m.owner && !mineToUse(m) ? `<button type="button" class="btn" data-act="release" data-id="${id}">Take the login off this name</button>` : ''}${m && id !== me && isAdmin() && !isAdminName(m) ? `<button type="button" class="btn bad" data-act="block" data-id="${id}">Block from this camp</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button></form>`); }
function textBody(c) { return `${c.name} checked in${c.kind === 'scout' ? '' : ' to hunt'}: ${c.place}. Out by ${when(c.dueAt)}.${c.lat == null ? '' : ` https://maps.google.com/?q=${c.lat.toFixed(5)},${c.lng.toFixed(5)}`}${c.note ? ' ' + c.note : ''}`; }
async function saveOffline() {
  const b = pad(campBounds(), .75), keepKind = kind === 'topo' ? 'topo' : 'photo'; let urls = [], top = 17; const vecs = new Map(); // OpenStreetMap doesn't allow saving areas.
  const build = t => [12, 13, 14, 15, 16].filter(z => z <= t).flatMap(z => tilesIn(b, z).map(a => baseTile(keepKind, ...a))).concat(keepKind === 'photo' && t >= 17 ? tilesIn(b, 17).map(a => sharpTile(...a)) : []).concat([13, 14, 15, 16, 17].filter(z => z <= t).flatMap(z => tilesIn(b, z).flatMap(a => lineParts(...a)).flatMap(p => p.img || p.vec.map(v => (vecs.set(v.url, v), v.url)))));
  while ((urls = [...new Set(build(top))]).length > 2500 && top > 13) top--;
  if (urls.length > 2500) return toast('Your land is spread over too wide an area to save at once.');
  let stop = false, done = 0, bad = 0;
  openSheet('Saving the map', `<div class="stack"><p id="prog" role="status">Starting</p><progress id="bar" max="${urls.length}" value="0" style="width:100%"></progress><p class="soft">Keep this screen open. The map servers can be slow, so this can take several minutes.</p><button class="btn" data-act="stopsave">Stop</button></div>`);
  acts.stopsave = () => { stop = true; closeSheet(); }; const onClose = () => stop = true; sheet.addEventListener('close', onClose, { once: true });
  try { await navigator.storage?.persist?.(); } catch {}
  let cache; try { cache = await caches.open('tiles-saved'); } catch { return openSheet('Can’t save here', '<p>This browser won’t store maps. Open the app from your home screen and try again.</p>'); }
  const work = [...urls], keepVec = async u => { const hit = await cache.match(u); if (hit) return hit; const r = await fetch(u, { signal: AbortSignal.timeout(45000) }); if (!r.ok || (await r.clone().json()).error) throw 0; await cache.put(u, r.clone()); return r; },
    one = async u => { if (vecs.has(u)) return vecBlock(vecs.get(u), keepVec); if (await cache.match(u)) return; const r = await fetch(u, { signal: AbortSignal.timeout(45000) }); if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/')) throw 0; await cache.put(u, r); };
  await Promise.all([1, 2, 3, 4].map(async () => { while (work.length && !stop) { const u = work.shift(); try { await one(u); } catch { try { await one(u); } catch { bad++; } } done++; const p = $('#prog'); if (p && !stop) { p.textContent = `${done} of ${urls.length} pieces`; $('#bar').value = done; } } }));
  sheet.removeEventListener('close', onClose);
  if (stop) return toast('Stopped. What’s saved so far is kept.');
  if (!bad) ls.set('offline-' + campId, JSON.stringify({ at: Date.now() })); draw();
  openSheet(bad ? 'Some of the map is missing' : 'Map saved', `<div class="stack"><p>${bad ? `${bad} of ${urls.length} pieces didn’t download. Run it again to fill the gaps.` : `Property lines and the ${keepKind === 'topo' ? 'topo map' : 'aerial photos'} around your land now work on this phone without signal.`}</p>${bad ? '<button class="btn main" data-act="save">Try again</button>' : ''}<button class="btn" data-act="close">Close</button></div>`);
}
function findSheet() { openSheet('Find land by owner', `<form data-form="find"><p>Search the way the name appears on the tax bill, usually last name first. For a hunting club or company, use its name.</p><label>County<select name="fips" required><option value="">Choose a county</option>${[['Mississippi', COUNTIES], ['Alabama', ALABAMA.filter(c => c.own).map(c => ({ fips: c.fips, name: c.name + ', AL' }))]].map(([st, l]) => `<optgroup label="${st}">${l.map(c => `<option value="${c.fips}" ${ls.get('fips') === c.fips ? 'selected' : ''}>${c.name}</option>`).join('')}</optgroup>`).join('')}</select><small class="soft">Alabama counties that don’t share owner names aren’t listed. Find that land on the map instead.</small></label>${field('Owner name', 'name', 'required minlength="3" autocomplete="off"')}<p class="err"></p><button class="btn main big">Search</button><button type="button" class="btn" data-act="close">Close</button></form><div id="hits" style="margin-top:16px"></div>`); }

/* ---------- actions ---------- */
const acts = {
  close: closeSheet, in: () => { if (!S.members.length || !member(me)) return whoSheet(); checkinSheet(); },
  out: () => checkOut(me),
  outfor: d => { const c = S.checkins.find(c => c.id === d.id); ask(`Check out ${c.name}?`, `Only do this if you know ${c.name} is out of the woods.`, `Yes, ${c.name} is out`, () => checkOut(c.memberId)); },
  extend: d => { const c = S.checkins.find(c => c.id === d.id); patch('checkins', c.id, { dueAt: Math.max(c.dueAt, Date.now()) + HR, movedBy: me || null }); toast('Added an hour'); },
  textit: d => { location.href = 'sms:?&body=' + encodeURIComponent(textBody(S.checkins.find(c => c.id === d.id))); },
  show: d => { setTab(innerWidth < 900 ? 'map' : S.tab); setTimeout(() => map.setView([+d.lat, +d.lng], 16), 50); },
  due: d => { sheet.querySelector('[name=due]').value = d.t; },
  iam: d => { setMe(d.id); claimName(); refreshAlerts(); closeSheet(); draw(); },
  gps: async () => { if (!S.mode) return toggleGps(); try { const p = await locate(); map.setView([p.lat, p.lng], 17); } catch (e) { toast(e.message); } },
  base: d => { if (d.t === kind) return; map.removeLayer(bases[kind]); kind = d.t; ls.set('base', kind); bases[kind].addTo(map); inkLines(); drawMapUi(); if (kind === 'street' && !navigator.onLine) toast('The street map needs signal. Aerial and Topo work where you’ve saved them.'); },
  public: () => { pubOn = !pubOn; ls.set('public', pubOn ? 1 : 0); if (pubOn) showPub(); else pub.hide(); drawMapUi(); },
  wind: () => { S.wind = S.wind == null ? 0 : null; if (S.wind != null) loadWx(); drawMapUi(); drawWind(); },
  windmap: () => { S.wind = 0; toMap(() => { if (S.stands.length || S.land.length) fit(campBounds()); drawMapUi(); drawWind(); }); }, wxload: () => loadWx(true),
  earth: () => { const c = map.getCenter(); window.open(earthUrl(c.lat, c.lng, Math.min(4e5, 156543 * Math.cos(c.lat * Math.PI / 180) / 2 ** map.getZoom() * map.getSize().y * 1.6)), '_blank', 'noopener'); }, kml: saveKml,
  scout: () => { if (!S.members.length || !member(me)) return whoSheet(); scoutSheet(); },
  noready: () => { ls.set('noready-' + campId, 1); draw(); toast('You can save it any time on the Camp tab.'); },
  trail: trailSheet, trailstart: () => { closeSheet(); startTrail(); }, trailstop: stopTrail, mark: markSpot, pocket: () => { pocket(true); $('#pocket').focus(); },
  spot: d => spotSheet(d.id), spottype: d => { S.spotType = d.t; sheet.querySelectorAll('.kinds button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === d.t)); },
  showspot: d => { const s = trail.spots.find(s => s.id === d.id); closeSheet(); toMap(() => map.setView([s.lat, s.lng], 17)); },
  dropspot: d => ask('Delete this spot?', 'It’s only on this phone, so it can’t be brought back.', 'Delete it', () => trail.dropSpot(d.id), true),
  spotstand: d => { const s = trail.spots.find(s => s.id === d.id); closeSheet(); startPlacing(); setTimeout(() => { map.setView([s.lat, s.lng], 17); dropPin({ lat: s.lat, lng: s.lng }, s.acc); }, 120); },
  walk: d => { closeSheet(); toMap(() => trail.show(d.id)); }, hidewalk: () => { trail.show(null); closeSheet(); },
  dropwalk: d => ask('Delete this trail?', 'It’s only on this phone, so it can’t be brought back.', 'Delete it', () => { trail.dropWalk(d.id); trailSheet(); }, true),
  login: d => { if (!navigator.onLine) return toast('Logins need signal. Try again when you’re connected.'); loginSheet(d.t, sheet.querySelector('[data-form=login] [name=email]')?.value || ''); },
  nologin: () => { ls.set('nologin', Date.now()); draw(); },
  forgot: async () => { const f = sheet.querySelector('[data-form=login]'), email = f.email.value.trim(); if (!email) return f.querySelector('.err').textContent = 'Type your email first.'; try { await store.forgot(email); openSheet('Check your email', `<div class="stack"><p>If ${esc(email)} has a login, a link to reset the password is on its way. It can land in junk mail. Pick a new password there, then come back here and sign in.</p><button class="btn main" data-act="login" data-t="in">Sign in</button><button class="btn" data-act="close">Close</button></div>`); } catch (e) { console.warn(e); f.querySelector('.err').textContent = loginProblem(e) || 'That didn’t work. Try again when you have signal.'; } },
  newpass: () => { const { email } = store.account(); ask('Change your password?', `We’ll send a link to ${email}. It can land in junk mail.`, 'Send the link', async () => { try { await store.forgot(email); toast('Sent. Check your email.'); } catch (e) { console.warn(e); toast(loginProblem(e) || 'That didn’t send. Try again when you have signal.'); } }); },
  signout: () => { if (waiting()) return toast('Some changes haven’t been sent yet. Get signal first, then sign out.'); ask('Sign out on this phone?', 'Your name stays protected. You’ll need your email and password to use it here again.', 'Sign out', async () => { try { if (alertsOn && alertPrefs()) await alerts.turnOff(campId).catch(() => {}); ls.set('alerts-' + campId, null); await store.signOut(); camps.forEach(c => c.me = null); saveCamps(); ls.set('me', null); location.reload(); } catch (e) { toast('That didn’t work. Try again.'); } }); },
  release: d => { const m = member(d.id); ask(`Take the login off ${m.name}?`, `Do this only if ${m.name} lost their login and can’t reset the password. Anyone in camp can use the name until a new login takes it.`, 'Take it off', () => { patch('members', m.id, { owner: '', phones: {} }); if (m.owner in admins()) store.admin(campId, m.owner, false); note(`took the login off ${m.name}`); }, true); },
  fix: d => fixSheet(d.id),
  block: d => { const m = member(d.id), ids = phonesFor(m).filter(u => !(u in admins()) && u !== store.uid());
    if (!ready()) return; if (active().some(c => c.memberId === m.id)) return openSheet(`${m.name} is in the woods`, `<div class="stack"><p>Make sure ${esc(m.name)} is out and safe, and check them out. Then you can block them.</p><button class="btn main" data-act="close">OK</button></div>`);
    if (!ids.length) return openSheet('No phone to block', `<div class="stack"><p>No phone we know of has used the name ${esc(m.name)}. You can remove the name instead, and require an OK for new people under “Who can join”.</p><button class="btn main" data-act="close">OK</button></div>`);
    ask(`Block ${m.name}?`, `${m.name} loses this camp the next time their phone has signal. Their name comes off the board and their reservations are canceled. Past check-ins stay in the Log.${S.camp.crew ? '' : ' From now on, new people and new phones need an admin’s OK, so they can’t come back as someone else.' + strangers(m)}`, `Block ${m.name}`, () => working(() => blockThem(ids, m.name, m), `${m.name} is blocked`), true); },
  blockask: d => { const q = S.requests.find(q => q.id === d.id); ask(`Block ${q.name}?`, 'That phone or login can’t ask again.', 'Block', () => working(() => blockThem([q.id], q.name), `${q.name} is blocked`), true); },
  letin: d => { const q = S.requests.find(q => q.id === d.id); working(async () => { if (S.camp.crew) await store.setCamp(campId, [[['crew', q.id], Date.now()]]); store.remove(campId, 'requests', q.id); note(`let ${q.name} into the camp`); }, `${q.name} is in`); },
  notin: d => { const q = S.requests.find(q => q.id === d.id); store.remove(campId, 'requests', q.id); toast(`${q.name} wasn’t let in`); },
  unblock: d => ask(`Unblock ${d.n}?`, `${d.n} can use the code again${S.camp.crew ? ', but still needs your OK to get in' : ''}.`, 'Unblock', () => working(async () => { await store.setCamp(campId, Object.entries(S.camp.blocked || {}).filter(([, b]) => b.name === d.n).map(([u]) => [['blocked', u], null])); note(`unblocked ${d.n}`); }, `${d.n} is unblocked`)),
  lockup: () => ready() && ask('Require an OK for new people?', 'Everyone already on the board keeps their access. New people and new phones have to ask, and an admin lets them in.' + strangers(), 'Require an OK', () => working(async () => { await store.setCamp(campId, [[['crew'], await crewNow()]]); note('turned on approval for new people'); }, 'New people need an OK now')),
  openup: () => ask('Let anyone with the code join?', Object.keys(S.camp.blocked || {}).length ? 'Someone you blocked could come back with a new phone or login.' : 'Nobody will have to ask first.', 'Let anyone join', () => working(async () => { await store.setCamp(campId, [[['crew'], null]]); S.requests.forEach(q => store.remove(campId, 'requests', q.id)); note('turned off approval for new people'); }, 'Anyone with the code can join'), true),
  notjoining: () => { store.keepCamp(campId, null); forget(campId); location.reload(); },
  logkind: d => { S.logKind = d.t; draw(); }, adminsheet: adminSheet,
  claim: () => { if (!member(me)) return whoSheet(); ask('Do you run this camp?', 'You’ll be its first admin. Do this only if you’re the one in charge, because after this only an admin can choose the others.', 'Yes, make me the admin', () => { if (Object.keys(admins()).length) return toast('Someone already claimed it.'); store.admin(campId, store.uid(), true); note('became the camp’s first admin'); toast('You’re the admin of this camp'); }); },
  mkadmin: d => { const m = member(d.id); ask(`Make ${m.name} an admin?`, `${m.name} will be able to block people, cancel anyone’s reservation, fix anyone’s times and choose admins.`, 'Make admin', () => { idsOf(m).forEach(u => u in admins() || store.admin(campId, u, true)); note(`made ${m.name} an admin`); toast(`${m.name} is an admin`); }); },
  rmadmin: d => { const m = member(d.id); ask(`Remove ${m.name} as an admin?`, 'They stay in the camp and keep everything else.', 'Remove as admin', () => { idsOf(m).forEach(u => u in admins() && store.admin(campId, u, false)); note(`removed ${m.name} as an admin`); }, true); },
  idea: ideaSheet, book: d => bookSheet(d.id),
  slot: d => { const f = sheet.querySelector('[data-form=book]'); if (!f.day.value) return; [f.from.value, f.to.value] = slot(f.day.value, d.s); avail(); },
  unbook: d => { const r = booked().find(r => r.id === d.id); if (!r) return; if (!mayCancel(r)) return toast(`Only the person who made this reservation, or an admin, can cancel it.`); const yours = r.memberId === me || r.by === me; ask('Cancel this reservation?', `${whoIs(r)}, ${r.stand.name}, ${dayOf(r.from)}, ${hours(r)}.${yours ? '' : ` Check with ${whoIs(r)} first.`}`, 'Yes, cancel it', () => { setBook(r.stand.id, r.id, null); note(`canceled ${r.memberId === me ? 'their own' : whoIs(r) + '’s'} reservation for “${r.stand.name}”, ${logDay(r.from)}, ${hours(r)}${yours ? '' : ', as an admin'}`); toast('Reservation canceled'); }, true); sheet.querySelector('.stack > .btn:last-child').textContent = 'Keep it'; },
  alerton: () => { if (!member(me)) return whoSheet(); const p = { in: true, out: true, late: true, book: true }, id = campId; alertWork('Turning on', async () => { await alerts.turnOn(id, me, p, store.token); keepPrefs(p); }, 'Alerts are on. Send a test to be sure.'); },
  alertoff: () => { const id = campId; alertWork('Turning off', async () => { await alerts.turnOff(id); keepPrefs(null); ls.set('alertmark-' + id, null); }, 'Alerts are off for this camp'); },
  alerttest: () => { const id = campId; alertWork('Sending', () => alerts.test(id), 'Test sent. It should show up in a few seconds.'); },
  fitland: () => fit(campBounds()), gomap: () => { setTab('map'); if (S.land.length) setTimeout(() => fit(campBounds()), 50); },
  usespot: () => { const c = map.getCenter(); S.mode = null; drawMapUi(); D.spot = { lat: c.lat, lng: c.lng, acc: 0, via: 'map' }; checkinSheet(true); },
  cancelspot: () => { const m = S.mode; S.mode = null; drawMapUi(); if (m === 'checkin') checkinSheet(true); },
  place: startPlacing, movestand: d => startMoving(d.id), dsave: savePlaced, dcancel: () => leavePlacing('stands'),
  dtype: d => { kindOf = d.t; const s = P[sel]; if (s) { s.type = d.t; if (s.auto) { s.name = ''; s.name = autoName(d.t, names()); } keep(); drawDrafts(); } drawPlacing(); },
  ddel: () => { P.splice(sel, 1); sel = P.length - 1; keep(); drawDrafts(); drawPlacing(); },
  dgps: async (d, b) => { b.disabled = true; b.textContent = 'Finding you'; try { const p = await locate(); if (S.mode !== 'stand') return; dropPin(p, p.acc); map.setView([p.lat, p.lng], Math.max(17, map.getZoom())); } catch (e) { toast(e.message); if (S.mode === 'stand') drawPlacing(); } },
  etype: d => { S.editType = d.t; sheet.querySelectorAll('.types button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === d.t)); },
  stand: d => standSheet(d.id), dropstand: d => {
    const s = S.stands.find(s => s.id === d.id), up = booked().filter(r => r.stand.id === d.id), kept = up.filter(r => !mayCancel(r));
    if (kept.length) return openSheet(`${s.name} is reserved`, `<div class="stack"><p>${esc([...new Set(kept.map(whoIs))].join(' and '))} ${kept.length > 1 ? 'have reservations' : `has it ${dayOf(kept[0].from) === 'Today' ? 'today' : dayOf(kept[0].from)}, ${hours(kept[0])}`}. Removing the ${wordFor(s)} would cancel ${kept.length > 1 ? 'them' : 'that'}, so ask them or an admin first.</p><button class="btn main" data-act="close">OK</button></div>`);
    ask(`Remove this ${wordFor(s)}?`, `It disappears from everyone’s map${up.length ? ', and its reservations are canceled' : ''}. The camp will see that you removed it.`, 'Remove it', () => {
      Object.keys(s.res || {}).forEach(id => store.entry(campId, 'stands', d.id, 'res', id, null)); drop('stands', d.id); up.forEach(r => bookNews(d.id, r.id, true)); note(`removed ${called(s)}${up.length ? ` and its ${up.length === 1 ? 'reservation' : up.length + ' reservations'}` : ''}`); }, true); },
  person: d => personSheet(d.id), dropperson: d => ask(`Remove ${member(d.id).name}?`, 'Their past check-ins stay in the log.', 'Remove', () => { checkOutQuiet(d.id); S.stands.forEach(s => Object.entries(s.res || {}).forEach(([id, r]) => r.memberId === d.id && mayCancel(r) && (r.to > Date.now() ? setBook(s.id, id, null) : store.entry(campId, 'stands', s.id, 'res', id, null)))); note(`removed ${member(d.id).name} from the people`); drop('members', d.id); }, true),
  addland: d => { const p = S.found[d.i]; saveLand(p); closeSheet(); toast(`Added ${p.owner} to our land`); },
  dropland: d => { const l = S.land.find(l => l.id === d.id); if (l) note(`removed ${l.owner}, ${acres(l.acres)}, from our land`); drop('land', d.id); closeSheet(); toast('Removed from our land'); },
  showland: d => { const l = S.land.find(l => l.id === d.id); setTab(innerWidth < 900 ? 'map' : S.tab); setTimeout(() => { fit(bounds(geomPoints(l.geom))); }, 50); },
  find: findSheet, save: saveOffline,
  hit: async (d, b) => { const p = S.hits[d.i]; b.disabled = true; b.textContent = 'Loading'; try { const f = await parcelById(p.layer, p.fid); if (!f) throw 0; S.found = [f]; closeSheet(); setTab(innerWidth < 900 ? 'map' : S.tab); setTimeout(() => { fit(bounds(geomPoints(f.geometry))); showParcels([f]); }, 60); } catch { b.disabled = false; b.textContent = 'Open'; toast('That one didn’t load. Try again.'); } },
  invite: async () => { const url = location.origin + location.pathname + '#join=' + campId, text = `Join ${S.camp.name} on Stand Check so we know who’s in the woods. Code: ${pretty(campId)}`;
    try { if (navigator.share) await navigator.share({ title: 'Stand Check', text, url }); else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Invite copied. Paste it into a text.'); } } catch (e) { if (e.name !== 'AbortError') toast('Couldn’t open sharing. Copy the code above instead.'); } },
  leave: () => ask(`Remove ${S.camp.name || 'this camp'} from this phone?`, `${here()?.in ? 'You’re still checked in here, so check out first if you’re out of the woods. ' : ''}You’ll need the code ${pretty(campId)} to get back in. The camp stays up for everyone else.${trail.spots.length || trail.walks.length ? ' Your private trails and spots here will be deleted.' : ''} To visit another camp, use “Your camps” instead.`, 'Remove it', () => {
    const id = campId; store.keepCamp(id, null); if (alertsOn && alertPrefs()) alerts.turnOff(id).catch(() => {}); camps = camps.filter(c => c.id !== id); saveCamps(); for (const k of ['offline-', 'seen-', 'drafts-', 'wx-', 'alerts-', 'alertmark-', 'bookq-', 'trail-', 'noready-']) ls.set(k + id, null); ls.set('camp', null); ls.set('me', null); setTimeout(() => location.reload(), 600); }, true),
  camps: () => campId && campsSheet(), another: () => anotherSheet(),
  switch: d => { if (here()?.in) ask(`You’re still checked in at ${S.camp.name}`, 'The family there will keep seeing you in the woods until you check out.', 'Switch anyway', () => openCamp(d.id)); else openCamp(d.id); },
};
const checkOutQuiet = id => S.checkins.filter(c => c.memberId === id && !c.outAt).forEach(c => patch('checkins', c.id, { outAt: Date.now(), outBy: me || null }));
document.addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) { if (S.mode === 'stand') { if (t.dataset.tab !== 'map') leavePlacing(t.dataset.tab); return; } S.mode = null; return setTab(t.dataset.tab); } const b = e.target.closest('[data-act]'); if (b && !b.disabled) acts[b.dataset.act]?.(b.dataset, b); });
const ready = () => { if (!navigator.onLine) toast('This needs signal. Try again when you’re connected.'); else if (!S.guardOk) toast('Blocking isn’t turned on yet. The new database rules have to be published first.'); return navigator.onLine && S.guardOk; };
async function working(fn, done) { try { await fn(); toast(done); } catch (e) { console.error(e); toast(e.code === 'permission-denied' ? 'The camp database refused that.' : 'That didn’t go through, so nothing changed. Try again when you have signal.'); } }
const forms = {
  async askin(f) { const name = f.name.value.trim(), phone = f.phone.value.trim(); await store.ask(campId, { name, phone, at: Date.now() }); ls.set('askname', name); ls.set('askphone', phone); ls.set('asked-' + campId, Date.now()); askScreen(); },
  async login(f) {
    const email = f.email.value.trim(), pass = f.pass.value, isNew = f.dataset.kind === 'new';
    if (waiting()) throw new Error('Some changes haven’t been sent yet. Get signal first, then try again.');
    try { if (isNew) await store.signUp(email, pass); else await store.signInTo(email, pass, handover); }
    catch (e) { throw loginProblem(e) ? new Error(loginProblem(e)) : e; }
    // The new sign-in takes hold everywhere at once if the page starts fresh.
    if (!isNew) { ls.set('nologin', null); await bringCamps(); if (!campId && camps.length) return openCamp(camps[0].id); }
    ls.set('welcome', isNew ? 'Your login is ready. Only you can use your name now.' : 'You’re signed in.'); location.reload();
  },
  times(f) {
    const c = S.checkins.find(c => c.id === f.dataset.id), now = Date.now(), at = (v, old) => old && v === stamp(old) ? old : +new Date(v);
    const inAt = at(f.in.value, c.inAt), outAt = c.outAt ? at(f.out.value, c.outAt) : null, m = member(c.memberId)?.name || c.name, whose = c.memberId === me ? 'their own' : `${m}’s`;
    if (!inAt || (c.outAt && !outAt)) throw new Error('Fill in the time.'); if (inAt > now + MIN || (outAt && outAt > now + MIN)) throw new Error('That time hasn’t come yet.'); if (outAt && outAt <= inAt) throw new Error('The time out has to be later than the time in.');
    if (inAt === c.inAt && outAt === c.outAt) return closeSheet();
    patch('checkins', c.id, { inAt, ...(outAt ? { outAt } : {}), edited: { at: now, by: me || null } });
    const t = x => `${sameDay(x, c.inAt) ? '' : logDay(x) + ', '}${clock(x)}`;
    if (inAt !== c.inAt) note(`changed ${whose} check-in on ${logDay(c.inAt)} from ${clock(c.inAt)} to ${t(inAt)}`); if (outAt !== c.outAt) note(`changed ${whose} check-out on ${logDay(c.outAt)} from ${t(c.outAt)} to ${t(outAt)}`);
    closeSheet(); told('Times fixed');
  },
  book(f) {
    const from = atTime(f.day.value, f.from.value), to = atTime(f.day.value, f.to.value), who = f.who?.value || me, st = S.stands.find(s => s.id === f.stand.value), m = member(who);
    if (!st || !m) throw new Error('That stand or person was just removed. Close this and try again.'); if (to <= from) throw new Error('The end time has to be later than the start.'); if (to <= Date.now()) throw new Error('That time has already passed.');
    const all = booked().filter(r => !r.first && r.from < to && from < r.to), taken = all.find(r => r.stand.id === st.id), other = all.find(r => r.memberId === who);
    if (taken) throw new Error(`${taken.memberId === me ? 'You already have' : whoIs(taken) + ' has'} ${st.name} then, ${hours(taken)}. Pick another stand or time.`);
    if (other) throw new Error(`${who === me ? 'You already have' : m.name + ' already has'} ${other.stand.name} reserved, ${hours(other)}. Cancel that one first.`);
    for (const [id, r] of Object.entries(st.res || {})) if (r.to < Date.now() - 7 * 864e5) store.entry(campId, 'stands', st.id, 'res', id, null); // Tidy up old ones.
    setBook(st.id, rand(12), { memberId: who, name: m.name, from, to, note: f.note.value.trim(), by: me || null, at: Date.now(), ...(store.uid() ? { uid: store.uid() } : {}) });
    note(`reserved “${st.name}”${who === me ? '' : ` for ${m.name}`}, ${logDay(from)}, ${hours({ from, to })}`);
    closeSheet(); toast(navigator.onLine ? `${st.name} is reserved for ${who === me ? 'you' : m.name}` : 'Saved on this phone. No signal, so the family can’t see it yet.'); },
  async idea(f) { if (!navigator.onLine) throw new Error('No signal right now. Your message is saved here, so come back and send it later.');
    await alerts.suggest(campId, { text: f.text.value, reply: f.reply.value.trim(), member: me, device: phoneKind(), version: VERSION }); ls.set('idea', null); closeSheet(); toast('Sent to Chris. Thank you!'); },
  async create(f) { const id = rand(12); await store.createCamp(id, { name: f.name.value.trim(), createdAt: Date.now() }); openCamp(id); },
  async join(f) { const id = f.code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (id.length !== 12 || !(await store.campExists(id))) throw new Error('No camp has that code. Check it against the invite.'); openCamp(id); },
  newme(f) { const id = rand(12); const u = store.uid(), acct = store.account(); put('members', id, { name: f.name.value.trim(), phone: f.phone.value.trim(), ...(u ? acct ? { owner: u } : { phones: { [u]: Date.now() } } : {}) }); setMe(id); if (acct) store.keepCamp(campId, S.camp.name || here()?.name || ''); store.note(campId, rand(16), { at: Date.now(), by: id, name: f.name.value.trim(), text: 'joined the camp' }); closeSheet(); draw(); },
  person(f) { const was = member(f.dataset.id), id = f.dataset.id || rand(12), d = { name: f.name.value.trim(), phone: f.phone.value.trim() };
    if (was) { patch('members', id, d); if (was.name !== d.name) note(`renamed ${was.name} to ${d.name}`); if ((was.phone || '') !== d.phone) note(`changed the phone number for ${d.name}`); } else { put('members', id, d); note(`added ${d.name} to the people`); }
    closeSheet(); },
  stand(f) { const was = S.stands.find(s => s.id === f.dataset.id); if (was) noteEdit(was, { name: f.name.value.trim(), type: S.editType || null }); patch('stands', f.dataset.id, { name: f.name.value.trim(), type: S.editType || null }); closeSheet(); toast(`${f.name.value.trim()} saved`); },
  spot(f) { const old = trail.spots.find(s => s.id === f.dataset.id) || S.newSpot, type = S.spotType || 'other';
    const ok = trail.putSpot({ ...old, type, name: f.name.value.trim() || SPOTS[type], note: f.note.value.trim() }); S.newSpot = null; closeSheet(); toast(ok ? 'Spot saved on this phone' : 'This phone is out of room, so that spot may not be kept.'); },
  checkin(f) { keepForm(); if (D.at !== D.at0) pastTime(D.at); const p = place(); if (!p) throw new Error('Pick where you’ll be.'); if (!D.who) throw new Error('Everyone is already checked in.');
    const v = p.lat == null ? { state: 'none' } : verdict(p, 'That’s'), busy = active().filter(c => p.standId && c.standId === p.standId), warn = [];
    if (busy.length) warn.push(`${busy.map(c => c.name).join(', ')} is already at ${p.name}.`);
    const hold = p.standId && heldBy(p.standId, D.who, dueFrom(D.due)); if (hold) warn.push(`${whoIs(hold)} has ${p.name} reserved ${dayOf(hold.from) === 'Today' ? 'today' : dayOf(hold.from)}, ${hours(hold)}.`);
    if (v.state === 'off') warn.push('That spot is off our land. Go only if you have the landowner’s permission.');
    if (v.state === 'unsure') warn.push('That spot is too close to the property line for the map to be sure.');
    if (warn.length) ask('Before you go', warn.join(' '), 'Check in anyway', () => doCheckin(p, v), true); else doCheckin(p, v); },
  async find(f) { ls.set('fips', f.fips.value); $('#hits').textContent = ''; const hits = S.hits = await parcelsByOwner(f.fips.value, f.name.value);
    if (!$('#hits')) return; $('#hits').innerHTML = hits.length ? `<p style="margin-bottom:8px">${hits.length > 60 ? `Largest 60 of ${hits.length}. Add a first name to narrow it.` : `${hits.length} found, largest first`}</p><ul class="rows">${hits.slice(0, 60).map((p, i) => `<li><div><b>${esc(p.owner)}</b><small>${acres(p.acres)}${p.str ? `, ${esc(p.str)}` : ''}${S.land.some(l => l.id === p.id) ? '. Already ours' : ''}</small></div><button class="btn" data-act="hit" data-i="${i}">Open</button></li>`).join('')}</ul>` : '<p class="empty">No owner by that name in this county. Try just the last name.</p>'; }
};
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, b = f.querySelector('button:not([type=button])'), err = f.querySelector('.err'), t = b.textContent; if (err) err.textContent = ''; b.disabled = true;
  if (['find', 'join', 'create', 'idea', 'login', 'askin'].includes(f.dataset.form)) b.textContent = { find: 'Searching', idea: 'Sending' }[f.dataset.form] || 'One moment';
  try { await forms[f.dataset.form](f); } catch (x) { console.error(x);
    const m = x.name === 'TimeoutError' ? 'The parcel server took too long. Try again.' : ['unavailable', 'auth/network-request-failed'].includes(x.code) || x.name === 'TypeError' ? 'This step needs signal. Try again when you’re connected.' : x.code === 'permission-denied' ? 'The camp database refused that. Try again, or ask an admin.' : /^auth\//.test(x.code) ? 'Couldn’t sign in to the database. Check that Anonymous sign-in is turned on.' : x.message || 'That didn’t work. Try again.'; if (err) err.textContent = m; else toast(m); }
  b.disabled = false; b.textContent = t;
});
addEventListener('online', draw); addEventListener('offline', draw);
let w = innerWidth >= 900; addEventListener('resize', () => { if (w !== innerWidth >= 900) { w = !w; draw(); } map.invalidateSize(); });
setTimeout(refreshAlerts, 4000);
navigator.serviceWorker?.addEventListener('message', e => { const c = e.data?.camp; if (!c) return; if (c !== campId && camps.some(x => x.id === c)) openCamp(c); else setTab(['board', 'stands'].includes(e.data.tab) ? e.data.tab : 'board'); });
setInterval(() => { if (trail.now()) { trail.keep(); if (!S.mode) drawMapUi(); } reportChanges(); reportBooks();  if (S.tab === 'board' || S.tab === 'stands' || S.tab === 'weather') draw(); }, 30000);
if ('serviceWorker' in navigator) {
  const had = navigator.serviceWorker.controller, opened = Date.now(); let once = false;
  // The app opens from the phone's own copy, so a weak signal can't hold it up. A newer version is fetched in the background.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had || once) return; once = true; if (Date.now() - opened < 20000 && !sheet.open && !S.mode && !trail.now()) location.reload(); else toast('Stand Check was updated. You’ll see the changes next time you open it.'); });
  navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => document.hidden || r?.update().catch(() => {}))).catch(e => console.warn(e));
}
drawMapUi();
let userKey = null; store.onUser(u => { const k = u ? u.uid + u.isAnonymous : ''; if (k === userKey) return; userKey = k; if (campId) { gate(); if (!campId || S.gate) return; watchAsks(); if (S.fresh) claimName(); draw(); } else if (store.account()) startScreen(); if (store.account()) bringCamps().then(n => n && (campId ? draw() : startScreen())); });
if (ls.get('welcome')) { const t = ls.get('welcome'); ls.set('welcome', null); setTimeout(() => toast(t), 400); }
const invited = (location.hash.match(/join=([\w-]+)/) || [])[1]?.toUpperCase().replace(/[^A-Z0-9]/g, '');
if (invited && invited !== campId && camps.some(c => c.id === invited)) openCamp(invited); // An invite to a camp already on this phone.
else if (campId) { setCamp(campId); if (invited && invited !== campId) anotherSheet(invited); }
else startScreen();
