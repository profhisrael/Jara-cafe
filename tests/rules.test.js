// Security-rule tests. Run with: npm run test:rules   (starts the Firestore emulator)
const { test, before, beforeEach, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  initializeTestEnvironment, assertSucceeds, assertFails,
} = require('@firebase/rules-unit-testing');
const {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, serverTimestamp, writeBatch, query, where,
} = require('firebase/firestore');

let env;
const TOKEN = 'TESTTOKEN1234';

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-foodgo',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') },
  });
});
after(() => env.cleanup());

async function seed(ticket = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'meta/setup'), { by: 'admin1' });
    await setDoc(doc(db, 'staff/admin1'), { name: 'Ada', email: 'a@x.com', role: 'admin', active: true });
    await setDoc(doc(db, 'staff/sales1'), { name: 'Sam', email: 's@x.com', role: 'sales', active: true });
    await setDoc(doc(db, 'staff/gate1'), { name: 'Gil', email: 'g@x.com', role: 'gate', active: true });
    await setDoc(doc(db, 'staff/off1'), { name: 'Old', email: 'o@x.com', role: 'admin', active: false });
    await setDoc(doc(db, 'categories/p2000'), { name: 'Access Pass', price: 2000, prefix: 'FG02', color: '#fff', perks: '', last_seq: 1 });
    const base = { serial: 'FG02-0001', category_id: 'p2000', seq: 1, sk: 1, status: 'unsold', received: false, ...ticket };
    await setDoc(doc(db, `tickets/${TOKEN}`), base);
    await setDoc(doc(db, `passes/${TOKEN}`), {
      serial: base.serial, category_id: 'p2000', status: base.status, received: base.received,
    });
  });
}
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const sale = (uid) => ({
  status: 'paid', buyer_name: 'Tunde', buyer_lc: 'tunde', buyer_phone: '0803', phone_norm: '0803', buyer_email: null,
  payment_method: 'Cash', payment_ref: null, amount_paid: 2000, paid_at: serverTimestamp(), paid_by: uid,
  paid_by_name: 'Sam', note: null,
});
const admitPatch = (uid) => ({
  status: 'checked_in', checked_in_at: serverTimestamp(), checked_in_by: uid, checked_in_by_name: 'Gil',
});

// ------------------------------------------------------------------ public access
test('anyone can open a pass by token, but not list passes or read tickets', async () => {
  await seed();
  const db = as(null);
  await assertSucceeds(getDoc(doc(db, `passes/${TOKEN}`)));
  await assertFails(getDocs(collection(db, 'passes')));
  await assertFails(getDoc(doc(db, `tickets/${TOKEN}`)));
  await assertFails(getDocs(collection(db, 'tickets')));
});

test('a buyer cannot mark their own ticket as paid', async () => {
  await seed();
  await assertFails(updateDoc(doc(as(null), `tickets/${TOKEN}`), sale('x')));
  await assertFails(updateDoc(doc(as(null), `passes/${TOKEN}`), { status: 'paid', holder: 'x', paid_at: serverTimestamp() }));
});

test('buyer can confirm receipt of a paid ticket, once', async () => {
  await seed({ status: 'paid' });
  const db = as(null);
  const b = writeBatch(db);
  b.update(doc(db, `passes/${TOKEN}`), { received: true, received_at: serverTimestamp() });
  b.update(doc(db, `tickets/${TOKEN}`), { received: true, received_at: serverTimestamp() });
  await assertSucceeds(b.commit());
  await assertFails(updateDoc(doc(db, `tickets/${TOKEN}`), { received: true, received_at: serverTimestamp() }));
});

test('buyer cannot confirm receipt of an unpaid ticket or sneak in other fields', async () => {
  await seed();
  await assertFails(updateDoc(doc(as(null), `tickets/${TOKEN}`), { received: true, received_at: serverTimestamp() }));
  await env.clearFirestore();
  await seed({ status: 'paid' });
  await assertFails(updateDoc(doc(as(null), `tickets/${TOKEN}`), { received: true, received_at: serverTimestamp(), status: 'checked_in' }));
});

// ------------------------------------------------------------------ sales
test('sales can confirm payment on an unsold ticket', async () => {
  await seed();
  const db = as('sales1');
  await assertSucceeds(updateDoc(doc(db, `tickets/${TOKEN}`), sale('sales1')));
  await assertSucceeds(updateDoc(doc(db, `passes/${TOKEN}`), { status: 'paid', holder: 'Tunde', paid_at: serverTimestamp() }));
});

test('sales cannot sell an already-paid ticket, or record it under someone else', async () => {
  await seed();
  await assertFails(updateDoc(doc(as('sales1'), `tickets/${TOKEN}`), sale('admin1')));
  await env.clearFirestore();
  await seed({ status: 'paid' });
  await assertFails(updateDoc(doc(as('sales1'), `tickets/${TOKEN}`), sale('sales1')));
});

test('sales cannot admit at the gate, generate tickets or add staff', async () => {
  await seed({ status: 'paid' });
  const db = as('sales1');
  await assertFails(updateDoc(doc(db, `tickets/${TOKEN}`), admitPatch('sales1')));
  await assertFails(setDoc(doc(db, 'tickets/NEWTOKEN12345'), { serial: 'FG02-0002', category_id: 'p2000', status: 'unsold', received: false }));
  await assertFails(setDoc(doc(db, 'staff/new1'), { name: 'N', email: 'n@x.com', role: 'admin', active: true }));
  await assertFails(updateDoc(doc(db, 'staff/sales1'), { role: 'admin' }));
});

// ------------------------------------------------------------------ gate
test('gate can admit a paid ticket exactly once', async () => {
  await seed({ status: 'paid' });
  const db = as('gate1');
  await assertSucceeds(updateDoc(doc(db, `tickets/${TOKEN}`), admitPatch('gate1')));
  await assertFails(updateDoc(doc(db, `tickets/${TOKEN}`), admitPatch('gate1')));
});

test('gate cannot admit an unpaid ticket or confirm payments', async () => {
  await seed();
  const db = as('gate1');
  await assertFails(updateDoc(doc(db, `tickets/${TOKEN}`), admitPatch('gate1')));
  await assertFails(updateDoc(doc(db, `tickets/${TOKEN}`), sale('gate1')));
});

test('gate can look tickets up by serial', async () => {
  await seed({ status: 'paid' });
  await assertSucceeds(getDocs(query(collection(as('gate1'), 'tickets'), where('serial', '==', 'FG02-0001'))));
});

// ------------------------------------------------------------------ admin
test('admin can undo a sale or void, but not change a used ticket', async () => {
  await seed({ status: 'paid' });
  const db = as('admin1');
  await assertSucceeds(updateDoc(doc(db, `tickets/${TOKEN}`), { status: 'void' }));
  await env.clearFirestore();
  await seed({ status: 'checked_in' });
  await assertFails(updateDoc(doc(as('admin1'), `tickets/${TOKEN}`), { status: 'paid' }));
});

test('disabled staff are locked out', async () => {
  await seed();
  await assertFails(getDoc(doc(as('off1'), `tickets/${TOKEN}`)));
  await assertFails(getDoc(doc(as('stranger'), `tickets/${TOKEN}`)));
});

test('admin cannot demote or disable themselves', async () => {
  await seed();
  await assertFails(setDoc(doc(as('admin1'), 'staff/admin1'), { name: 'Ada', email: 'a@x.com', role: 'sales', active: true }));
  await assertSucceeds(setDoc(doc(as('admin1'), 'staff/sales1'), { name: 'Sam', email: 's@x.com', role: 'gate', active: true }));
});

// ------------------------------------------------------------------ first-time setup
test('the first user can make themselves admin, nobody after that', async () => {
  const first = as('u1');
  const b = writeBatch(first);
  b.set(doc(first, 'staff/u1'), { name: 'First', email: 'f@x.com', role: 'admin', active: true });
  b.set(doc(first, 'meta/setup'), { by: 'u1' });
  await assertSucceeds(b.commit());

  const second = as('u2');
  const b2 = writeBatch(second);
  b2.set(doc(second, 'staff/u2'), { name: 'Second', email: 's@x.com', role: 'admin', active: true });
  b2.set(doc(second, 'meta/setup'), { by: 'u2' });
  await assertFails(b2.commit());
  await assertFails(setDoc(doc(second, 'staff/u2'), { name: 'Second', email: 's@x.com', role: 'admin', active: true }));
});

test('public can read categories and event settings but not change them', async () => {
  await seed();
  await assertSucceeds(getDoc(doc(as(null), 'categories/p2000')));
  await assertFails(updateDoc(doc(as(null), 'categories/p2000'), { price: 1 }));
  await assertFails(updateDoc(doc(as('sales1'), 'categories/p2000'), { name: 'Free' }));
});

// ------------------------------------------------------------------ reset (admin only)
test('only an admin can delete tickets, passes and ticket history', async () => {
  await seed({ status: 'checked_in' });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `tickets/${TOKEN}/log/l1`), { action: 'checked_in', by: 'gate1' });
  });
  for (const uid of [null, 'sales1', 'gate1', 'off1']) {
    await assertFails(deleteDoc(doc(as(uid), `tickets/${TOKEN}`)));
    await assertFails(deleteDoc(doc(as(uid), `passes/${TOKEN}`)));
    await assertFails(deleteDoc(doc(as(uid), `tickets/${TOKEN}/log/l1`)));
  }
  await assertFails(getDocs(collectionGroup(as('sales1'), 'log')));
  const db = as('admin1');
  await assertSucceeds(getDocs(collectionGroup(db, 'log')));
  await assertSucceeds(deleteDoc(doc(db, `tickets/${TOKEN}/log/l1`)));
  await assertSucceeds(deleteDoc(doc(db, `tickets/${TOKEN}`)));
  await assertSucceeds(deleteDoc(doc(db, `passes/${TOKEN}`)));
});

test('numbering can go back to 0 (reset) but not to any other lower number', async () => {
  await seed();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), 'categories/p2000'), { last_seq: 50 });
  });
  await assertFails(updateDoc(doc(as('admin1'), 'categories/p2000'), { last_seq: 10 }));
  await assertFails(updateDoc(doc(as('sales1'), 'categories/p2000'), { last_seq: 0 }));
  await assertSucceeds(updateDoc(doc(as('admin1'), 'categories/p2000'), { last_seq: 0 }));
});

// ------------------------------------------------------------------ new digital serial during a sale
const newSale = (uid, seq) => ({
  serial: `FG02-${String(seq).padStart(4, '0')}`, category_id: 'p2000', seq, sk: 2000 * 100000 + seq,
  status: 'paid', received: false, paper: false, created_at: serverTimestamp(), ...sale(uid),
});
const newPass = (seq) => ({
  serial: `FG02-${String(seq).padStart(4, '0')}`, category_id: 'p2000', status: 'paid', received: false, holder: 'Tunde', paid_at: serverTimestamp(),
});

test('sales can create the next digital serial while recording a payment', async () => {
  await seed();
  const db = as('sales1');
  const b = writeBatch(db);
  b.update(doc(db, 'categories/p2000'), { last_seq: 2 });
  b.set(doc(db, 'tickets/NEWTOKEN0002'), newSale('sales1', 2));
  b.set(doc(db, 'passes/NEWTOKEN0002'), newPass(2));
  await assertSucceeds(b.commit());
});

test('sales cannot create serials out of order, unpaid, under someone else, or without reserving', async () => {
  await seed();
  const db = as('sales1');
  const tryIt = (bump, seq, data) => {
    const b = writeBatch(db);
    if (bump != null) b.update(doc(db, 'categories/p2000'), { last_seq: bump });
    b.set(doc(db, 'tickets/NEWTOKEN0009'), data);
    return b.commit();
  };
  await assertFails(tryIt(null, 2, newSale('sales1', 2)));              // no reservation
  await assertFails(tryIt(5, 5, newSale('sales1', 5)));                 // skipped numbers
  await assertFails(tryIt(2, 2, newSale('admin1', 2)));                 // recorded as someone else
  await assertFails(tryIt(2, 2, { ...newSale('sales1', 2), status: 'unsold' }));
  await assertFails(tryIt(2, 2, { ...newSale('sales1', 2), paper: true }));
  await assertFails(updateDoc(doc(db, 'categories/p2000'), { last_seq: 2, name: 'Free' }));
  await assertFails(updateDoc(doc(as('gate1'), 'categories/p2000'), { last_seq: 2 }));
  await assertFails(updateDoc(doc(as(null), 'categories/p2000'), { last_seq: 2 }));
});

test('no new digital serial before any tickets are generated for that price', async () => {
  await seed();
  await env.withSecurityRulesDisabled(async (ctx) => { await updateDoc(doc(ctx.firestore(), 'categories/p2000'), { last_seq: 0 }); });
  await assertFails(updateDoc(doc(as('sales1'), 'categories/p2000'), { last_seq: 1 }));
});

test('a public pass for a new serial needs its matching paid ticket in the same write', async () => {
  await seed();
  await assertFails(setDoc(doc(as('sales1'), 'passes/NEWTOKEN0003'), newPass(3)));
});
