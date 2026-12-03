// Data layer for the staff app. Talks to Supabase. What each person may see or change is
// enforced inside the database (supabase/setup.sql); every change goes through a database
// function that checks the caller's role and does the whole job in one locked step.
import { createClient } from '/vendor/sb.js?v=3';
import { SUPABASE_URL, SUPABASE_KEY, PUBLIC_URL } from '/config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'foodco-auth' },
});

export const DEFAULT_CATEGORIES = [
  { id: 'p2000', name: 'Access Pass', price: 2000, code: 'FC' },
  { id: 'p5000', name: 'Classic', price: 5000, code: 'FC5' },
  { id: 'p13000', name: 'Premium', price: 13000, code: 'FC13' },
  { id: 'p15000', name: 'Gold', price: 15000, code: 'FC15' },
  { id: 'p40000', name: 'VIP', price: 40000, code: 'FC40' },
];

// ------------------------------------------------------------------ utils
const err = (msg) => Object.assign(new Error(msg), { friendly: true });

// Turn a Supabase error into one the screens understand.
function toErr(e) {
  const msg = String(e?.message || e || 'Something went wrong');
  if (/Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(msg) || e?.status >= 500 || e?.status === 0) {
    return Object.assign(new Error('Could not reach the database'), { code: 'unavailable' });
  }
  if (e?.code === 'P0001') return err(msg);                       // our own messages from setup.sql
  if (e?.code === '42501') {
    return Object.assign(new Error(msg), { code: 'permission-denied', friendly: !/^permission denied for/i.test(msg) });
  }
  return Object.assign(new Error(msg), { code: e?.code });
}
function check({ data, error }) {
  if (error) throw toErr(error);
  return data;
}
const rpc = async (fn, args) => check(await sb.rpc(fn, args));

export function ticketLink(token) {
  return `${(PUBLIC_URL || location.origin).replace(/\/$/, '')}/t/${token}`;
}
export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('234')) d = '0' + d.slice(3);
  return d || null;
}
const clean = (s, max = 120) => (s == null ? null : String(s).trim().slice(0, max) || null);
function fromRow(r) {
  if (!r) return null;
  const d = { ...r };
  for (const k of ['paid_at', 'received_at', 'checked_in_at', 'created_at', 'at']) if (d[k]) d[k] = new Date(d[k]);
  return { id: d.token, ...d };
}
// "FC-0120", "fc-120", "FC 120", "FC0120" → the ways that serial could be stored.
function serialForms(ref) {
  const raw = String(ref || '').toUpperCase().replace(/\s+/g, '');
  if (!raw) return [];
  const forms = new Set([raw]);
  const dashed = raw.match(/^([A-Z][A-Z0-9]*)-(\d+)$/);
  if (dashed) forms.add(`${dashed[1]}-${dashed[2].padStart(4, '0')}`);
  const plain = raw.match(/^([A-Z]+)(\d+)$/);
  if (plain) forms.add(`${plain[1]}-${plain[2].padStart(4, '0')}`);
  return [...forms];
}

// Requests can hang on a bad connection, so give up after a while and let the screen explain.
export function withTimeout(promise, ms = 12000) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(Object.assign(
    new Error('Could not reach the database'), { code: 'timeout' })), ms))]);
}

// ------------------------------------------------------------------ auth & staff
let profile = null;
let lastUid = null;
let pendingMsg = null;
let setupInProgress = null; // during first setup the login exists before the staff record does
export function onStaff(cb) {
  const handle = async (session) => {
    const user = session?.user;
    if (!user) {
      profile = null; lastUid = null;
      const m = pendingMsg; pendingMsg = null;
      return cb(null, m);
    }
    if (user.id === lastUid && profile) return; // same person (e.g. token refreshed)
    if (setupInProgress) await setupInProgress.catch(() => {});
    let row;
    // Any error (no connection, project paused…) shows the "can't reach" screen —
    // never sign staff out just because the database didn't answer.
    try { row = check(await withTimeout(sb.from('staff').select('*').eq('id', user.id).maybeSingle())); }
    catch (e) { return cb(null, null, e); }
    if (!row || !row.active) {
      profile = null; lastUid = null;
      pendingMsg = 'This account is not active staff. Ask an admin.';
      await sb.auth.signOut().catch(() => {});
      return;
    }
    lastUid = user.id;
    profile = { uid: user.id, ...row };
    cb(profile);
  };
  // Supabase asks that no other Supabase calls run inside this callback, so defer them.
  const { data } = sb.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
    setTimeout(() => handle(session), 0);
  });
  return () => data.subscription.unsubscribe();
}
export const me = () => profile;

function authErr(e) {
  const m = String(e?.message || '');
  if (e?.code === 'invalid_credentials' || /invalid login/i.test(m)) return err('Wrong email or password');
  if (e?.code === 'email_not_confirmed' || /not confirmed/i.test(m)) {
    return err('This login is waiting for email confirmation. In Supabase, turn off "Confirm email" (Authentication → Sign In / Providers → Email).');
  }
  if (e?.code === 'user_already_exists' || /already registered|already exists/i.test(m)) return err('That email already has a login');
  if (e?.code === 'weak_password' || /password should be|at least 6/i.test(m)) return err('Password must be at least 6 characters');
  if (e?.status === 429) return err('Too many attempts. Wait a few minutes and try again.');
  if (e?.code === 'signup_disabled') return err('Sign-ups are turned off in Supabase (Authentication → Sign In / Providers → "Allow new users to sign up").');
  return toErr(e);
}
export async function login(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw authErr(error);
}
export const logout = () => sb.auth.signOut();
export async function changeMyPassword(current, next) {
  const { data: { user } } = await sb.auth.getUser();
  const { error: e1 } = await sb.auth.signInWithPassword({ email: user.email, password: current });
  if (e1) throw e1.status === 429 ? authErr(e1) : err('Your current password is wrong');
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) throw error.code === 'same_password' ? err('Choose a different password from your current one') : authErr(error);
}

export async function needsSetup() {
  return check(await withTimeout(sb.rpc('needs_setup')));
}
export function runFirstSetup(name, email, password) {
  setupInProgress = doFirstSetup(name, email, password);
  return setupInProgress.finally(() => { setupInProgress = null; });
}
async function doFirstSetup(name, email, password) {
  email = email.trim();
  let { data, error } = await sb.auth.signUp({ email, password });
  // Signed up earlier but setup didn't finish (e.g. connection dropped)? Just sign in.
  if (error && authErr(error).message === 'That email already has a login') {
    ({ data, error } = await sb.auth.signInWithPassword({ email, password }));
  }
  if (error) throw authErr(error);
  if (!data.session) throw err('Turn off "Confirm email" in Supabase (Authentication → Sign In / Providers → Email), then try again.');
  await rpc('first_setup', { p_name: name });
}

export async function listStaff() {
  const rows = check(await sb.from('staff').select('*').order('name'));
  return rows.map((s) => ({ uid: s.id, ...s }));
}
export async function addStaff({ name, email, role, password }) {
  // Creating a login signs that person in, so do it on a separate, throwaway client.
  const tmp = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'foodco-tmp' },
  });
  const { data, error } = await tmp.auth.signUp({ email: email.trim(), password });
  if (error) throw authErr(error);
  if (!data.user?.id || (data.user.identities && data.user.identities.length === 0)) throw err('That email already has a login');
  await tmp.auth.signOut().catch(() => {});
  await rpc('add_staff', { p_uid: data.user.id, p_name: clean(name, 40), p_role: role });
}
export const updateStaff = (uid, patch) => rpc('update_staff', {
  p_uid: uid, p_role: patch.role ?? null, p_active: patch.active ?? null,
});
export const setStaffPassword = (uid, password) => rpc('set_staff_password', { p_uid: uid, p_password: password });

// ------------------------------------------------------------------ settings & categories
export async function getEvent() {
  const row = check(await sb.from('settings').select('*').eq('id', 'event').maybeSingle());
  return row || { name: 'Food Co Food Festival', date: '', venue: '' };
}
export const saveEvent = (e) => rpc('save_event', { p_name: clean(e.name) || '', p_date: clean(e.date) || '', p_venue: clean(e.venue) || '' });

let catCache = [];
// The serial code printed before the number (e.g. FC in FC-0120).
export const codeOf = (c) => c.code || c.prefix;
export const catMap = () => Object.fromEntries(catCache.map((c) => [c.id, c]));
export async function getCategories() {
  const rows = check(await sb.from('categories').select('*').order('price'));
  catCache = rows.map((c) => ({ ...c, prefix: c.code }));
  return catCache;
}
export const updateCategory = (id, { name, color, perks, code }) => rpc('update_category', {
  p_id: id, p_name: name, p_color: color, p_perks: perks, p_code: code ?? null,
});
export async function adoptDefaultCodes() {} // kept for the Admin screen; codes are set by setup.sql

// Counts per price, in one request.
export function statsChanged() {}
export async function getStats() {
  const [cats, stats] = await Promise.all([getCategories(), rpc('get_stats')]);
  const by = Object.fromEntries(stats.map((s) => [s.category_id, s]));
  for (const c of cats) {
    const s = by[c.id] || {};
    const n = (k) => Number(s[k] || 0);
    Object.assign(c, {
      unsold: n('unsold'), digital_left: n('digital_left'), paper_left: n('unsold') - n('digital_left'),
      paid: n('paid'), checked_in: n('checked_in'), void: n('voided'), received: n('received'),
      total: n('unsold') + n('paid') + n('checked_in') + n('voided'), revenue: n('revenue'),
    });
  }
  return cats;
}

// ------------------------------------------------------------------ generate serials
export const generate = (categoryId, qty, paper = false) => rpc('generate_tickets', {
  p_category: categoryId, p_qty: Math.floor(qty), p_paper: !!paper,
});

// ------------------------------------------------------------------ find & list
export async function findTicket(ref) {
  ref = String(ref || '').trim();
  const m = ref.match(/\/t\/([A-Za-z0-9_-]+)/);
  if (m) ref = m[1];
  if (!ref) return null;
  if (/^[A-Za-z0-9]{8,32}$/.test(ref)) {
    const row = check(await sb.from('tickets').select('*').eq('token', ref).maybeSingle());
    if (row) return fromRow(row);
  }
  const forms = serialForms(ref);
  if (!forms.length) return null;
  const rows = check(await sb.from('tickets').select('*').in('serial', forms).limit(1));
  return fromRow(rows[0]);
}

export async function listTickets({ status = '', categoryId = '', q = '', after = null, pageSize = 50 } = {}) {
  q = q.trim();
  const from = Number(after) || 0;
  let qb = sb.from('tickets').select('*');
  if (q) {
    if (/^[A-Za-z][A-Za-z0-9]*[-\s]?\d+$/.test(q) && /\d/.test(q)) {
      const t = await findTicket(q);
      return { rows: t ? [t] : [], last: null };
    }
    if (/^[\d\s+()-]{5,}$/.test(q)) qb = qb.eq('phone_norm', normPhone(q)).order('sk');
    else qb = qb.ilike('buyer_name', `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`).order('buyer_name').order('sk');
  } else {
    if (categoryId) qb = qb.eq('category_id', categoryId);
    if (status === 'received') qb = qb.eq('received', true);
    else if (status === 'not_received') qb = qb.eq('status', 'paid').eq('received', false);
    else if (status) qb = qb.eq('status', status);
    qb = qb.order('sk');
  }
  const rows = check(await qb.range(from, from + pageSize - 1));
  return { rows: rows.map(fromRow), last: rows.length === pageSize ? from + pageSize : null };
}

export async function ticketLog(token) {
  const rows = check(await sb.from('ticket_log').select('*').eq('token', token).order('at', { ascending: false }).limit(30));
  return rows.map(fromRow);
}

// ------------------------------------------------------------------ sell / confirm payment
// Paper ticket: pass b.serial. Digital: pass b.category_id — the database gives the next free
// digital serial (never a printed one), or makes the next number if none are spare.
export async function sell(b) {
  const buyerName = clean(b.buyer_name, 80);
  if (!buyerName) throw err("Enter the buyer's name");
  if (!clean(b.payment_method, 30)) throw err('Choose how they paid');
  const forms = b.serial ? serialForms(b.serial) : null;
  if (b.serial && !forms.length) throw err('No ticket with that serial');
  const row = await rpc('sell', {
    p: {
      category_id: b.category_id || null, buyer_name: buyerName, buyer_phone: clean(b.buyer_phone, 30),
      buyer_email: clean(b.buyer_email, 120), payment_method: clean(b.payment_method, 30),
      payment_ref: clean(b.payment_ref, 80), amount_paid: b.amount_paid === '' || b.amount_paid == null ? null : String(b.amount_paid),
      note: clean(b.note, 200),
    },
    p_serials: forms,
  });
  return fromRow(row);
}

// ------------------------------------------------------------------ admin corrections
export const undoSale = (token) => rpc('undo_sale', { p_token: token });
export const voidTicket = (token, reason) => rpc('void_ticket', { p_token: token, p_reason: clean(reason, 200) });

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
// The database only allows paid → checked in, once, even if two gate phones scan together.
export async function admit(token) {
  return fromRow(await rpc('admit', { p_token: token }));
}
export async function recentAdmits() {
  const rows = check(await sb.from('tickets').select('*').eq('status', 'checked_in')
    .order('checked_in_at', { ascending: false }).limit(10));
  return rows.map(fromRow);
}

// ------------------------------------------------------------------ print & export
// The API returns at most 1000 rows per request, so read in pages.
async function allRows(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = check(await build().range(from, from + 999));
    out.push(...rows.map(fromRow));
    if (rows.length < 1000) return out;
  }
}
export async function ticketsForPrint(categoryId, from, to) {
  const rows = await allRows(() => sb.from('tickets').select('*').eq('category_id', categoryId)
    .gte('seq', from).lte('seq', to).order('seq'));
  return rows.filter((t) => t.status !== 'void');
}
export async function exportCsv() {
  const cats = catMap();
  const rows = await allRows(() => sb.from('tickets').select('*').order('sk'));
  const cols = ['serial', 'category', 'price', 'paper', 'status', 'buyer_name', 'buyer_phone', 'buyer_email', 'payment_method',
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
// Deletes every ticket, sale and ticket history, and restarts numbering at 0001.
// Keeps staff accounts, event details and prices.
export async function resetAllTicketData(onProgress = () => {}) {
  onProgress('Deleting…');
  const r = await rpc('reset_all_ticket_data');
  await getCategories();
  return r;
}
