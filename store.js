// Storage layer. Two backends with the same shape:
//  - "local": saves in this browser only (demo mode, used until Firebase is configured)
//  - "cloud": Firebase Firestore, shared between your phones, works offline
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/^PASTE/i.test(firebaseConfig.apiKey));

// The household ID is the "key" in your private link (…/#h=ID). Anyone with the link can use the app.
function householdId() {
  const m = /[#&]h=([A-Za-z0-9_-]{16,})/.exec(location.hash);
  let id = m ? m[1] : localStorage.getItem('mp_hid');
  if (!id) {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    id = Array.from(b, (x) => (x % 36).toString(36)).join('');
  }
  localStorage.setItem('mp_hid', id);
  if (!m) history.replaceState(null, '', location.pathname + location.search + '#h=' + id);
  return id;
}

const clean = (o) => JSON.parse(JSON.stringify(o)); // Firestore rejects undefined values
const fail = (e) => window.dispatchEvent(new CustomEvent('mp-error', { detail: e && e.message ? e.message : String(e) }));

export async function createStore(onChange) {
  const hid = householdId();
  const days = new Map();     // 'YYYY-MM-DD' -> { name, rkey, cooked } or { tag, name }
  const recipes = new Map();  // rkey -> { name, link, notes, photo }
  // shopping = { checked: {itemKey: true}, staples: {itemKey: 'Label'} }  (one small shared document)
  const store = { hid, days, recipes, shopping: { checked: {}, staples: {} }, mode: configured ? 'cloud' : 'local' };
  const applyPatch = (patch) => {
    for (const sec of Object.keys(patch)) {
      store.shopping[sec] = store.shopping[sec] || {};
      for (const [k, v] of Object.entries(patch[sec])) { if (v == null) delete store.shopping[sec][k]; else store.shopping[sec][k] = v; }
    }
  };

  if (!configured) {
    const key = 'mp_local_' + hid;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      Object.entries(saved.days || {}).forEach(([k, v]) => days.set(k, v));
      Object.entries(saved.recipes || {}).forEach(([k, v]) => recipes.set(k, v));
      if (saved.shopping) store.shopping = { checked: {}, staples: {}, ...saved.shopping };
    } catch (e) { fail(e); }
    const persist = () => localStorage.setItem(key, JSON.stringify({
      days: Object.fromEntries(days), recipes: Object.fromEntries(recipes), shopping: store.shopping
    }));
    store.setShopping = (patch) => { applyPatch(patch); persist(); onChange(); };
    store.setDay = (d, e) => { e ? days.set(d, clean(e)) : days.delete(d); persist(); onChange(); };
    store.setRecipe = (k, r) => { recipes.set(k, clean(r)); persist(); onChange(); };
    return store;
  }

  const [appM, fsM, authM] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js'), import(SDK + 'firebase-auth.js')
  ]);
  const app = appM.initializeApp(firebaseConfig);
  const db = fsM.initializeFirestore(app, {
    localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() })
  });
  try { await authM.signInAnonymously(authM.getAuth(app)); } catch (e) { fail(e); }

  const dayCol = fsM.collection(db, 'households', hid, 'days');
  const recCol = fsM.collection(db, 'households', hid, 'recipes');
  fsM.onSnapshot(dayCol, (snap) => { days.clear(); snap.forEach((d) => days.set(d.id, d.data())); onChange(); }, fail);
  fsM.onSnapshot(recCol, (snap) => { recipes.clear(); snap.forEach((d) => recipes.set(d.id, d.data())); onChange(); }, fail);

  const shopRef = fsM.doc(db, 'households', hid, 'shopping', 'state');
  fsM.onSnapshot(shopRef, (snap) => {
    const d = snap.exists() ? snap.data() : {};
    store.shopping = { checked: d.checked || {}, staples: d.staples || {} };
    onChange();
  }, fail);
  store.setShopping = (patch) => {
    applyPatch(patch);
    const out = {};
    for (const sec of Object.keys(patch)) {
      out[sec] = {};
      for (const [k, v] of Object.entries(patch[sec])) out[sec][k] = v == null ? fsM.deleteField() : v;
    }
    fsM.setDoc(shopRef, out, { merge: true }).catch(fail);
    onChange();
  };

  // Update the screen instantly, then save in the background (Firestore queues writes while offline).
  store.setDay = (d, e) => {
    const ref = fsM.doc(db, 'households', hid, 'days', d);
    if (e) { days.set(d, clean(e)); fsM.setDoc(ref, clean(e)).catch(fail); }
    else { days.delete(d); fsM.deleteDoc(ref).catch(fail); }
    onChange();
  };
  store.setRecipe = (k, r) => {
    recipes.set(k, clean(r));
    fsM.setDoc(fsM.doc(db, 'households', hid, 'recipes', k), clean(r)).catch(fail);
    onChange();
  };
  return store;
}
