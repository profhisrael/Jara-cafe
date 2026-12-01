process.removeAllListeners('warning'); // silence node:sqlite experimental warning
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const QRCode = require('qrcode');
const { db, tx, hashPin, checkPin, getSetting, setSetting } = require('./db');

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '100kb' }));

const PUBLIC = path.join(__dirname, '..', 'public');
const SECRET = getSetting('session_secret');
const SESSION_DAYS = 3;

// ---------------------------------------------------------------- auth
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const good = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (data.exp < Date.now()) return null;
  return data;
}
function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
function currentStaff(req) {
  const s = verify(readCookie(req, 'fg_session'));
  if (!s) return null;
  return db.prepare('SELECT id,name,role FROM staff WHERE id=? AND active=1').get(s.id) || null;
}
const ROLE_RANK = { gate: 1, sales: 2, admin: 3 };
function need(...roles) {
  return (req, res, next) => {
    const staff = currentStaff(req);
    if (!staff) return res.status(401).json({ error: 'Please log in' });
    if (roles.length && !roles.includes(staff.role) && staff.role !== 'admin') {
      return res.status(403).json({ error: 'Your role cannot do this' });
    }
    req.staff = staff;
    next();
  };
}

// crude brute-force guard for PIN login
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  attempts.set(ip, a);
  return a.length >= 10;
}

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
  const { name, pin } = req.body || {};
  const row = db.prepare('SELECT * FROM staff WHERE lower(name)=lower(?) AND active=1').get(String(name || '').trim());
  if (!row || !checkPin(pin || '', row.pin_hash)) {
    attempts.get(ip).push(Date.now());
    return res.status(401).json({ error: 'Wrong name or PIN' });
  }
  const token = sign({ id: row.id, exp: Date.now() + SESSION_DAYS * 864e5 });
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `fg_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  res.json({ id: row.id, name: row.name, role: row.role });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'fg_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  const staff = currentStaff(req);
  if (!staff) return res.status(401).json({ error: 'Not logged in' });
  res.json(staff);
});

// ---------------------------------------------------------------- helpers
const TICKET_SELECT = `
  SELECT t.*, c.name AS category_name, c.price, c.prefix, c.color, c.perks,
         ps.name AS paid_by_name, gs.name AS checked_in_by_name
  FROM tickets t
  JOIN categories c ON c.id = t.category_id
  LEFT JOIN staff ps ON ps.id = t.paid_by
  LEFT JOIN staff gs ON gs.id = t.checked_in_by`;

function log(ticketId, action, staffId, detail) {
  db.prepare('INSERT INTO ticket_log(ticket_id,action,staff_id,detail) VALUES(?,?,?,?)')
    .run(ticketId, action, staffId ?? null, detail ? JSON.stringify(detail) : null);
}
function newToken() {
  // 12 chars, URL-safe, unguessable — this is what the QR code carries
  return crypto.randomBytes(9).toString('base64url');
}
function findTicket(ref) {
  ref = String(ref || '').trim();
  // accept a full ticket URL, a bare token, or a serial number
  const m = ref.match(/\/t\/([A-Za-z0-9_-]+)/);
  if (m) ref = m[1];
  return (
    db.prepare(`${TICKET_SELECT} WHERE t.token = ?`).get(ref) ||
    db.prepare(`${TICKET_SELECT} WHERE upper(t.serial) = upper(?)`).get(ref) ||
    null
  );
}
function baseUrl(req) {
  return process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}
function clean(s, max = 120) {
  return s == null ? null : String(s).trim().slice(0, max) || null;
}
function eventInfo() {
  return {
    name: getSetting('event_name'),
    date: getSetting('event_date'),
    venue: getSetting('event_venue'),
  };
}

// ---------------------------------------------------------------- categories & settings
app.get('/api/categories', need(), (req, res) => {
  const rows = db.prepare(`
    SELECT c.*,
      COUNT(t.id) AS total,
      SUM(t.status='unsold') AS unsold,
      SUM(t.status='paid') AS paid,
      SUM(t.status='checked_in') AS checked_in,
      SUM(t.status='void') AS void,
      SUM(t.received_at IS NOT NULL) AS received,
      COALESCE(SUM(CASE WHEN t.status IN ('paid','checked_in') THEN t.amount_paid END),0) AS revenue
    FROM categories c LEFT JOIN tickets t ON t.category_id = c.id
    GROUP BY c.id ORDER BY c.price`).all();
  res.json(rows);
});
app.put('/api/categories/:id', need('admin'), (req, res) => {
  const { name, color, perks } = req.body || {};
  db.prepare('UPDATE categories SET name=COALESCE(?,name), color=COALESCE(?,color), perks=COALESCE(?,perks) WHERE id=?')
    .run(clean(name, 40), clean(color, 9), perks == null ? null : String(perks).slice(0, 200), req.params.id);
  res.json({ ok: true });
});
app.get('/api/settings', need(), (req, res) => res.json(eventInfo()));
app.put('/api/settings', need('admin'), (req, res) => {
  for (const k of ['name', 'date', 'venue']) {
    if (req.body?.[k] != null) setSetting(`event_${k}`, String(req.body[k]).slice(0, 120));
  }
  res.json(eventInfo());
});

// ---------------------------------------------------------------- ticket generation
app.post('/api/tickets/generate', need('admin'), (req, res) => {
  const categoryId = Number(req.body?.category_id);
  const qty = Math.floor(Number(req.body?.quantity));
  const cat = db.prepare('SELECT * FROM categories WHERE id=?').get(categoryId);
  if (!cat) return res.status(400).json({ error: 'Pick a ticket category' });
  if (!(qty >= 1 && qty <= 2000)) return res.status(400).json({ error: 'Quantity must be 1–2000' });

  const created = tx(() => {
    const last = db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM tickets WHERE category_id=?').get(cat.id).m;
    const ins = db.prepare('INSERT INTO tickets(serial,token,category_id,seq) VALUES(?,?,?,?)');
    const out = [];
    for (let i = 1; i <= qty; i++) {
      const seq = last + i;
      const serial = `${cat.prefix}-${String(seq).padStart(4, '0')}`;
      const r = ins.run(serial, newToken(), cat.id, seq);
      log(r.lastInsertRowid, 'generated', req.staff.id);
      out.push(serial);
    }
    return out;
  });
  res.json({ created: created.length, first: created[0], last: created[created.length - 1] });
});

// ---------------------------------------------------------------- listing & lookup
app.get('/api/tickets', need(), (req, res) => {
  const where = [];
  const args = [];
  if (req.query.category_id) { where.push('t.category_id = ?'); args.push(Number(req.query.category_id)); }
  if (req.query.status === 'received') where.push("t.received_at IS NOT NULL");
  else if (req.query.status === 'not_received') where.push("t.status='paid' AND t.received_at IS NULL");
  else if (req.query.status) { where.push('t.status = ?'); args.push(String(req.query.status)); }
  if (req.query.q) {
    where.push('(t.serial LIKE ? OR t.buyer_name LIKE ? OR t.buyer_phone LIKE ? OR t.payment_ref LIKE ?)');
    const q = `%${String(req.query.q).trim()}%`;
    args.push(q, q, q, q);
  }
  const limit = Math.min(Number(req.query.limit) || 100, 3000);
  const offset = Number(req.query.offset) || 0;
  const sql = `${TICKET_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY c.price, t.seq LIMIT ? OFFSET ?`;
  res.json(db.prepare(sql).all(...args, limit, offset));
});

app.get('/api/tickets/lookup', need(), (req, res) => {
  const t = findTicket(req.query.ref);
  if (!t) return res.status(404).json({ error: 'No ticket matches that code' });
  t.log = db.prepare(`SELECT l.action, l.detail, l.at, s.name AS staff FROM ticket_log l
    LEFT JOIN staff s ON s.id=l.staff_id WHERE ticket_id=? ORDER BY l.id DESC`).all(t.id);
  t.link = `${baseUrl(req)}/t/${t.token}`;
  res.json(t);
});

// ---------------------------------------------------------------- payment confirmation
app.post('/api/tickets/sell', need('sales'), (req, res) => {
  // Confirm payment: either a specific serial, or the next unsold ticket in a category.
  const b = req.body || {};
  const buyerName = clean(b.buyer_name, 80);
  if (!buyerName) return res.status(400).json({ error: "Enter the buyer's name" });
  const method = clean(b.payment_method, 30);
  if (!method) return res.status(400).json({ error: 'Choose how they paid' });

  try {
    const ticket = tx(() => {
      let t;
      if (b.serial) {
        t = findTicket(b.serial);
        if (!t) throw httpErr(404, 'No ticket with that serial');
        if (t.status !== 'unsold') throw httpErr(409, `${t.serial} is already ${t.status.replace('_', ' ')}`);
      } else {
        t = db.prepare(`${TICKET_SELECT} WHERE t.category_id=? AND t.status='unsold' ORDER BY t.seq LIMIT 1`)
          .get(Number(b.category_id));
        if (!t) throw httpErr(409, 'No unsold tickets left in this category — generate more first');
      }
      const amount = b.amount_paid != null && b.amount_paid !== '' ? Math.round(Number(b.amount_paid)) : t.price;
      db.prepare(`UPDATE tickets SET status='paid', buyer_name=?, buyer_phone=?, buyer_email=?,
        payment_method=?, payment_ref=?, amount_paid=?, paid_at=datetime('now'), paid_by=?, note=?
        WHERE id=? AND status='unsold'`).run(
        buyerName, clean(b.buyer_phone, 30), clean(b.buyer_email, 120), method,
        clean(b.payment_ref, 80), amount, req.staff.id, clean(b.note, 200), t.id);
      log(t.id, 'payment_confirmed', req.staff.id, { method, ref: clean(b.payment_ref, 80), amount });
      return db.prepare(`${TICKET_SELECT} WHERE t.id=?`).get(t.id);
    });
    ticket.link = `${baseUrl(req)}/t/${ticket.token}`;
    res.json(ticket);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post('/api/tickets/:id/void', need('admin'), (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status === 'checked_in') return res.status(409).json({ error: 'Already used at the gate' });
  db.prepare("UPDATE tickets SET status='void' WHERE id=?").run(t.id);
  log(t.id, 'voided', req.staff.id, { reason: clean(req.body?.reason, 200), was: t.status });
  res.json({ ok: true });
});

app.post('/api/tickets/:id/reset', need('admin'), (req, res) => {
  // Undo a sale entered by mistake (ticket returns to unsold, buyer details cleared).
  const t = db.prepare('SELECT * FROM tickets WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status === 'checked_in') return res.status(409).json({ error: 'Already used at the gate' });
  db.prepare(`UPDATE tickets SET status='unsold', buyer_name=NULL, buyer_phone=NULL, buyer_email=NULL,
    payment_method=NULL, payment_ref=NULL, amount_paid=NULL, paid_at=NULL, paid_by=NULL,
    received_at=NULL, note=NULL WHERE id=?`).run(t.id);
  log(t.id, 'reset_to_unsold', req.staff.id, { was: t.status, buyer: t.buyer_name });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- gate check-in
app.post('/api/gate/check', need('gate'), (req, res) => {
  const t = findTicket(req.body?.ref);
  if (!t) return res.json({ verdict: 'invalid', message: 'Ticket not found — possibly fake' });
  const base = {
    ticket: {
      id: t.id, serial: t.serial, category_name: t.category_name, price: t.price, color: t.color,
      buyer_name: t.buyer_name, buyer_phone: t.buyer_phone, status: t.status,
      paid_at: t.paid_at, checked_in_at: t.checked_in_at, checked_in_by_name: t.checked_in_by_name,
    },
  };
  if (t.status === 'void') return res.json({ ...base, verdict: 'void', message: 'This ticket was cancelled' });
  if (t.status === 'unsold') return res.json({ ...base, verdict: 'unpaid', message: 'No payment recorded for this ticket' });
  if (t.status === 'checked_in') return res.json({ ...base, verdict: 'used', message: 'Already used to enter' });
  res.json({ ...base, verdict: 'valid', message: 'Paid — OK to admit' });
});

app.post('/api/gate/admit', need('gate'), (req, res) => {
  const id = Number(req.body?.id);
  const r = db.prepare(`UPDATE tickets SET status='checked_in', checked_in_at=datetime('now'), checked_in_by=?
    WHERE id=? AND status='paid'`).run(req.staff.id, id);
  if (r.changes !== 1) {
    const t = db.prepare(`${TICKET_SELECT} WHERE t.id=?`).get(id);
    return res.status(409).json({ error: t ? `Cannot admit: ticket is ${t.status.replace('_', ' ')}` : 'Not found' });
  }
  log(id, 'checked_in', req.staff.id);
  res.json({ ok: true, ticket: db.prepare(`${TICKET_SELECT} WHERE t.id=?`).get(id) });
});

app.get('/api/gate/recent', need('gate'), (req, res) => {
  res.json(db.prepare(`${TICKET_SELECT} WHERE t.status='checked_in' ORDER BY t.checked_in_at DESC LIMIT 15`).all());
});

// ---------------------------------------------------------------- staff
app.get('/api/staff', need('admin'), (req, res) => {
  res.json(db.prepare('SELECT id,name,role,active,created_at FROM staff ORDER BY id').all());
});
app.post('/api/staff', need('admin'), (req, res) => {
  const name = clean(req.body?.name, 40);
  const role = req.body?.role;
  const pin = String(req.body?.pin || '');
  if (!name || !ROLE_RANK[role] || !/^\d{4,8}$/.test(pin)) {
    return res.status(400).json({ error: 'Need a name, role and a 4–8 digit PIN' });
  }
  try {
    db.prepare('INSERT INTO staff(name,role,pin_hash) VALUES(?,?,?)').run(name, role, hashPin(pin));
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: 'A staff member with that name already exists' });
  }
});
app.put('/api/staff/:id', need('admin'), (req, res) => {
  const { pin, active, role } = req.body || {};
  const id = Number(req.params.id);
  if (pin != null) {
    if (!/^\d{4,8}$/.test(String(pin))) return res.status(400).json({ error: 'PIN must be 4–8 digits' });
    db.prepare('UPDATE staff SET pin_hash=? WHERE id=?').run(hashPin(pin), id);
  }
  if (id === req.staff.id && (active === false || (role && role !== 'admin'))) {
    return res.status(400).json({ error: "You can't disable or demote yourself" });
  }
  if (active != null) db.prepare('UPDATE staff SET active=? WHERE id=?').run(active ? 1 : 0, id);
  if (role && ROLE_RANK[role]) db.prepare('UPDATE staff SET role=? WHERE id=?').run(role, id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- export
app.get('/api/export.csv', need('admin'), (req, res) => {
  const rows = db.prepare(`${TICKET_SELECT} ORDER BY c.price, t.seq`).all();
  const cols = ['serial', 'category_name', 'price', 'status', 'buyer_name', 'buyer_phone', 'buyer_email',
    'payment_method', 'payment_ref', 'amount_paid', 'paid_at', 'paid_by_name', 'received_at',
    'checked_in_at', 'checked_in_by_name', 'note'];
  const esc = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // guard against spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="foodgo-tickets-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

// ---------------------------------------------------------------- public: digital ticket slip
app.get('/api/public/ticket/:token', (req, res) => {
  const t = db.prepare(`${TICKET_SELECT} WHERE t.token=?`).get(req.params.token);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  res.json({
    serial: t.serial, category_name: t.category_name, price: t.price, color: t.color, perks: t.perks,
    status: t.status, buyer_name: t.buyer_name, paid_at: t.paid_at, received_at: t.received_at,
    checked_in_at: t.checked_in_at, event: eventInfo(),
  });
});
app.post('/api/public/ticket/:token/received', (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE token=?').get(req.params.token);
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  if (t.status === 'unsold' || t.status === 'void') {
    return res.status(409).json({ error: 'This ticket has no confirmed payment yet' });
  }
  if (!t.received_at) {
    db.prepare("UPDATE tickets SET received_at=datetime('now') WHERE id=?").run(t.id);
    log(t.id, 'buyer_confirmed_receipt', null, { ip: req.ip });
  }
  res.json({ ok: true });
});
app.get('/qr/:token.svg', async (req, res) => {
  const t = db.prepare('SELECT token FROM tickets WHERE token=?').get(req.params.token);
  if (!t) return res.status(404).end();
  const svg = await QRCode.toString(`${baseUrl(req)}/t/${t.token}`, {
    type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#000000', light: '#ffffff' },
  });
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

function httpErr(status, message) {
  return Object.assign(new Error(message), { status });
}

// ---------------------------------------------------------------- static pages
app.get('/vendor/html5-qrcode.min.js', (req, res) =>
  res.sendFile(require.resolve('html5-qrcode/html5-qrcode.min.js')));
app.get('/t/:token', (req, res) => res.sendFile(path.join(PUBLIC, 'ticket.html')));
app.get('/print', (req, res) => res.sendFile(path.join(PUBLIC, 'print.html')));
app.use(express.static(PUBLIC, { extensions: ['html'] }));
app.get('/{*splat}', (req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`FoodGo tickets running on http://localhost:${PORT}`));
}
module.exports = app;
