// Security + logic tests for supabase/setup.sql, run against a plain local Postgres that has
// Supabase's roles (anon, authenticated) and a minimal auth schema.
//   DATABASE_URL=postgres://postgres@127.0.0.1:54322/app node --test tests/db.test.js
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:54322/app' });
after(() => pool.end());

const U = {
  admin: '00000000-0000-0000-0000-00000000000a',
  sales: '00000000-0000-0000-0000-00000000000b',
  gate: '00000000-0000-0000-0000-00000000000c',
  off: '00000000-0000-0000-0000-00000000000d',
  stranger: '00000000-0000-0000-0000-00000000000e',
};

// Run one statement as a given user, the way Supabase's API does (role + JWT claims).
async function as(who, sql, params = []) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${who ? 'authenticated' : 'anon'}`);
    if (who) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U[who] || who, role: 'authenticated' })]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return r.rows;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}
const ok = (who, sql, p) => as(who, sql, p);
const no = async (who, sql, p, re) => {
  await assert.rejects(as(who, sql, p), re || /permission|not signed in|already|Cannot|not found/i);
};
const db = (sql, p) => pool.query(sql, p).then((r) => r.rows);

beforeEach(async () => {
  await db('delete from ticket_log where true; delete from tickets where true; delete from staff where true; update categories set last_seq = 0 where true');
  await db('delete from auth.users where true');
  for (const [k, id] of Object.entries(U)) await db('insert into auth.users (id, email) values ($1, $2)', [id, `${k}@x.test`]);
});
async function seedStaff() {
  await db(`insert into staff (id, name, email, role, active) values
    ($1,'Ada','admin@x.test','admin',true), ($2,'Sam','sales@x.test','sales',true),
    ($3,'Gil','gate@x.test','gate',true), ($4,'Old','off@x.test','admin',false)`, [U.admin, U.sales, U.gate, U.off]);
}
const gen = (n, paper = true, cat = 'p2000') => as('admin', 'select generate_tickets($1, $2, $3) as r', [cat, n, paper]).then((r) => r[0].r);
const sale = (extra = {}) => JSON.stringify({ buyer_name: 'Tunde Bello', buyer_phone: '+234 803 000 0000', payment_method: 'Cash', category_id: 'p2000', ...extra });
const tok = (serial) => db('select token from tickets where serial = $1', [serial]).then((r) => r[0].token);

// ---------------------------------------------------------------- first setup
test('first signed-in user becomes admin; nobody after that', async () => {
  assert.equal((await ok(null, 'select needs_setup() as v'))[0].v, true);
  await no(null, 'select first_setup($1)', ['X']);                    // must be signed in
  await ok('stranger', 'select first_setup($1)', ['First Person']);
  assert.equal((await db('select role from staff where id = $1', [U.stranger]))[0].role, 'admin');
  assert.equal((await ok(null, 'select needs_setup() as v'))[0].v, false);
  await no('sales', 'select first_setup($1)', ['Second']);
});

// ---------------------------------------------------------------- public
test('public: reads prices/event, opens one ticket by link, sees no private data', async () => {
  await seedStaff(); await gen(2);
  const t = await tok('FC-0001');
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0001']]);
  assert.equal((await ok(null, 'select count(*)::int as n from categories'))[0].n, 5);
  await ok(null, `select * from settings where id = 'event'`);
  const pass = (await ok(null, 'select get_pass($1) as p', [t]))[0].p;
  assert.equal(pass.serial, 'FC-0001'); assert.equal(pass.status, 'paid'); assert.equal(pass.holder, 'Tunde');
  assert.equal(pass.buyer_phone, undefined); assert.equal(pass.amount_paid, undefined);
  assert.equal((await ok(null, 'select get_pass($1) as p', ['nope']))[0].p, null);
  await no(null, 'select * from tickets');
  await no(null, 'select * from staff');
  await no(null, 'select * from ticket_log');
  assert.equal((await ok('stranger', 'select count(*)::int as n from tickets'))[0].n, 0);   // signed in, not staff: sees nothing
  assert.equal((await ok('stranger', 'select count(*)::int as n from staff'))[0].n, 0);
});

test('public cannot write anything or call staff functions', async () => {
  await seedStaff(); await gen(1);
  const t = await tok('FC-0001');
  await no(null, `update tickets set status = 'paid'`);
  await no(null, `insert into staff values ($1,'x','x','admin',true,now())`, [U.stranger]);
  await no(null, `update categories set price = 1`);
  await no(null, `delete from tickets where true`);
  for (const f of [`sell('{}'::jsonb)`, `admit('${t}')`, 'reset_all_ticket_data()', `generate_tickets('p2000',1,true)`, 'get_stats()']) {
    await no(null, `select ${f}`);
    await no('stranger', `select ${f}`);
    await no('off', `select ${f}`);
  }
  await no('stranger', `update tickets set status = 'paid'`);
  await no('admin', `update tickets set status = 'paid'`);   // even admins only change things through the functions
});

test('buyer confirms receipt only for a paid ticket, once', async () => {
  await seedStaff(); await gen(2);
  const [t1, t2] = [await tok('FC-0001'), await tok('FC-0002')];
  assert.equal((await ok(null, 'select confirm_receipt($1) as v', [t1]))[0].v, false);   // unpaid
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0001']]);
  assert.equal((await ok(null, 'select confirm_receipt($1) as v', [t1]))[0].v, true);
  assert.equal((await ok(null, 'select confirm_receipt($1) as v', [t1]))[0].v, false);   // already
  assert.equal((await db('select received from tickets where token = $1', [t2]))[0].received, false);
});

// ---------------------------------------------------------------- sales
test('sales: paper serial sale accepts the typed forms; never sells twice', async () => {
  await seedStaff(); await gen(3);
  const r = (await ok('sales', 'select * from sell($1::jsonb, $2)', [sale(), ['FC-0002']]))[0];
  assert.equal(r.status, 'paid'); assert.equal(r.paid_by_name, 'Sam'); assert.equal(r.amount_paid, 2000); assert.equal(r.phone_norm, '08030000000');
  await no('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0002']], /already paid/);
  await no('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-9999']], /No ticket with that serial/);
  await no('sales', 'select sell($1::jsonb, $2)', [sale({ buyer_name: ' ' }), ['FC-0003']], /buyer's name/);
  await no('gate', 'select sell($1::jsonb, $2)', [sale(), ['FC-0003']]);
  assert.equal((await db(`select count(*)::int as n from ticket_log where action = 'payment_confirmed'`))[0].n, 1);
});

test('digital sale never uses a printed serial; makes the next number when none are spare', async () => {
  await seedStaff();
  await no('sales', 'select sell($1::jsonb)', [sale({ category_id: 'p5000' })], /Generate the printed paper tickets for Classic/);
  await gen(3, true);                                    // FC-0001..0003 printed
  await gen(2, false);                                   // FC-0004..0005 digital
  const serials = [];
  for (let i = 0; i < 4; i++) serials.push((await ok('sales', 'select (sell($1::jsonb)).serial as s', [sale()]))[0].s);
  assert.deepEqual(serials, ['FC-0004', 'FC-0005', 'FC-0006', 'FC-0007']);
  assert.equal((await db(`select last_seq from categories where id = 'p2000'`))[0].last_seq, 7);
  assert.equal((await db(`select count(*)::int as n from tickets where paper and status = 'unsold'`))[0].n, 3);
  const amt = (await ok('sales', 'select (sell($1::jsonb)).amount_paid as a', [sale({ amount_paid: '1500' })]))[0].a;
  assert.equal(amt, 1500);
});

test('two sellers at the same moment get different serials', async () => {
  await seedStaff(); await gen(1, true); await gen(3, false);
  const rows = await Promise.all([1, 2, 3, 4, 5].map(() => ok('sales', 'select (sell($1::jsonb)).serial as s', [sale()])));
  const got = rows.map((r) => r[0].s).sort();
  assert.equal(new Set(got).size, 5);
  assert.deepEqual(got, ['FC-0002', 'FC-0003', 'FC-0004', 'FC-0005', 'FC-0006']);
});

// ---------------------------------------------------------------- gate
test('gate admits a paid ticket exactly once, even with two phones', async () => {
  await seedStaff(); await gen(2);
  const [t1, t2] = [await tok('FC-0001'), await tok('FC-0002')];
  await no('gate', 'select admit($1)', [t2], /Cannot admit: ticket is unsold/);
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0001']]);
  const res = await Promise.allSettled([as('gate', 'select (admit($1)).status as s', [t1]), as('admin', 'select (admit($1)).status as s', [t1])]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(res.find((r) => r.status === 'rejected').reason.message, /checked in/);
  await no('sales', 'select admit($1)', [t1]);
  assert.equal((await ok('gate', 'select count(*)::int as n from tickets'))[0].n, 2);   // gate can look tickets up
});

// ---------------------------------------------------------------- admin
test('admin: undo sale and void, but a used ticket stays used', async () => {
  await seedStaff(); await gen(3);
  const [t1, t2, t3] = [await tok('FC-0001'), await tok('FC-0002'), await tok('FC-0003')];
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0001']]);
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0002']]);
  await no('sales', 'select undo_sale($1)', [t1]);
  await ok('admin', 'select undo_sale($1)', [t1]);
  const r = (await db('select status, buyer_name, received from tickets where token = $1', [t1]))[0];
  assert.deepEqual(r, { status: 'unsold', buyer_name: null, received: false });
  await ok('gate', 'select admit($1)', [t2]);
  await no('admin', 'select undo_sale($1)', [t2], /Already used/);
  await no('admin', 'select void_ticket($1, $2)', [t2, 'x'], /Already used/);
  await ok('admin', 'select void_ticket($1, $2)', [t3, 'lost']);
  await no('gate', 'select admit($1)', [t3], /void/);
});

test('admin: staff management, cannot lock themselves out', async () => {
  await seedStaff();
  await no('sales', 'select add_staff($1, $2, $3)', [U.stranger, 'New', 'admin']);
  await ok('admin', 'select add_staff($1, $2, $3)', [U.stranger, 'New', 'gate']);
  assert.equal((await db('select email, role from staff where id = $1', [U.stranger]))[0].email, 'stranger@x.test');
  await no('admin', 'select add_staff($1, $2, $3)', [U.stranger, 'New', 'gate'], /already staff/);
  await no('admin', 'select update_staff($1, $2, $3)', [U.admin, 'sales', null], /own admin/);
  await no('admin', 'select update_staff($1, $2, $3)', [U.admin, null, false], /own admin/);
  await ok('admin', 'select update_staff($1, $2, $3)', [U.sales, null, false]);
  assert.equal((await ok('sales', 'select count(*)::int as n from tickets'))[0].n, 0);   // disabled: no tickets
  assert.equal((await ok('sales', 'select count(*)::int as n from staff'))[0].n, 1);   // disabled: only their own row (so the app can say "not active")
  await no('sales', 'select update_staff($1, $2, $3)', [U.sales, null, true]);
  assert.equal((await ok('admin', 'select count(*)::int as n from staff'))[0].n, 5);   // admin sees the list
  assert.equal((await ok('gate', 'select count(*)::int as n from staff'))[0].n, 1);    // others see only themselves
  await ok('admin', 'select set_staff_password($1, $2)', [U.gate, 'newpass123']);
  assert.match((await db('select encrypted_password from auth.users where id = $1', [U.gate]))[0].encrypted_password, /^\$2[ab]\$/);
  await no('sales', 'select set_staff_password($1, $2)', [U.gate, 'hijack123']);
});

test('admin: prices keep their price; code can change only before serials exist', async () => {
  await seedStaff();
  await ok('admin', 'select update_category($1,$2,$3,$4,$5)', ['p5000', 'Classic+', '#000000', 'x', 'C5']);
  assert.equal((await db(`select code from categories where id = 'p5000'`))[0].code, 'C5');
  await no('admin', 'select update_category($1,$2,$3,$4,$5)', ['p5000', 'Classic', '#000', '', 'FC'], /Another price/);
  await gen(1, true, 'p5000');
  await no('admin', 'select update_category($1,$2,$3,$4,$5)', ['p5000', 'Classic', '#000', '', 'FC5'], /can't change/);
  await ok('admin', 'select update_category($1,$2,$3,$4,$5)', ['p5000', 'Classic', '#000', 'y', 'C5']);
  await no('sales', 'select update_category($1,$2,$3,$4,$5)', ['p5000', 'Free', '#000', '', 'C5']);
  await no('sales', 'select save_event($1,$2,$3)', ['x', 'y', 'z']);
  await ok('admin', 'select save_event($1,$2,$3)', ['Food Co Food Festival', 'Sat 20 Dec', 'Lagos']);
  assert.equal((await ok(null, `select venue from settings where id = 'event'`))[0].venue, 'Lagos');
  await db(`update categories set code = 'FC5', name = 'Classic', color = '#F7931E', perks = 'Entry + 1 drink' where id = 'p5000'`);
});

test('generate numbers serials in order with the code; stats add up', async () => {
  await seedStaff();
  assert.deepEqual(await gen(3, true), { created: 3, first: 'FC-0001', last: 'FC-0003' });
  assert.deepEqual(await gen(2, false), { created: 2, first: 'FC-0004', last: 'FC-0005' });
  await no('sales', `select generate_tickets('p2000', 1, true)`);
  await no('admin', `select generate_tickets('p2000', 0, true)`, undefined, /1–2000/);
  await ok('sales', 'select sell($1::jsonb, $2)', [sale({ amount_paid: 2500 }), ['FC-0001']]);
  const st = (await ok('gate', 'select * from get_stats()')).find((r) => r.category_id === 'p2000');
  assert.deepEqual({ ...st, revenue: Number(st.revenue) }, { category_id: 'p2000', unsold: 4, digital_left: 2, paid: 1, checked_in: 0, voided: 0, received: 0, revenue: 2500 });
});

test('reset: admin only; empties tickets and history, keeps staff and prices', async () => {
  await seedStaff(); await gen(5);
  await ok('sales', 'select sell($1::jsonb, $2)', [sale(), ['FC-0001']]);
  await no('sales', 'select reset_all_ticket_data()');
  await no('gate', 'select reset_all_ticket_data()');
  const r = (await ok('admin', 'select reset_all_ticket_data() as r'))[0].r;
  assert.deepEqual(r, { deleted: 5, logs: 1 });
  assert.equal((await db('select count(*)::int as n from tickets'))[0].n, 0);
  assert.equal((await db('select count(*)::int as n from staff'))[0].n, 4);
  assert.deepEqual(await gen(1), { created: 1, first: 'FC-0001', last: 'FC-0001' });
});
