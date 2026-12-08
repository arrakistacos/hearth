// Firebase backend: Auth (Google / email) + Firestore realtime sync + presence.
// Loaded only when config.js has a firebase block, so local mode never touches the network.
import { isDel, COLS } from './store.js';
import { throttle } from './util.js';

const V = '10.12.2';
const BASE = `https://www.gstatic.com/firebasejs/${V}`;
let F = null; // { app, auth, fs, appMod, authMod, fsMod }

export async function initFirebase(cfg) {
  if (F) return F;
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${BASE}/firebase-app.js`), import(`${BASE}/firebase-auth.js`), import(`${BASE}/firebase-firestore.js`),
  ]);
  const app = appMod.initializeApp(cfg);
  const auth = authMod.getAuth(app);
  let fs;
  try {
    fs = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }) });
  } catch { fs = fsMod.getFirestore(app); }
  F = { app, auth, fs, appMod, authMod, fsMod };
  return F;
}

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
// only a token from a sign-in that actually asked for Sheets access is usable for the feed
export function storeGoogleToken(result, sheets) {
  const cred = F.authMod.GoogleAuthProvider.credentialFromResult(result);
  if (cred?.accessToken && sheets) sessionStorage.setItem('hearth:gtoken', JSON.stringify({ t: cred.accessToken, exp: Date.now() + 55 * 60 * 1000, sheets: true }));
}
export function googleToken() {
  try { const g = JSON.parse(sessionStorage.getItem('hearth:gtoken') || 'null'); return g && g.sheets && g.exp > Date.now() ? g.t : null; } catch { return null; }
}
export function clearGoogleToken() { sessionStorage.removeItem('hearth:gtoken'); }
export async function signInGoogle({ sheets = true } = {}) {
  const p = new F.authMod.GoogleAuthProvider();
  if (sheets) p.addScope(SHEETS_SCOPE);
  p.setCustomParameters({ prompt: 'select_account' });
  const r = await F.authMod.signInWithPopup(F.auth, p);
  storeGoogleToken(r, sheets);
  return r.user;
}
export async function reconnectGoogle() { return signInGoogle({ sheets: true }); }
export const signInEmail = (email, pw) => F.authMod.signInWithEmailAndPassword(F.auth, email, pw).then((r) => r.user);
export const sendVerification = (user) => F.authMod.sendEmailVerification(user);
export const sendReset = (email) => F.authMod.sendPasswordResetEmail(F.auth, email);
export const signOut = () => F.authMod.signOut(F.auth);
export const onAuth = (fn) => F.authMod.onAuthStateChanged(F.auth, fn);
// a fresh Firebase ID token for the signed-in person (the AI gateway checks it)
export const idToken = () => (F?.auth?.currentUser ? F.auth.currentUser.getIdToken() : Promise.resolve(null));

export class FirebaseBackend {
  constructor(spaceId, user) { this.space = spaceId; this.user = user; this.kind = 'firebase'; this.pending = 0; this.err = null; this.statusFns = new Set(); }
  col(c) { return F.fsMod.collection(F.fs, 'spaces', this.space, c); }
  ref(c, id) { return F.fsMod.doc(F.fs, 'spaces', this.space, c, id); }
  onStatus(fn) { this.statusFns.add(fn); }
  _status() { for (const f of this.statusFns) f(this.status()); }
  status() { if (this.err) return 'error'; if (!navigator.onLine) return 'offline'; return this.pending ? 'saving' : 'synced'; }

  async start({ onDoc, onPresence, onReady }) {
    const { onSnapshot, query, orderBy, limit } = F.fsMod;
    let ready = 0; const need = COLS.length; let done; const loaded = new Promise((r) => { done = r; });
    this.unsubs = COLS.map((c) => {
      const q = c === 'activity' ? query(this.col(c), orderBy('ts', 'desc'), limit(300)) : this.col(c);
      let first = true;
      return onSnapshot(q, { includeMetadataChanges: false }, (snap) => {
        for (const ch of snap.docChanges()) onDoc(c, ch.doc.id, ch.type === 'removed' ? null : { ...ch.doc.data(), id: ch.doc.id });
        if (first) { first = false; if (++ready === need) { this.empty = snap.size === 0 && c === 'nodes'; onReady(); done(); } }
      }, (e) => { console.error('snapshot', c, e); this.err = e; this._status(); done(); });
    });
    this.unsubs.push(onSnapshot(this.col('presence'), (snap) => {
      for (const ch of snap.docChanges()) {
        if (ch.doc.id === this.user.uid) continue;
        const p = ch.doc.data();
        onPresence(ch.doc.id, ch.type === 'removed' || !p || Date.now() - (p.ts || 0) > 5 * 60e3 ? null : p);
      }
    }));
    window.addEventListener('online', () => this._status()); window.addEventListener('offline', () => this._status());
    window.addEventListener('beforeunload', () => { try { F.fsMod.deleteDoc(this.ref('presence', this.user.uid)); } catch { } });
    this._presence = throttle((p) => F.fsMod.setDoc(this.ref('presence', this.user.uid), p).catch(() => { }), 2000);
    setInterval(() => this._lastP && this._presence({ ...this._lastP, ts: Date.now() }), 60e3);
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 12000))]); // offline with an empty cache: carry on after a while
  }
  async isEmpty() { const s = await F.fsMod.getDocs(F.fsMod.query(this.col('nodes'), F.fsMod.limit(1))); return s.empty; }

  write(ops) {
    const { writeBatch, deleteField } = F.fsMod;
    const clean = (v) => JSON.parse(JSON.stringify(v ?? null));
    for (let i = 0; i < ops.length; i += 400) {
      const b = writeBatch(F.fs);
      for (const op of ops.slice(i, i + 400)) {
        const r = this.ref(op.col, op.id);
        if (op.t === 'set') b.set(r, clean(op.doc));
        else if (op.t === 'del') b.delete(r);
        else if (op.t === 'patch') {
          const f = {}; for (const [k, v] of Object.entries(op.fields)) f[k] = isDel(v) ? deleteField() : clean(v);
          b.update(r, f);
        }
      }
      this.pending++; this._status();
      b.commit().then(() => { this.err = null; }).catch((e) => {
        console.warn('write failed', e);
        if (String(e.code).includes('permission')) { this.err = e; }
      }).finally(() => { this.pending--; this._status(); });
    }
  }
  setPresence(p) { this._lastP = p; this._presence({ ...p, uid: this.user.uid }); }
  // receipt scans: written like any other doc (queued offline), read on demand rather than live-synced
  putBlob(col, id, doc) { this.write([{ t: 'set', col, id, doc }]); return Promise.resolve(); }
  async getBlob(col, id) { const s = await F.fsMod.getDoc(this.ref(col, id)); return s.exists() ? s.data() : null; }
  delBlob(col, id) { this.write([{ t: 'del', col, id }]); return Promise.resolve(); }
}

// ------------------------------------------------------------------ sessions
// Each session is its own space (/spaces/{id}/…). The list of sessions lives in /spaces/_index/meta/sessions.
const IDX = () => F.fsMod.doc(F.fs, 'spaces', '_index', 'meta', 'sessions');
export async function listSessions() { const s = await F.fsMod.getDoc(IDX()); return s.exists() ? s.data().list || {} : null; }
export async function putSession(id, meta) { await F.fsMod.setDoc(IDX(), { list: { [id]: meta } }, { merge: true }); }
export async function patchSession(id, fields) { await F.fsMod.setDoc(IDX(), { list: { [id]: fields } }, { merge: true }); }
export async function dropSession(id) { await F.fsMod.updateDoc(IDX(), { [`list.${id}`]: F.fsMod.deleteField() }); }
// copy every document of a space into another, in batches small enough for Firestore (≤400 writes, ≤8 MB)
async function eachBatch(space, cols, fn, onProgress) {
  const { getDocs, collection, writeBatch } = F.fsMod; let n = 0;
  for (const c of cols) {
    const snap = await getDocs(collection(F.fs, 'spaces', space, c));
    let b = writeBatch(F.fs), ops = 0, bytes = 0;
    for (const d of snap.docs) {
      const sz = JSON.stringify(d.data()).length;
      if (ops && (ops >= 400 || bytes + sz > 8e6)) { await b.commit(); b = writeBatch(F.fs); ops = 0; bytes = 0; }
      fn(b, c, d); ops++; bytes += sz; n++; onProgress?.(n, c);
    }
    if (ops) await b.commit();
  }
  return n;
}
export const copySpace = (from, to, cols, onProgress) => eachBatch(from, cols, (b, c, d) => b.set(F.fsMod.doc(F.fs, 'spaces', to, c, d.id), d.data()), onProgress);
export const wipeSpace = (id, cols, onProgress) => eachBatch(id, cols, (b, c, d) => b.delete(d.ref), onProgress);
