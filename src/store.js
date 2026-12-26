// Two stores with the same methods: Firestore (shared by the family) and this-phone-only.
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, setDoc, updateDoc, deleteDoc,
  getDocFromServer, onSnapshot, FieldPath, deleteField, query, orderBy, limit } from 'firebase/firestore';

export function makeStore(cfg, onError) {
  return cfg && cfg.projectId && cfg.apiKey ? cloud(cfg, onError) : local();
}
function cloud(cfg, onError) {
  const app = initializeApp(cfg);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  const auth = getAuth(app);
  // Waits for a saved sign-in, else makes one. Called again on each try, so a lost signal isn't permanent.
  const signIn = async () => { await auth.authStateReady(); return auth.currentUser || (await signInAnonymously(auth)).user; };
  const inTime = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('No answer'), { code: 'unavailable' })), 20000))]);
  // Offline writes only settle once they reach the server, so they are never awaited.
  const send = p => { p.catch(onError); };
  return {
    shared: true,
    campExists: id => inTime(signIn().then(() => getDocFromServer(doc(db, 'camps', id)))).then(s => s.exists()),
    createCamp: (id, data) => inTime(signIn().then(() => setDoc(doc(db, 'camps', id), data))),
    watchCamp: (id, cb) => onSnapshot(doc(db, 'camps', id), s => s.exists() && cb(s.data()), onError),
    watch(id, col, cb) {
      let q = collection(db, 'camps', id, col);
      if (col === 'checkins') q = query(q, orderBy('inAt', 'desc'), limit(300));
      return onSnapshot(q, { includeMetadataChanges: true }, s => cb(
        s.docs.map(d => ({ ...d.data(), id: d.id, pending: d.metadata.hasPendingWrites })), s.metadata.fromCache), onError);
    },
    set: (id, col, key, data) => send(setDoc(doc(db, 'camps', id, col, key), data)),
    update: (id, col, key, data) => send(updateDoc(doc(db, 'camps', id, col, key), data)),
    // One entry inside a record, so two phones adding entries at once don't erase each other's.
    entry: (id, col, key, field, sub, value) => send(updateDoc(doc(db, 'camps', id, col, key), new FieldPath(field, sub), value ?? deleteField())),
    remove: (id, col, key) => send(deleteDoc(doc(db, 'camps', id, col, key)))
  };
}
function local() {
  const KEY = 'standcheck-local', subs = new Set();
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = d => { localStorage.setItem(KEY, JSON.stringify(d)); subs.forEach(f => f()); };
  const edit = (id, col, fn) => { const d = read(); const c = d[id] ??= { camp: {} }; fn(c[col] ??= {}); write(d); };
  addEventListener('storage', e => { if (e.key === KEY) subs.forEach(f => f()); });
  const sub = f => { subs.add(f); f(); return () => subs.delete(f); };
  return {
    shared: false,
    campExists: async id => id in read(),
    createCamp: async (id, data) => { const d = read(); d[id] = { camp: data }; write(d); },
    watchCamp: (id, cb) => sub(() => cb(read()[id]?.camp || {})),
    watch: (id, col, cb) => sub(() => {
      const rows = Object.entries(read()[id]?.[col] || {}).map(([k, v]) => ({ ...v, id: k, pending: false }));
      cb(col === 'checkins' ? rows.sort((a, b) => b.inAt - a.inAt) : rows, false);
    }),
    set: (id, col, key, data) => edit(id, col, c => { c[key] = data; }),
    update: (id, col, key, data) => edit(id, col, c => { Object.assign(c[key] ??= {}, data); }),
    entry: (id, col, key, field, sub, value) => edit(id, col, c => { if (!c[key]) return; const f = c[key][field] ??= {}; if (value) f[sub] = value; else delete f[sub]; }),
    remove: (id, col, key) => edit(id, col, c => { delete c[key]; })
  };
}
