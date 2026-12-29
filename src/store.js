// Two stores with the same methods: Firestore (shared by the family) and this-phone-only.
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, linkWithCredential, EmailAuthProvider, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, setDoc, updateDoc, deleteDoc,
  getDocFromServer, onSnapshot, waitForPendingWrites, terminate, clearIndexedDbPersistence, enableNetwork, disableNetwork, FieldPath, deleteField, query, orderBy, limit } from 'firebase/firestore';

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
    // After no signal the database waits up to a minute between tries. This makes it try again now.
    nudge: () => disableNetwork(db).then(() => enableNetwork(db)).catch(e => console.warn(e)),
    campExists: id => inTime(signIn().then(() => getDocFromServer(doc(db, 'camps', id)))).then(s => s.exists()),
    /* Logins. Until someone makes one, a phone has a nameless account of its own. Making a login keeps that same account, so nothing changes hands. */
    logins: true,
    account: () => { const u = auth.currentUser; return u && !u.isAnonymous ? { email: u.email } : null; },
    onUser: cb => onAuthStateChanged(auth, cb),
    signUp: async (email, pass) => { const u = await inTime(signIn()); await inTime(linkWithCredential(u, EmailAuthProvider.credential(email, pass))); },
    // Checks the login first without leaving this phone's account, so handover() can pass things on while it still may.
    async signInTo(email, pass, handover) {
      const side = initializeApp(cfg, 'check' + Date.now()); let uid;
      try { uid = (await inTime(signInWithEmailAndPassword(initializeAuth(side, { persistence: inMemoryPersistence }), email, pass))).user.uid; } finally { deleteApp(side).catch(() => {}); }
      const old = auth.currentUser; if (old?.isAnonymous) { handover(uid); await Promise.race([waitForPendingWrites(db), new Promise(ok => setTimeout(ok, 6000))]); }
      await inTime(signInWithEmailAndPassword(auth, email, pass));
    },
    forgot: email => inTime(sendPasswordResetEmail(auth, email)),
    signOut: () => signOut(auth),
    claim: (id, key) => updateDoc(doc(db, 'camps', id, 'members', key), { owner: auth.currentUser.uid }),
    // A login's list of camps.
    myCamps: async () => { await auth.authStateReady(); const s = await inTime(getDocFromServer(doc(db, 'users', auth.currentUser.uid))); return s.data()?.camps || {}; },
    keepCamp: (id, name) => { const u = auth.currentUser; if (u && !u.isAnonymous) setDoc(doc(db, 'users', u.uid), { camps: { [id]: name === null ? deleteField() : { name, at: Date.now() } } }, { merge: true }).catch(e => console.warn(e)); },
    // This phone's own id in the database. Whoever starts a camp is its first admin.
    uid: () => auth.currentUser?.uid || null,
    createCamp: (id, data) => inTime(signIn().then(u => setDoc(doc(db, 'camps', id), { ...data, admins: { [u.uid]: Date.now() } }))),
    token: async () => { try { return await auth.currentUser?.getIdToken(); } catch { return null; } },
    // Who's in and who's blocked. These wait for the database's answer, so an admin knows it really happened.
    setCamp: (id, pairs) => inTime(updateDoc(doc(db, 'camps', id), ...pairs.flatMap(([path, v]) => [new FieldPath(...path), v === null ? deleteField() : v]))),
    ask: (id, data) => inTime(signIn().then(u => setDoc(doc(db, 'camps', id, 'requests', u.uid), data))),
    // Clears the camp data saved on this phone.
    async wipe() { try { await Promise.race([waitForPendingWrites(db), new Promise((_, no) => setTimeout(() => no(new Error('Still sending')), 5000))]); await terminate(db); await clearIndexedDbPersistence(db); } catch (e) { console.warn(e); } },
    admin: (id, who, on) => send(updateDoc(doc(db, 'camps', id), new FieldPath('admins', who), on ? Date.now() : deleteField())),
    // The change log is a record, not a gate: if it can't be written, the change itself still goes through.
    note: (id, key, data) => { signIn().then(u => setDoc(doc(db, 'camps', id, 'changes', key), { ...data, uid: u.uid })).catch(e => console.warn(e)); },
    watchCamp: (id, cb) => onSnapshot(doc(db, 'camps', id), s => s.exists() && cb(s.data()), onError),
    watch(id, col, cb, fail = onError) {
      let q = collection(db, 'camps', id, col);
      if (col === 'checkins') q = query(q, orderBy('inAt', 'desc'), limit(300));
      if (col === 'changes') q = query(q, orderBy('at', 'desc'), limit(300));
      return onSnapshot(q, { includeMetadataChanges: true }, s => cb(
        s.docs.map(d => ({ ...d.data(), id: d.id, pending: d.metadata.hasPendingWrites })), s.metadata.fromCache), fail);
    },
    set: (id, col, key, data) => send(setDoc(doc(db, 'camps', id, col, key), data)),
    update: (id, col, key, data) => send(updateDoc(doc(db, 'camps', id, col, key), data)),
    // One entry inside a record, so two phones adding entries at once don't erase each other's.
    // Reservations also say which one was touched, so the database can check that it's yours.
    entry: (id, col, key, field, sub, value) => send(updateDoc(doc(db, 'camps', id, col, key), new FieldPath(field, sub), value ?? deleteField(), ...(field === 'res' ? ['resEdit', sub] : []))),
    remove: (id, col, key) => send(deleteDoc(doc(db, 'camps', id, col, key)))
  };
}
function local() {
  const KEY = 'standcheck-local', subs = new Set(), phone = () => localStorage.getItem('standcheck-phone') || 'this-phone';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = d => { localStorage.setItem(KEY, JSON.stringify(d)); subs.forEach(f => f()); };
  const edit = (id, col, fn) => { const d = read(); const c = d[id] ??= { camp: {} }; fn(c[col] ??= {}); write(d); };
  addEventListener('storage', e => { if (e.key === KEY) subs.forEach(f => f()); });
  const sub = f => { subs.add(f); f(); return () => subs.delete(f); };
  return {
    shared: false, logins: false, nudge() {}, account: () => null, onUser() {}, keepCamp() {},
    campExists: async id => id in read(),
    uid: phone,
    createCamp: async (id, data) => { const d = read(); d[id] = { camp: { ...data, admins: { [phone()]: Date.now() } } }; write(d); },
    admin: (id, who, on) => { const d = read(), a = (d[id] ??= { camp: {} }).camp.admins ??= {}; if (on) a[who] = Date.now(); else delete a[who]; write(d); },
    token: async () => null, async wipe() {},
    setCamp: async (id, pairs) => { const d = read(), c = (d[id] ??= { camp: {} }).camp; for (const [path, v] of pairs) { let o = c; path.slice(0, -1).forEach(k => o = o[k] ??= {}); if (v === null) delete o[path.at(-1)]; else o[path.at(-1)] = v; } write(d); },
    ask: async (id, data) => edit(id, 'requests', c => { c[phone()] = data; }),
    note: (id, key, data) => edit(id, 'changes', c => { c[key] = { ...data, uid: phone() }; }),
    watchCamp: (id, cb) => sub(() => cb(read()[id]?.camp || {})),
    watch: (id, col, cb) => sub(() => {
      const rows = Object.entries(read()[id]?.[col] || {}).map(([k, v]) => ({ ...v, id: k, pending: false }));
      cb(col === 'checkins' ? rows.sort((a, b) => b.inAt - a.inAt) : col === 'changes' ? rows.sort((a, b) => b.at - a.at) : rows, false);
    }),
    set: (id, col, key, data) => edit(id, col, c => { c[key] = data; }),
    update: (id, col, key, data) => edit(id, col, c => { Object.assign(c[key] ??= {}, data); }),
    entry: (id, col, key, field, sub, value) => edit(id, col, c => { if (!c[key]) return; const f = c[key][field] ??= {}; if (value) f[sub] = value; else delete f[sub]; }),
    remove: (id, col, key) => edit(id, col, c => { delete c[key]; })
  };
}
