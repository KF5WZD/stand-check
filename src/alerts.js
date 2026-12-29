// Phone alerts. The helper in /alerts sends them; this side signs the phone up and reports changes.
const URL0 = (window.STAND_CHECK_ALERTS || '').replace(/\/+$/, '');
export const KINDS = { in: 'Someone checks in', out: 'Someone checks out', late: 'Someone is 30 minutes late', book: 'A stand is reserved or canceled' };
export const available = !!URL0;
export const isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
// Why alerts can't be used here, or '' if they can.
export function blocked() {
  if (isIos && !installed()) return 'On iPhone, alerts only work from the home screen icon. Tap Share, then “Add to Home Screen”, and open Stand Check from there.';
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return isIos ? 'Alerts need iOS 16.4 or newer. Update your iPhone in Settings, then try again.' : 'This browser can’t receive alerts. Try Chrome on Android.';
  if (Notification.permission === 'denied') return 'Notifications are turned off for Stand Check. Turn them on in your phone’s settings, then come back here.';
  return '';
}
async function call(path, body) {
  let r; try { r = await fetch(URL0 + path, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000) }); }
  catch { throw new Error('Couldn’t connect. Try again when you have signal.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Try again.'), { status: r.status }); return j;
}
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const same = (a, b) => a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);
export async function current() { const reg = await navigator.serviceWorker?.getRegistration(); return reg?.pushManager?.getSubscription() ?? null; }
// Must start from a tap, because iPhones only ask for permission then.
export async function turnOn(camp, member, prefs, token) {
  const ok = await Notification.requestPermission(); if (ok !== 'granted') throw new Error('Notifications weren’t allowed, so alerts stay off.');
  return signUp(camp, member, prefs, token);
}
export async function signUp(camp, member, prefs, token) {
  const key = bytes((await call('/key')).key), reg = await navigator.serviceWorker.ready; let sub = await reg.pushManager.getSubscription(), was;
  if (sub && !same(sub.options?.applicationServerKey, key)) { was = sub.endpoint; await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await call(`/camp/${camp}/on`, { sub: sub.toJSON(), member, prefs, was, token: await token?.() || undefined }); return sub.endpoint;
}
export async function turnOff(camp) { const s = await current(); if (s) await call(`/camp/${camp}/off`, { endpoint: s.endpoint }); }
export async function test(camp) { const s = await current(); if (!s) throw new Error('Alerts aren’t on for this phone. Turn them off and on again.'); await call(`/camp/${camp}/test`, { endpoint: s.endpoint }); }
export const suggest = (camp, body) => call(`/camp/${camp}/suggest`, body);
export const booked = (camp, body) => call(`/camp/${camp}/booked`, body);
export const report = (camp, id) => call(`/camp/${camp}/changed`, { checkin: id });
export const helper = async () => (await call('/key')).helper || null;
