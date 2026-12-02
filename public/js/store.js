// Data layer for the staff app. Talks straight to Firestore; firestore.rules enforces who may do what.
import {
  initializeApp, deleteApp, getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut,
  onAuthStateChanged, createUserWithEmailAndPassword, sendPasswordResetEmail, updatePassword,
  EmailAuthProvider, reauthenticateWithCredential,
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, setDoc, updateDoc,
  query, where, orderBy, limit, startAfter, runTransaction, writeBatch, serverTimestamp,
  getAggregateFromServer, count, sum, collectionGroup,
} from '/vendor/staff.js?v=2';
import { firebaseConfig, PUBLIC_URL, DATABASE_ID } from '/firebase-config.js';

const EMULATOR = firebaseConfig.projectId.startsWith('demo-');
const fbApp = initializeApp(firebaseConfig);
export const auth = getAuth(fbApp);
const db = DATABASE_ID && DATABASE_ID !== '(default)' ? getFirestore(fbApp, DATABASE_ID) : getFirestore(fbApp);
if (EMULATOR) {
  const host = location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
}

export const DEFAULT_CATEGORIES = [
  { id: 'p2000', name: 'Access Pass', price: 2000, prefix: 'FC', color: '#FDB913', perks: 'Entry to the festival grounds' },
  { id: 'p5000', name: 'Classic', price: 5000, prefix: 'FC5', color: '#F7931E', perks: 'Entry + 1 drink' },
  { id: 'p13000', name: 'Premium', price: 13000, prefix: 'FC13', color: '#E4572E', perks: 'Entry + food voucher + drink' },
  { id: 'p15000', name: 'Gold', price: 15000, prefix: 'FC15', color: '#D4AF37', perks: 'Entry + food voucher + 2 drinks' },
  { id: 'p40000', name: 'VIP', price: 40000, prefix: 'FC40', color: '#B388FF', perks: 'VIP lounge, priority entry, food & drinks' },
];

// ------------------------------------------------------------------ utils
const ticketsCol = collection(db, 'tickets');
const tRef = (token) => doc(db, 'tickets', token);
const pRef = (token) => doc(db, 'passes', token);
const err = (msg) => Object.assign(new Error(msg), { friendly: true });

export function ticketLink(token) {
  return `${(PUBLIC_URL || location.origin).replace(/\/$/, '')}/t/${token}`;
}
function newToken() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(a, (b) => abc[b % abc.length]).join('');
}
export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('234')) d = '0' + d.slice(3);
  return d || null;
}
const clean = (s, max = 120) => (s == null ? null : String(s).trim().slice(0, max) || null);
function toDate(v) { return v && typeof v.toDate === 'function' ? v.toDate() : v || null; }
function fromSnap(s) {
  const d = s.data();
  for (const k of ['paid_at', 'received_at', 'checked_in_at', 'created_at', 'at']) if (d[k]) d[k] = toDate(d[k]);
  return { id: s.id, token: s.id, ...d };
}

// ------------------------------------------------------------------ auth & staff
let profile = null;
let setupInProgress = null; // during first setup the user exists before their staff record does
export function onStaff(cb) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) { profile = null; return cb(null); }
    if (setupInProgress) await setupInProgress.catch(() => {});
    let s;
    try { s = await withTimeout(getDoc(doc(db, 'staff', user.uid))); }
    // Any error (no connection, daily limit reached…) shows the "can't reach" screen —
    // never sign staff out just because the database didn't answer.
    catch (e) { return cb(null, null, e); }
    if (!s || !s.exists() || !s.data().active) {
      profile = null;
      await signOut(auth);
      return cb(null, 'This account is not active staff. Ask an admin.');
    }
    profile = { uid: user.uid, ...s.data() };
    cb(profile);
  });
}
export const me = () => profile;
export async function login(email, password) {
  try { await signInWithEmailAndPassword(auth, email.trim(), password); }
  catch (e) {
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(e.code)) throw err('Wrong email or password');
    if (/too-many-requests/.test(e.code)) throw err('Too many attempts. Try again later.');
    throw e;
  }
}
export const logout = () => signOut(auth);
export async function changeMyPassword(current, next) {
  const u = auth.currentUser;
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, current));
  await updatePassword(u, next);
}

// Firestore retries quietly forever when it can't connect (no internet, or the database
// was never created), so give up after a while and let the UI explain.
export function withTimeout(promise, ms = 10000) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(Object.assign(
    new Error('Could not reach the database'), { code: 'timeout' })), ms))]);
}
export async function needsSetup() {
  const s = await withTimeout(getDoc(doc(db, 'meta', 'setup')));
  return !s.exists();
}
export function runFirstSetup(name, email, password) {
  setupInProgress = doFirstSetup(name, email, password);
  return setupInProgress.finally(() => { setupInProgress = null; });
}
async function doFirstSetup(name, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const uid = cred.user.uid;
  const b = writeBatch(db);
  b.set(doc(db, 'staff', uid), { name: name.trim(), email: email.trim(), role: 'admin', active: true, created_at: serverTimestamp() });
  b.set(doc(db, 'meta', 'setup'), { by: uid, at: serverTimestamp() });
  await b.commit();
  const b2 = writeBatch(db);
  for (const c of DEFAULT_CATEGORIES) {
    const { id, ...rest } = c;
    b2.set(doc(db, 'categories', id), { ...rest, last_seq: 0 });
  }
  b2.set(doc(db, 'settings', 'event'), { name: 'Food Co Food Festival', date: '', venue: '' });
  await b2.commit();
}

export async function listStaff() {
  const s = await getDocs(collection(db, 'staff'));
  return s.docs.map((d) => ({ uid: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
}
export async function addStaff({ name, email, role, password }) {
  // Creating a user signs that user in, so do it on a throwaway second app instance.
  const tmp = initializeApp(firebaseConfig, 'tmp-' + Date.now());
  const tmpAuth = getAuth(tmp);
  if (EMULATOR) connectAuthEmulator(tmpAuth, `http://${location.hostname}:9099`, { disableWarnings: true });
  try {
    const cred = await createUserWithEmailAndPassword(tmpAuth, email.trim(), password);
    await setDoc(doc(db, 'staff', cred.user.uid), {
      name: clean(name, 40), email: email.trim(), role, active: true, created_at: serverTimestamp(),
    });
  } catch (e) {
    if (e.code === 'auth/email-already-in-use') throw err('That email already has an account');
    if (e.code === 'auth/weak-password') throw err('Password must be at least 6 characters');
    throw e;
  } finally {
    await signOut(tmpAuth).catch(() => {});
    await deleteApp(tmp).catch(() => {});
  }
}
export async function updateStaff(uid, patch) {
  const ref = doc(db, 'staff', uid);
  const cur = (await getDoc(ref)).data();
  await setDoc(ref, { ...cur, ...patch });
}
export const sendReset = (email) => sendPasswordResetEmail(auth, email);

// ------------------------------------------------------------------ settings & categories
export async function getEvent() {
  const s = await getDoc(doc(db, 'settings', 'event'));
  return s.exists() ? s.data() : { name: 'Food Co Food Festival', date: '', venue: '' };
}
export const saveEvent = (e) => setDoc(doc(db, 'settings', 'event'), {
  name: clean(e.name) || '', date: clean(e.date) || '', venue: clean(e.venue) || '',
});

let catCache = [];
// The serial code printed before the number (e.g. FC in FC-0120). `code` can be edited
// until the first serial is generated; older setups only have `prefix`.
export const codeOf = (c) => c.code || c.prefix;
const DEFAULT_CODE = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.id, c.prefix]));
export const catMap = () => Object.fromEntries(catCache.map((c) => [c.id, c]));
export async function getCategories() {
  const s = await getDocs(collection(db, 'categories'));
  catCache = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.price - b.price);
  return catCache;
}
export async function updateCategory(id, { name, color, perks, code }) {
  statsChanged();
  const patch = { name: clean(name, 40) || 'Ticket', color: clean(color, 9) || '#FDB913', perks: String(perks || '').slice(0, 200) };
  if (code != null) {
    const cur = catCache.find((c) => c.id === id);
    const want = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!want) throw err('Serial code needs at least one letter or number');
    if (want !== codeOf(cur || {})) {
      if (cur?.last_seq) throw err('Serial code can’t change after tickets have been generated');
      if (catCache.some((c) => c.id !== id && codeOf(c) === want)) throw err('Another price already uses that code');
      patch.code = want;
    }
  }
  await updateDoc(doc(db, 'categories', id), patch);
}
// Admins: categories created before the FC codes existed, with nothing generated yet,
// get switched to the new codes automatically.
export async function adoptDefaultCodes() {
  const todo = catCache.filter((c) => !c.code && !c.last_seq && DEFAULT_CODE[c.id] && c.prefix !== DEFAULT_CODE[c.id]);
  await Promise.all(todo.map((c) => updateDoc(doc(db, 'categories', c.id), { code: DEFAULT_CODE[c.id] })
    .then(() => { c.code = DEFAULT_CODE[c.id]; })));
}

// Counts per category (aggregation queries: 1 read per 1000 tickets counted, minimum 1 each,
// so ~40 reads per refresh). Kept for 2 minutes and refreshed straight after any change made
// on this device, so moving between screens doesn't use up the free daily read limit.
let statsCache = null, statsAt = 0;
export const statsChanged = () => { statsAt = 0; };
export async function getStats({ fresh = false } = {}) {
  if (!fresh && statsCache && Date.now() - statsAt < 120000) { catCache = statsCache; return statsCache; }
  const cats = await getCategories();
  await Promise.all(cats.map(async (c) => {
    const base = [ticketsCol, where('category_id', '==', c.id)];
    // Note: combining count() with sum() only counts docs that HAVE the summed field,
    // so counts and revenue are separate queries.
    const n = (...w) => getAggregateFromServer(query(...base, ...w), { n: count() }).then((r) => r.data().n);
    const amt = (st) => getAggregateFromServer(query(...base, where('status', '==', st)), { a: sum('amount_paid') })
      .then((r) => r.data().a || 0);
    const [unsold, digitalLeft, paid, inside, voided, received, paidAmt, insideAmt] = await Promise.all([
      n(where('status', '==', 'unsold')), n(where('status', '==', 'unsold'), where('paper', '==', false)), n(where('status', '==', 'paid')), n(where('status', '==', 'checked_in')),
      n(where('status', '==', 'void')), n(where('received', '==', true)), amt('paid'), amt('checked_in'),
    ]);
    Object.assign(c, {
      unsold, digital_left: digitalLeft, paper_left: unsold - digitalLeft, paid, checked_in: inside, void: voided, received,
      total: unsold + paid + inside + voided, revenue: paidAmt + insideAmt,
    });
  }));
  statsCache = cats; statsAt = Date.now();
  return cats;
}

// ------------------------------------------------------------------ generate serials
export async function generate(categoryId, qty, paper = false) {
  statsChanged();
  qty = Math.floor(qty);
  if (!(qty >= 1 && qty <= 2000)) throw err('Quantity must be 1–2000');
  const cref = doc(db, 'categories', categoryId);
  // Reserve a block of sequence numbers atomically so two admins never clash.
  const { start, cat } = await runTransaction(db, async (tx) => {
    const c = await tx.get(cref);
    const last = c.data().last_seq || 0;
    tx.update(cref, { last_seq: last + qty });
    return { start: last + 1, cat: c.data() };
  });
  const serials = [];
  for (let i = 0; i < qty; i += 200) {
    const b = writeBatch(db);
    for (let seq = start + i; seq < start + Math.min(i + 200, qty); seq++) {
      const token = newToken();
      const serial = `${codeOf(cat)}-${String(seq).padStart(4, '0')}`;
      b.set(tRef(token), {
        serial, category_id: categoryId, seq, sk: cat.price * 100000 + seq, status: 'unsold', received: false, paper: !!paper,
        created_at: serverTimestamp(),
      });
      b.set(pRef(token), { serial, category_id: categoryId, status: 'unsold', received: false });
      serials.push(serial);
    }
    await b.commit();
  }
  return { created: serials.length, first: serials[0], last: serials[serials.length - 1] };
}

// ------------------------------------------------------------------ find & list
export async function findTicket(ref) {
  ref = String(ref || '').trim();
  const m = ref.match(/\/t\/([A-Za-z0-9_-]+)/);
  if (m) ref = m[1];
  if (!ref) return null;
  if (/^[A-Za-z0-9]{8,32}$/.test(ref)) {
    const s = await getDoc(tRef(ref)).catch(() => null);
    if (s && s.exists()) return fromSnap(s);
  }
  // Accept FC-0120, fc-120, FC 120, FC0120 …
  const raw = ref.toUpperCase().replace(/\s+/g, '');
  const forms = new Set([raw]);
  const dashed = raw.match(/^([A-Z][A-Z0-9]*)-(\d+)$/);
  if (dashed) forms.add(`${dashed[1]}-${dashed[2].padStart(4, '0')}`);
  const plain = raw.match(/^([A-Z]+)(\d+)$/);
  if (plain) forms.add(`${plain[1]}-${plain[2].padStart(4, '0')}`);
  const q = await getDocs(query(ticketsCol, where('serial', 'in', [...forms]), limit(1)));
  return q.empty ? null : fromSnap(q.docs[0]);
}

export async function listTickets({ status = '', categoryId = '', q = '', after = null, pageSize = 50 } = {}) {
  q = q.trim();
  let parts;
  if (q) {
    // Firestore has no "contains" search, so pick the best exact/prefix match.
    if (/^[A-Za-z][A-Za-z0-9]*[-\s]?\d+$/.test(q) && /\d/.test(q) && !/^[A-Za-z]+$/.test(q)) {
      const t = await findTicket(q);
      return { rows: t ? [t] : [], last: null };
    }
    if (/^[\d\s+()-]{5,}$/.test(q)) parts = [where('phone_norm', '==', normPhone(q))];
    else {
      const lc = q.toLowerCase();
      parts = [where('buyer_lc', '>=', lc), where('buyer_lc', '<=', lc + ''), orderBy('buyer_lc')];
    }
  } else {
    parts = [];
    if (categoryId) parts.push(where('category_id', '==', categoryId));
    if (status === 'received') parts.push(where('received', '==', true));
    else if (status === 'not_received') parts.push(where('status', '==', 'paid'), where('received', '==', false));
    else if (status) parts.push(where('status', '==', status));
    parts.push(orderBy('sk'));
  }
  if (after) parts.push(startAfter(after));
  const s = await getDocs(query(ticketsCol, ...parts, limit(pageSize)));
  return { rows: s.docs.map(fromSnap), last: s.docs.length === pageSize ? s.docs[s.docs.length - 1] : null };
}

export async function ticketLog(token) {
  const s = await getDocs(query(collection(db, 'tickets', token, 'log'), orderBy('at', 'desc'), limit(30)));
  return s.docs.map(fromSnap);
}
async function addLog(token, action, detail) {
  const ref = doc(collection(db, 'tickets', token, 'log'));
  await setDoc(ref, { action, by: profile.uid, by_name: profile.name, at: serverTimestamp(), detail: detail || null })
    .catch(() => {}); // the log is a nice-to-have; never block the main action on it
}

// ------------------------------------------------------------------ confirm payment
export async function sell(b) {
  statsChanged();
  const buyerName = clean(b.buyer_name, 80);
  if (!buyerName) throw err("Enter the buyer's name");
  const method = clean(b.payment_method, 30);
  if (!method) throw err('Choose how they paid');
  const cats = catMap();

  for (let attempt = 0; attempt < 5; attempt++) {
    let candidate;
    if (b.serial) {
      candidate = await findTicket(b.serial);
      if (!candidate) throw err('No ticket with that serial');
    } else {
      const s = await getDocs(query(ticketsCol, where('category_id', '==', b.category_id),
        where('status', '==', 'unsold'), where('paper', '==', false), orderBy('sk'), limit(1 + attempt)));
      candidate = s.docs.length ? fromSnap(s.docs[s.docs.length - 1]) : null;
      // Auto-assign only ever uses digital serials, never numbers printed on paper tickets.
      // None spare? Create the next serial on the spot (after the printed range).
      if (!candidate) return sellNew(b, buyerName, method, cats);
    }
    const cat = cats[candidate.category_id];
    const amount = b.amount_paid !== '' && b.amount_paid != null ? Math.round(Number(b.amount_paid)) : cat.price;
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(tRef(candidate.token));
        const cur = snap.data();
        if (cur.status !== 'unsold') throw Object.assign(err(`${cur.serial} is already ${cur.status.replace('_', ' ')}`), { taken: true });
        tx.update(tRef(candidate.token), {
          status: 'paid', buyer_name: buyerName, buyer_lc: buyerName.toLowerCase(),
          buyer_phone: clean(b.buyer_phone, 30), phone_norm: normPhone(b.buyer_phone), buyer_email: clean(b.buyer_email, 120),
          payment_method: method, payment_ref: clean(b.payment_ref, 80), amount_paid: amount,
          paid_at: serverTimestamp(), paid_by: profile.uid, paid_by_name: profile.name, note: clean(b.note, 200),
        });
        tx.update(pRef(candidate.token), { status: 'paid', holder: buyerName.split(/\s+/)[0], paid_at: serverTimestamp() });
      });
    } catch (e) {
      if (e.taken && !b.serial) continue; // someone else grabbed that serial a moment ago — take the next one
      throw e;
    }
    await addLog(candidate.token, 'payment_confirmed', { method, ref: clean(b.payment_ref, 80), amount });
    return fromSnap(await getDoc(tRef(candidate.token)));
  }
  throw err('Busy — please try again');
}

// A brand-new digital serial, numbered after everything already made (e.g. FC5-0501),
// created and marked paid in one step.
async function sellNew(b, buyerName, method, cats) {
  const cref = doc(db, 'categories', b.category_id);
  const token = newToken();
  const t = await runTransaction(db, async (tx) => {
    const cat = (await tx.get(cref)).data();
    const last = cat.last_seq || 0;
    if (!last) throw err(`Generate the printed paper tickets for ${cat.name} in Admin first, so new digital serials don't clash with printed ones`);
    const seq = last + 1;
    const serial = `${codeOf(cat)}-${String(seq).padStart(4, '0')}`;
    const amount = b.amount_paid !== '' && b.amount_paid != null ? Math.round(Number(b.amount_paid)) : cat.price;
    tx.update(cref, { last_seq: seq });
    tx.set(tRef(token), {
      serial, category_id: b.category_id, seq, sk: cat.price * 100000 + seq, status: 'paid', received: false, paper: false,
      created_at: serverTimestamp(),
      buyer_name: buyerName, buyer_lc: buyerName.toLowerCase(),
      buyer_phone: clean(b.buyer_phone, 30), phone_norm: normPhone(b.buyer_phone), buyer_email: clean(b.buyer_email, 120),
      payment_method: method, payment_ref: clean(b.payment_ref, 80), amount_paid: amount,
      paid_at: serverTimestamp(), paid_by: profile.uid, paid_by_name: profile.name, note: clean(b.note, 200),
    });
    tx.set(pRef(token), {
      serial, category_id: b.category_id, status: 'paid', received: false, holder: buyerName.split(/\s+/)[0], paid_at: serverTimestamp(),
    });
    return { amount };
  });
  await addLog(token, 'payment_confirmed', { method, ref: clean(b.payment_ref, 80), amount: t.amount, new_serial: true });
  return fromSnap(await getDoc(tRef(token)));
}

// ------------------------------------------------------------------ admin corrections
const CLEARED = {
  buyer_name: null, buyer_lc: null, buyer_phone: null, phone_norm: null, buyer_email: null, payment_method: null,
  payment_ref: null, amount_paid: null, paid_at: null, paid_by: null, paid_by_name: null, note: null,
  received: false, received_at: null,
};
export async function undoSale(token) {
  statsChanged();
  await runTransaction(db, async (tx) => {
    const t = (await tx.get(tRef(token))).data();
    if (t.status === 'checked_in') throw err('Already used at the gate');
    tx.update(tRef(token), { status: 'unsold', ...CLEARED });
    tx.update(pRef(token), { status: 'unsold', holder: null, paid_at: null, received: false, received_at: null });
  });
  await addLog(token, 'reset_to_unsold');
}
export async function voidTicket(token, reason) {
  statsChanged();
  await runTransaction(db, async (tx) => {
    const t = (await tx.get(tRef(token))).data();
    if (t.status === 'checked_in') throw err('Already used at the gate');
    tx.update(tRef(token), { status: 'void' });
    tx.update(pRef(token), { status: 'void' });
  });
  await addLog(token, 'voided', { reason: clean(reason, 200) });
}

// ------------------------------------------------------------------ gate
export async function gateCheck(ref) {
  const t = await findTicket(ref);
  if (!t) return { verdict: 'invalid', message: 'Ticket not found — possibly fake' };
  const verdict = { void: 'void', unsold: 'unpaid', checked_in: 'used', paid: 'valid' }[t.status];
  const message = {
    void: 'This ticket was cancelled', unpaid: 'No payment recorded for this ticket',
    used: 'Already used to enter', valid: 'Paid — OK to admit',
  }[verdict];
  return { verdict, message, ticket: t };
}
export async function admit(token, ticket = {}) {
  statsChanged();
  // The transaction + rules guarantee a ticket can only go paid → checked_in once,
  // even if two gate phones scan it at the same moment.
  await runTransaction(db, async (tx) => {
    const t = (await tx.get(tRef(token))).data();
    if (t.status !== 'paid') throw err(`Cannot admit: ticket is ${t.status.replace('_', ' ')}`);
    tx.update(tRef(token), {
      status: 'checked_in', checked_in_at: serverTimestamp(), checked_in_by: profile.uid, checked_in_by_name: profile.name,
    });
    tx.update(pRef(token), { status: 'checked_in', checked_in_at: serverTimestamp() });
  });
  await addLog(token, 'checked_in');
  // No re-read: the gate already has the ticket, just stamp it locally (saves a read per guest).
  return { ...ticket, status: 'checked_in', checked_in_at: new Date(), checked_in_by: profile.uid, checked_in_by_name: profile.name };
}
export async function recentAdmits() {
  const s = await getDocs(query(ticketsCol, where('status', '==', 'checked_in'), orderBy('checked_in_at', 'desc'), limit(10)));
  return s.docs.map(fromSnap);
}

// ------------------------------------------------------------------ print & export
export async function ticketsForPrint(categoryId, from, to) {
  const s = await getDocs(query(ticketsCol, where('category_id', '==', categoryId),
    where('seq', '>=', from), where('seq', '<=', to), orderBy('seq')));
  return s.docs.map(fromSnap).filter((t) => t.status !== 'void');
}
export async function exportCsv() {
  const cats = catMap();
  const rows = [];
  let last = null;
  do {
    const s = await getDocs(query(ticketsCol, orderBy('sk'), ...(last ? [startAfter(last)] : []), limit(1000)));
    s.docs.forEach((d) => rows.push(fromSnap(d)));
    last = s.docs.length === 1000 ? s.docs[999] : null;
  } while (last);
  const cols = ['serial', 'category', 'price', 'status', 'buyer_name', 'buyer_phone', 'buyer_email', 'payment_method',
    'payment_ref', 'amount_paid', 'paid_at', 'paid_by_name', 'received_at', 'checked_in_at', 'checked_in_by_name', 'note'];
  const esc = (v) => {
    if (v == null) return '';
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) => cols.map((c) =>
    esc(c === 'category' ? cats[r.category_id]?.name : c === 'price' ? cats[r.category_id]?.price : r[c])).join(','));
  return [cols.join(','), ...lines].join('\n');
}

// ------------------------------------------------------------------ reset (admin)
// Deletes every ticket, public pass and ticket history, and restarts numbering at 0001.
// Keeps staff accounts, event details and the categories (names, prices, codes).
export async function resetAllTicketData(onProgress = () => {}) {
  statsChanged();
  let deleted = 0;
  // Tickets + their public passes, 200 at a time (2 deletes each, batch limit is 500).
  for (;;) {
    const s = await getDocs(query(ticketsCol, limit(200)));
    if (s.empty) break;
    const b = writeBatch(db);
    s.docs.forEach((d) => { b.delete(d.ref); b.delete(pRef(d.id)); });
    await b.commit();
    deleted += s.size;
    onProgress(`Deleted ${deleted} tickets…`);
  }
  // Ticket histories (sub-collections are not deleted with their parent document).
  let logs = 0;
  for (;;) {
    const s = await getDocs(query(collectionGroup(db, 'log'), limit(450)));
    if (s.empty) break;
    const b = writeBatch(db);
    s.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    logs += s.size;
    onProgress(`Deleted ${deleted} tickets, ${logs} history entries…`);
  }
  // Passes with no matching ticket (e.g. from an interrupted reset) can't be listed by
  // design, but they're unreachable without a ticket, so they do no harm.
  const cats = await getCategories();
  await Promise.all(cats.map((c) => updateDoc(doc(db, 'categories', c.id), { last_seq: 0 })));
  cats.forEach((c) => { c.last_seq = 0; });
  return { deleted, logs };
}
