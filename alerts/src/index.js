// Phones say "check-in X changed". This helper reads X from the camp's own database, so a phone can't
// make up an alert, then notifies everyone in that camp who asked. Each camp is kept separate.
import { DurableObject } from 'cloudflare:workers';
import { makeKeys, send, isPushHost } from './push.js';
const MIN = 6e4, HR = 60 * MIN, CODE = /^[A-HJ-NP-Z2-9]{12}$/, MAX_PHONES = 40;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin'), cors = { 'Access-Control-Allow-Origin': env.SITE, 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    const say = (status, body) => Response.json(body, { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const path = new URL(req.url).pathname;
    if (req.method === 'GET' && path === '/') return say(200, { ok: true, about: 'Stand Check alerts is running. Copy this page’s address.' });
    if (origin !== env.SITE) return say(403, { error: 'Not allowed' });
    try {
      if (req.method === 'GET' && path === '/key') { const hub = env.HUB.getByName('hub'); return say(200, { key: await hub.publicKey(), helper: await hub.who().catch(() => null) }); }
      const m = path.match(/^\/camp\/([A-Z0-9]+)\/(on|off|test|changed|booked|suggest)$/);
      if (req.method !== 'POST' || !m || !CODE.test(m[1])) return say(404, { error: 'Not found' });
      const text = await req.text(); if (text.length > 4000) return say(413, { error: 'Too big' });
      let body; try { body = JSON.parse(text); } catch { return say(400, { error: 'Bad request' }); }
      const [status, out] = await env.CAMP.getByName(m[1])[m[2]](m[1], body);
      return say(status, out);
    } catch (e) { console.error(e); return say(503, { error: 'Try again shortly' }); }
  }
};

// One shared place for the signing keys and the helper's own sign-in to the camp database.
export class Hub extends DurableObject {
  async keys() {
    let k = await this.ctx.storage.get('keys');
    if (!k) k = await this.ctx.blockConcurrencyWhile(async () => { let v = await this.ctx.storage.get('keys'); if (!v) await this.ctx.storage.put('keys', v = await makeKeys()); return v; });
    return k;
  }
  async publicKey() { return (await this.keys()).pub; }
  // The helper's own id in the database. A camp that approves phones has to let the helper in too.
  async who() { return idOf(await this.token()); }
  async token(fresh) {
    if (this.tok && !fresh && this.tok.until > Date.now()) return this.tok.id;
    const post = async (url, headers, body) => { const r = await fetch(`${url}?key=${this.env.API_KEY}`, { method: 'POST', headers: { ...headers, Referer: this.env.APP }, body, signal: AbortSignal.timeout(15000) }); return r.ok ? r.json() : null; };
    const saved = await this.ctx.storage.get('refresh'); let j = null;
    if (saved) { const r = await post('https://securetoken.googleapis.com/v1/token', { 'content-type': 'application/x-www-form-urlencoded' }, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: saved }).toString()); if (r) j = { idToken: r.id_token, refreshToken: r.refresh_token }; }
    j ??= await post('https://identitytoolkit.googleapis.com/v1/accounts:signUp', { 'content-type': 'application/json' }, '{"returnSecureToken":true}');
    if (!j?.idToken) throw new Error('Could not sign in to the camp database');
    if (j.refreshToken !== saved) await this.ctx.storage.put('refresh', j.refreshToken);
    this.tok = { id: j.idToken, until: Date.now() + 50 * MIN }; return this.tok.id;
  }

  // Suggestion box. Saved here first and removed only once the email service accepts it.
  async suggest(item) {
    const box = await this.ctx.storage.get('box') || [], day = new Date().toISOString().slice(0, 10), n = await this.ctx.storage.get('boxday') || { day, n: 0 };
    if (n.day !== day) { n.day = day; n.n = 0; } if (box.length >= 200 || n.n >= 80) return false; n.n++;
    box.push({ ...item, id: crypto.randomUUID() }); await this.ctx.storage.put('box', box); await this.ctx.storage.put('boxday', n);
    await this.mail().catch(e => console.error(e)); return true;
  }
  async mail() {
    let left = await this.ctx.storage.get('box') || []; if (!left.length) return; await this.ctx.storage.setAlarm(Date.now() + 15 * MIN); // Try again if anything below fails.
    if (!this.env.RESEND_KEY || !this.env.SUGGEST_TO) { console.warn('Suggestions are waiting: RESEND_KEY and SUGGEST_TO are not set'); return; }
    for (const x of [...left]) {
      const when = new Date(x.at).toLocaleString('en-US', { timeZone: this.env.TIMEZONE, dateStyle: 'medium', timeStyle: 'short' });
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(15000), headers: { Authorization: 'Bearer ' + this.env.RESEND_KEY.trim(), 'content-type': 'application/json', 'Idempotency-Key': x.id, 'User-Agent': 'stand-check-alerts' },
        body: JSON.stringify({ from: 'Stand Check <onboarding@resend.dev>', to: [this.env.SUGGEST_TO.trim()], ...(x.reply ? { reply_to: x.reply } : {}), subject: `Stand Check suggestion from ${x.name}`,
          text: `${x.text}\n\n----\nFrom: ${x.name}\nCamp: ${x.camp}\nSent: ${when}\nPhone: ${x.device}\nApp version: ${x.version}\n${x.reply ? `Reply to: ${x.reply}` : 'No reply address given'}` }) });
      if (!r.ok) { console.error('Email service answered', r.status, (await r.text()).slice(0, 300)); return; } await r.body?.cancel();
      left = (await this.ctx.storage.get('box') || []).filter(y => y.id !== x.id); await this.ctx.storage.put('box', left);
    }
    if (!left.length) await this.ctx.storage.deleteAlarm();
  }
  async alarm() { await this.mail(); }
}

const idOf = t => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null; } catch { return null; } };
const plain = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, 'integerValue' in v ? +v.integerValue : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue : 'nullValue' in v ? null : 'mapValue' in v ? plain(v.mapValue.fields) : v.stringValue ?? null]));

export class Camp extends DurableObject {
  hub() { return this.env.HUB.getByName('hub'); }
  // Returns the record, or null if there isn't one. Throws if the database can't be reached.
  async read(path) {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`https://firestore.googleapis.com/v1/projects/${this.env.PROJECT}/databases/(default)/documents/camps/${path}`, { headers: { Authorization: 'Bearer ' + await this.hub().token(i > 0) }, signal: AbortSignal.timeout(15000) });
      if (r.ok) return plain((await r.json()).fields); await r.body?.cancel();
      if (r.status === 404) return null;
      if (r.status !== 401) throw new Error('Database answered ' + r.status);
    }
    throw new Error('Database sign-in failed');
  }
  // Is this phone in the camp? The database decides, using the phone's own sign-in.
  async inCamp(camp, token) {
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${this.env.PROJECT}/databases/(default)/documents/camps/${camp}/members?pageSize=1`, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) });
    await r.body?.cancel(); if (r.ok) return idOf(token); if (r.status === 401 || r.status === 403) return null; throw new Error('Database answered ' + r.status);
  }
  // Leaves out phones that were blocked, or that a camp with approvals hasn't let in.
  async allowed(camp, who) {
    let c; try { c = await this.read(camp); } catch (e) { console.error(e); return who; } if (!c || (!c.blocked && !c.crew)) return who;
    const out = [], ok = await Promise.all(who.map(async p => { if (p.uid) { if (c.blocked?.[p.uid] || (c.crew && !c.crew[p.uid] && !c.admins?.[p.uid])) { out.push(p.endpoint); return false; } return true; }
      if (!c.crew) return true; try { return !!(/^[A-Z0-9]{8,24}$/.test(p.member) && await this.read(`${camp}/members/${p.member}`)); } catch { return false; } }));
    if (out.length) await this.ctx.storage.put('phones', (await this.phones()).filter(x => !out.includes(x.endpoint)));
    return who.filter((_, i) => ok[i]);
  }
  phones = async () => await this.ctx.storage.get('phones') || [];
  watching = async () => await this.ctx.storage.get('watching') || {};

  async on(camp, b) {
    const s = b?.sub, p = b?.prefs || {};
    if (!isPushHost(s?.endpoint) || !/^[\w-]{80,100}$/.test(s?.keys?.p256dh || '') || !/^[\w-]{16,40}$/.test(s?.keys?.auth || '') || s.endpoint.length > 1500) return [400, { error: 'This phone’s alert address isn’t one we can use' }];
    const info = await this.read(camp); if (!info) return [404, { error: 'No such camp' }];
    let uid = null; if (typeof b.token === 'string' && b.token.length < 3000) { uid = await this.inCamp(camp, b.token); if (!uid) return [403, { error: 'This phone isn’t in that camp' }]; }
    else if (info.crew) return [403, { error: 'Close Stand Check and open it again, then try once more.' }];
    await this.ctx.storage.put('name', info.name || 'Camp');
    const list = (await this.phones()).filter(x => x.endpoint !== s.endpoint && x.endpoint !== b.was);
    if (list.length >= MAX_PHONES) return [409, { error: `This camp already has ${MAX_PHONES} phones getting alerts` }];
    list.push({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, member: String(b.member || '').slice(0, 40), ...(uid ? { uid } : {}), in: !!p.in, out: !!p.out, late: !!p.late, book: !!p.book });
    await this.ctx.storage.put('phones', list); return [200, { ok: true }];
  }
  async off(camp, b) { await this.ctx.storage.put('phones', (await this.phones()).filter(x => x.endpoint !== b?.endpoint)); return [200, { ok: true }]; }
  async test(camp, b) {
    const me = (await this.phones()).find(x => x.endpoint === b?.endpoint); if (!me) return [404, { error: 'Alerts aren’t on for this phone' }];
    if (Date.now() - (this.tested || 0) < 3000) return [429, { error: 'Wait a few seconds and try again' }]; this.tested = Date.now();
    const n = await this.tell(camp, [me], () => ({ title: 'Alerts are working', body: `You’ll hear from ${this.campName} on this phone.`, tag: 'test' }));
    return n ? [200, { ok: true }] : [502, { error: 'The phone company’s alert service turned it down. Turn alerts off and on again.' }];
  }

  async changed(camp, b) {
    const id = String(b?.checkin || ''); if (!/^[A-Z0-9]{8,24}$/.test(id)) return [400, { error: 'Bad request' }];
    const c = await this.read(`${camp}/checkins/${id}`); if (!c) return [404, { error: 'No such check-in' }];
    await this.ctx.storage.put('camp', camp); // The late timer needs it later.
    const w = await this.watching(), was = w[id] || {}, now = Date.now();
    if (Math.max(c.inAt || 0, c.outAt || 0) < now - 12 * HR && !was.told) return [200, { ok: true, old: true }];
    // Note it before sending, so two phones reporting the same thing send one alert.
    if (c.outAt) {
      if (was.out) return [200, { ok: true }];
      w[id] = { ...was, told: true, out: true, at: now }; await this.save(w);
      await this.tell(camp, (await this.phones()).filter(x => x.member !== c.outBy && (x.out || (was.late && x.late))), x => x.member === c.memberId
        ? { title: 'You’re checked out', body: `${this.campName}: someone checked you out at ${this.clock(c.outAt)}.`, tag: id } : { title: `${c.name} checked out`, body: `${this.campName}: out of the woods at ${this.clock(c.outAt)}.`, tag: id });
    } else {
      const first = !was.told; w[id] = { ...was, told: true, due: c.dueAt, last: { memberId: c.memberId, name: c.name, place: c.place, dueAt: c.dueAt }, late: was.late && was.due === c.dueAt, tries: 0, at: now }; await this.save(w);
      if (first) await this.tell(camp, (await this.phones()).filter(x => x.in && x.member !== c.by), x => x.member === c.memberId
        ? { title: 'You’re checked in', body: `${this.campName}: ${c.place}, out by ${this.clock(c.dueAt)}.`, tag: id } : { title: `${c.name} checked in`, body: `${this.campName}: ${c.place}, out by ${this.clock(c.dueAt)}.${c.note ? ' ' + c.note : ''}`, tag: id });
    }
    return [200, { ok: true }];
  }

  // A stand was reserved, or a reservation was canceled. The stand's own record says which.
  async booked(camp, b) {
    const id = String(b?.id || ''), stand = String(b?.stand || ''), ok = /^[A-Z0-9]{8,24}$/, now = Date.now(); if (!ok.test(id) || !ok.test(stand)) return [400, { error: 'Bad request' }];
    const s = await this.read(`${camp}/stands/${stand}`), r = s?.res?.[id], all = await this.ctx.storage.get('books') || {}, was = all[id], wait = [409, { error: 'Not there yet' }];
    if (!!r !== !b.gone) return wait; // This phone's change hasn't reached the database. It will ask again.
    for (const k in all) if (all[k].to < now - 24 * HR) delete all[k];
    if (r ? was : !was || was.gone) return [200, { ok: true }];
    const x = r ? { memberId: r.memberId, name: r.name, from: r.from, to: r.to, stand: s.name } : { ...was, gone: true }; all[id] = x; await this.ctx.storage.put('books', all);
    if (!(x.to > now)) return [200, { ok: true }];
    const by = r ? r.by : String(b.by || ''), when = `${new Date(x.from).toLocaleDateString('en-US', { timeZone: this.env.TIMEZONE, weekday: 'short', month: 'short', day: 'numeric' })}, ${this.clock(x.from)} to ${this.clock(x.to)}`;
    await this.tell(camp, (await this.phones()).filter(p => p.book && p.member !== by), p => ({ title: p.member === x.memberId ? (r ? `${x.stand} is reserved for you` : `Your ${x.stand} reservation was canceled`) : r ? `${x.name} reserved ${x.stand}` : `${x.stand} is open again`,
      body: `${this.campName}: ${when}.${!r && p.member !== x.memberId ? ` ${x.name}’s reservation was canceled.` : ''}${r?.note ? ' ' + r.note : ''}`, tag: id, tab: 'stands' }));
    return [200, { ok: true }];
  }

  async suggest(camp, b) {
    const one = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n), text = String(b?.text ?? '').replace(/\r/g, '').trim().slice(0, 1500), reply = one(b?.reply, 120);
    if (text.length < 3) return [400, { error: 'Type your suggestion first.' }];
    if (reply && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(reply)) return [400, { error: 'That email address doesn’t look right. Fix it or leave it blank.' }];
    const info = await this.read(camp); if (!info) return [404, { error: 'No such camp' }];
    const who = /^[A-Z0-9]{8,24}$/.test(b?.member || '') ? await this.read(`${camp}/members/${b.member}`) : null;
    const day = new Date().toISOString().slice(0, 10), n = await this.ctx.storage.get('ideas') || { day, n: 0 }; if (n.day !== day) { n.day = day; n.n = 0; }
    if (n.n >= 15) return [429, { error: 'This camp has sent a lot of suggestions today. Try again tomorrow.' }]; n.n++; await this.ctx.storage.put('ideas', n);
    const ok = await this.hub().suggest({ text, reply, name: one(who?.name, 40) || 'Someone', camp: one(info.name, 60) || 'Camp', device: one(b.device, 40) || 'Unknown', version: one(b.version, 12) || '?', at: Date.now() });
    return ok ? [200, { ok: true }] : [429, { error: 'The suggestion box is full right now. Try again tomorrow.' }];
  }

  // Runs when someone's grace time is up.
  async alarm() {
    const camp = await this.ctx.storage.get('camp'), w = await this.watching(), now = Date.now(), grace = this.env.LATE_MINUTES * MIN;
    for (const [id, x] of Object.entries(w)) {
      if (x.out || x.late || !x.due || x.due + grace > now) continue;
      let c; try { c = await this.read(`${camp}/checkins/${id}`); } catch (e) { // Can't check: try again shortly, then warn anyway.
        console.error(e); x.tries = (x.tries || 0) + 1; if (x.tries < 4) { x.retry = now + 2 * MIN; continue; } c = x.last; }
      if (!c || c.outAt) { x.out = true; continue; }
      if (c.dueAt !== x.due) { x.due = c.dueAt; x.tries = 0; if (x.due + grace > now) continue; }
      x.late = true; await this.ctx.storage.put('watching', w);
      await this.tell(camp, (await this.phones()).filter(p => p.late), p => p.member === c.memberId
        ? { title: 'Are you out of the woods?', body: `You were due out at ${this.clock(c.dueAt)}. Check out, or add an hour if you’re staying.`, tag: id, stay: true }
        : { title: `${c.name} is late`, body: `${this.campName}: due out of ${c.place} by ${this.clock(c.dueAt)} and hasn’t checked out. Call, then go check.`, tag: id, stay: true });
    }
    await this.save(w);
  }
  async save(w) {
    const now = Date.now(), grace = this.env.LATE_MINUTES * MIN; for (const id in w) if (now - (w[id].at || 0) > 48 * HR) delete w[id];
    await this.ctx.storage.put('watching', w);
    const next = Object.values(w).filter(x => !x.out && !x.late && x.due).map(x => Math.max(x.due + grace, x.retry || 0, now + 1000));
    if (next.length) await this.ctx.storage.setAlarm(Math.min(...next)); else await this.ctx.storage.deleteAlarm();
  }
  clock(t) { return new Date(t).toLocaleTimeString('en-US', { timeZone: this.env.TIMEZONE, hour: 'numeric', minute: '2-digit' }); }

  async tell(camp, who, words) {
    this.campName = await this.ctx.storage.get('name') || 'Camp'; if (who.length) who = await this.allowed(camp, who); if (!who.length) return 0;
    const keys = await this.hub().keys(), gone = []; let ok = 0;
    await Promise.all(who.map(async p => {
      try { const s = await send(p, { ...words(p), camp }, keys, this.env.APP); if (s >= 200 && s < 300) ok++; else { console.warn('push answered', s); if (s === 404 || s === 410) gone.push(p.endpoint); } } catch (e) { console.warn('push failed', String(e)); }
    }));
    if (gone.length) await this.ctx.storage.put('phones', (await this.phones()).filter(x => !gone.includes(x.endpoint)));
    return ok;
  }
}
