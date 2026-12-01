/* FoodGo Tickets — staff app (sell, confirm payment, gate check-in, admin). */
const { esc, naira, when, logo, slip, waPhone, shareText } = window.FG;
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');

let me = null;
let cats = [];

// ------------------------------------------------------------------ api
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { me = null; renderLogin(); throw new Error('Session expired'); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg, err = false) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2800);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { prompt('Copy this:', text); }
}

// ------------------------------------------------------------------ icons
const ICON = {
  home: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  sell: '<path d="M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z"/><path d="M12 9v2m0 2v2"/>',
  gate: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M4 12h16"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  admin: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;

const TABS = [
  { id: 'home', label: 'Home', roles: ['admin', 'sales', 'gate'] },
  { id: 'sell', label: 'Sell', roles: ['admin', 'sales'] },
  { id: 'gate', label: 'Gate', roles: ['admin', 'gate'] },
  { id: 'tickets', label: 'Tickets', roles: ['admin', 'sales', 'gate'] },
  { id: 'admin', label: 'Admin', roles: ['admin'] },
];

// ------------------------------------------------------------------ login
function renderLogin() {
  stopScanner();
  let pin = '';
  app.innerHTML = `
    <div class="login">
      ${logo()}
      <div class="sub">TICKET DESK</div>
      <form id="lf" autocomplete="off">
        <div class="field"><label for="ln">Staff name</label><input id="ln" required autocomplete="username" placeholder="e.g. Admin" /></div>
        <div class="pin-dots" id="dots"></div>
        <div class="keypad" id="kp">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-k="${n}">${n}</button>`).join('')}
          <button type="button" data-k="del" aria-label="Delete">⌫</button>
          <button type="button" data-k="0">0</button>
          <button type="submit" style="background:var(--yellow);color:#111" aria-label="Log in">→</button>
        </div>
      </form>
    </div>`;
  const dots = $('#dots');
  const draw = () => (dots.innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join(''));
  draw();
  $('#ln').value = localStorage.getItem('fg_last_name') || '';
  $('#kp').addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.k;
    if (!k) return;
    pin = k === 'del' ? pin.slice(0, -1) : (pin + k).slice(0, 8);
    draw();
  });
  document.onkeydown = (e) => {
    if (me || document.activeElement === $('#ln')) return;
    if (/^\d$/.test(e.key)) { pin = (pin + e.key).slice(0, 8); draw(); }
    if (e.key === 'Backspace') { pin = pin.slice(0, -1); draw(); }
  };
  $('#lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const name = $('#ln').value.trim();
      me = await api('/api/login', { body: { name, pin } });
      try { localStorage.setItem('fg_last_name', name); } catch {}
      document.onkeydown = null;
      boot();
    } catch (err) {
      pin = ''; draw(); toast(err.message, true);
    }
  });
}

// ------------------------------------------------------------------ shell
function shell(active, content) {
  const tabs = TABS.filter((t) => t.roles.includes(me.role));
  app.innerHTML = `
    <header class="topbar">
      ${logo()}
      <div class="row">
        <div class="who"><b>${esc(me.name)}</b>${esc(me.role)}</div>
        <button class="btn sm ghost" id="logout">Log out</button>
      </div>
    </header>
    <main id="view">${content}</main>
    <nav class="tabbar">
      ${tabs.map((t) => `<a href="#${t.id}" class="${t.id === active ? 'on' : ''}">${icon(t.id === 'tickets' ? 'list' : t.id)}${t.label}</a>`).join('')}
    </nav>`;
  $('#logout').onclick = async () => { await api('/api/logout', { body: {} }).catch(() => {}); me = null; renderLogin(); };
}

async function loadCats() { cats = await api('/api/categories'); return cats; }

// ------------------------------------------------------------------ home
async function viewHome() {
  shell('home', '<p class="muted">Loading…</p>');
  await loadCats();
  const sum = (k) => cats.reduce((a, c) => a + Number(c[k] || 0), 0);
  const sold = sum('paid') + sum('checked_in');
  $('#view').innerHTML = `
    <h1>Overview</h1>
    <div class="stats">
      <div class="stat"><div class="k">Tickets sold</div><div class="v">${sold}</div></div>
      <div class="stat"><div class="k">Revenue</div><div class="v" style="font-size:20px">${naira(sum('revenue'))}</div></div>
      <div class="stat"><div class="k">Receipt confirmed</div><div class="v">${sum('received')}<span class="muted small"> / ${sold}</span></div></div>
      <div class="stat"><div class="k">Checked in</div><div class="v">${sum('checked_in')}<span class="muted small"> / ${sold}</span></div></div>
    </div>
    <h2>By category</h2>
    <div class="card">
      ${cats.map((c) => {
        const total = Number(c.total) || 0;
        const pct = (n) => (total ? (Number(n) / total) * 100 : 0);
        return `
        <div class="cat-row">
          <div class="name"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)} <span class="muted small mono">${esc(c.prefix)}</span></div>
          <div class="price">${naira(c.price)}</div>
          <div class="bar">
            <span style="width:${pct(c.checked_in)}%;background:var(--green)"></span>
            <span style="width:${pct(c.paid)}%;background:${esc(c.color)}"></span>
          </div>
          <div class="legend">
            <span><i class="dot" style="background:var(--green)"></i>${c.checked_in || 0} in</span>
            <span><i class="dot" style="background:${esc(c.color)}"></i>${c.paid || 0} paid, not in</span>
            <span><i class="dot" style="background:#444"></i>${c.unsold || 0} unsold</span>
            <span>${naira(c.revenue)}</span>
          </div>
        </div>`;
      }).join('')}
    </div>
    ${cats.every((c) => !Number(c.total)) && me.role === 'admin'
      ? `<div class="card" style="margin-top:14px"><b>No tickets yet.</b><p class="muted small">Go to <a href="#admin">Admin → Generate tickets</a> to create serial numbers for each category.</p></div>` : ''}
    <div class="row wrap" style="margin-top:16px">
      ${me.role !== 'gate' ? '<a class="btn primary grow" href="#sell">Sell a ticket</a>' : ''}
      ${me.role !== 'sales' ? '<a class="btn green grow" href="#gate">Open gate scanner</a>' : ''}
    </div>`;
}

// ------------------------------------------------------------------ sell / confirm payment
async function viewSell() {
  shell('sell', '<p class="muted">Loading…</p>');
  await loadCats();
  let catId = Number(sessionStorage.getItem('fg_cat')) || null;
  $('#view').innerHTML = `
    <h1>Confirm payment</h1>
    <p class="muted small" style="margin-top:-8px">Record a buyer's payment. They get a digital ticket with a unique serial number and QR code.</p>
    <div class="catpick" id="cp">
      ${cats.map((c) => `
        <button type="button" data-id="${c.id}" style="--c:${esc(c.color)}" ${Number(c.unsold) ? '' : 'disabled'}>
          <div class="p">${naira(c.price)}</div>
          <div class="n">${esc(c.name)}</div>
          <div class="l">${Number(c.unsold) || 0} left</div>
        </button>`).join('')}
    </div>
    <form id="sf" class="card stack" style="margin-top:14px">
      <div class="field"><label for="bn">Buyer's full name *</label><input id="bn" required maxlength="80" autocomplete="off" /></div>
      <div class="field"><label for="bp">Phone (WhatsApp)</label><input id="bp" type="tel" inputmode="tel" placeholder="0803 000 0000" maxlength="30" /></div>
      <div class="field"><label for="be">Email (optional)</label><input id="be" type="email" maxlength="120" /></div>
      <div class="field">
        <label>Paid by *</label>
        <div class="pay-methods">
          ${['Bank transfer', 'POS', 'Cash', 'Online'].map((m, i) => `<label><input type="radio" name="pm" value="${m}" ${i === 0 ? 'checked' : ''}/><span>${m}</span></label>`).join('')}
        </div>
      </div>
      <div class="field"><label for="br">Payment reference / sender name</label><input id="br" maxlength="80" placeholder="Transfer ref, POS slip no…" /></div>
      <details>
        <summary class="muted small" style="cursor:pointer">More options</summary>
        <div class="field" style="margin-top:10px"><label for="bs">Specific serial (for a pre-printed paper ticket)</label><input id="bs" class="mono" placeholder="e.g. FG02-0015 — leave empty to auto-assign" /></div>
        <div class="field"><label for="ba">Amount received (₦)</label><input id="ba" type="number" inputmode="numeric" min="0" placeholder="Defaults to ticket price" /></div>
        <div class="field"><label for="bnote">Note</label><input id="bnote" maxlength="200" /></div>
      </details>
      <button class="btn primary block" id="sb" type="submit">Confirm payment & issue ticket</button>
    </form>`;

  const pick = (id) => {
    catId = id;
    sessionStorage.setItem('fg_cat', id || '');
    document.querySelectorAll('#cp button').forEach((b) => b.classList.toggle('on', Number(b.dataset.id) === id));
    const c = cats.find((x) => x.id === id);
    $('#sb').textContent = c ? `Confirm ${naira(c.price)} payment & issue ticket` : 'Confirm payment & issue ticket';
  };
  $('#cp').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pick(Number(b.dataset.id)); });
  if (catId && cats.find((c) => c.id === catId && Number(c.unsold))) pick(catId); else pick(null);

  $('#sf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const serial = $('#bs').value.trim();
    if (!catId && !serial) return toast('Pick a ticket category first', true);
    const c = cats.find((x) => x.id === catId);
    const method = document.querySelector('input[name=pm]:checked').value;
    const label = serial ? `ticket ${serial}` : `${c.name} (${naira(c.price)})`;
    if (!confirm(`Confirm payment received by ${method} for ${label}?\n\nBuyer: ${$('#bn').value.trim()}`)) return;
    $('#sb').disabled = true;
    try {
      const t = await api('/api/tickets/sell', {
        body: {
          category_id: catId, serial: serial || undefined,
          buyer_name: $('#bn').value, buyer_phone: $('#bp').value, buyer_email: $('#be').value,
          payment_method: method, payment_ref: $('#br').value, amount_paid: $('#ba').value, note: $('#bnote').value,
        },
      });
      showIssued(t);
    } catch (err) { toast(err.message, true); }
    finally { const b = $('#sb'); if (b) b.disabled = false; }
  });
}

function shareButtons(t) {
  const text = shareText(t, t.link);
  const phone = waPhone(t.buyer_phone);
  return `
    <a class="btn wa block" target="_blank" rel="noopener" href="https://wa.me/${phone}?text=${encodeURIComponent(text)}">Send on WhatsApp${phone ? '' : ' (choose chat)'}</a>
    <div class="row">
      ${t.buyer_phone ? `<a class="btn grow" href="sms:${esc(t.buyer_phone)}?&body=${encodeURIComponent(text)}">SMS</a>` : ''}
      ${t.buyer_email ? `<a class="btn grow" href="mailto:${esc(t.buyer_email)}?subject=${encodeURIComponent('Your FoodGo ticket ' + t.serial)}&body=${encodeURIComponent(text)}">Email</a>` : ''}
      <button class="btn grow" data-copy="${esc(t.link)}">Copy link</button>
    </div>
    <a class="btn ghost block" target="_blank" rel="noopener" href="${esc(t.link)}">Open digital ticket</a>`;
}

function showIssued(t) {
  $('#view').innerHTML = `
    <div class="stack">
      <div class="row"><span class="badge checked_in">Payment confirmed</span><span class="muted small">${when(t.paid_at)}</span></div>
      <h1 style="margin:0">Ticket issued to ${esc(t.buyer_name)}</h1>
      ${slip(t)}
      <p class="muted small">Send the ticket link to the buyer. When they open it and tap <b>“I've received my ticket”</b>, it shows as <span class="badge received">received</span> here.</p>
      ${shareButtons(t)}
      <button class="btn primary block" id="again">Sell another ticket</button>
    </div>`;
  $('#again').onclick = () => viewSell();
  wireCopy($('#view'));
  window.scrollTo(0, 0);
}
function wireCopy(root) {
  root.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
}

// ------------------------------------------------------------------ tickets list
const STATUS_FILTERS = [
  ['', 'All'], ['paid', 'Paid'], ['not_received', 'Not yet received'], ['received', 'Received'],
  ['checked_in', 'Checked in'], ['unsold', 'Unsold'], ['void', 'Void'],
];
async function viewTickets() {
  shell('tickets', '<p class="muted">Loading…</p>');
  await loadCats();
  const st = { q: '', status: sessionStorage.getItem('fg_tf') ?? 'paid', category_id: '' };
  $('#view').innerHTML = `
    <h1>Tickets</h1>
    <input id="q" type="search" placeholder="Search serial, name, phone or payment ref" />
    <div class="chips" id="sf" style="margin-top:10px">
      ${STATUS_FILTERS.map(([k, l]) => `<button class="chip ${k === st.status ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}
    </div>
    <div class="chips" id="cf" style="margin-top:6px">
      <button class="chip on" data-k="">All prices</button>
      ${cats.map((c) => `<button class="chip" data-k="${c.id}">${naira(c.price)}</button>`).join('')}
    </div>
    <p class="muted small" id="count"></p>
    <div class="tlist" id="tl"></div>`;

  let timer;
  const load = async () => {
    const qs = new URLSearchParams({ q: st.q, status: st.status, category_id: st.category_id, limit: 300 });
    const rows = await api('/api/tickets?' + qs);
    $('#count').textContent = rows.length === 300 ? 'Showing first 300 — search to narrow down' : `${rows.length} ticket${rows.length === 1 ? '' : 's'}`;
    $('#tl').innerHTML = rows.map((t) => `
      <button class="titem" data-ref="${esc(t.serial)}" style="--c:${esc(t.color)}">
        <span class="stripe"></span>
        <span style="min-width:0">
          <div class="s mono">${esc(t.serial)}</div>
          <div class="b">${t.buyer_name ? esc(t.buyer_name) + (t.buyer_phone ? ' · ' + esc(t.buyer_phone) : '') : '—'}</div>
        </span>
        <span class="r">
          <span class="badge ${t.status}">${t.status.replace('_', ' ')}</span>
          ${t.received_at && t.status === 'paid' ? '<span class="badge received">received</span>' : ''}
        </span>
      </button>`).join('') || '<p class="muted">Nothing here.</p>';
  };
  $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value; load(); }, 250); });
  const chipGroup = (id, key) => $(id).addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    $(id).querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
    st[key] = b.dataset.k;
    if (key === 'status') sessionStorage.setItem('fg_tf', st.status);
    load();
  });
  chipGroup('#sf', 'status'); chipGroup('#cf', 'category_id');
  $('#tl').addEventListener('click', (e) => { const b = e.target.closest('.titem'); if (b) openTicket(b.dataset.ref, load); });
  load();
}

const ACTION_LABEL = {
  generated: 'Serial generated', payment_confirmed: 'Payment confirmed', buyer_confirmed_receipt: 'Buyer confirmed receipt',
  checked_in: 'Checked in at gate', voided: 'Voided', reset_to_unsold: 'Sale undone',
};
async function openTicket(ref, onChange) {
  const t = await api('/api/tickets/lookup?ref=' + encodeURIComponent(ref));
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  const close = () => bg.remove();
  bg.innerHTML = `
    <div class="sheet stack">
      <div class="grab"></div>
      ${slip(t)}
      <div class="row wrap">
        <span class="badge ${t.status}">${t.status.replace('_', ' ')}</span>
        ${t.received_at ? `<span class="badge received">received ${when(t.received_at)}</span>` : ''}
      </div>
      <dl class="kv">
        <dt>Buyer</dt><dd>${esc(t.buyer_name) || '—'}</dd>
        <dt>Phone</dt><dd>${esc(t.buyer_phone) || '—'}</dd>
        ${t.buyer_email ? `<dt>Email</dt><dd>${esc(t.buyer_email)}</dd>` : ''}
        <dt>Payment</dt><dd>${t.paid_at ? `${naira(t.amount_paid)} · ${esc(t.payment_method)}${t.payment_ref ? ' · ' + esc(t.payment_ref) : ''}` : '—'}</dd>
        ${t.paid_at ? `<dt>Confirmed by</dt><dd>${esc(t.paid_by_name)} · ${when(t.paid_at)}</dd>` : ''}
        ${t.checked_in_at ? `<dt>Entered</dt><dd>${when(t.checked_in_at)} · ${esc(t.checked_in_by_name)}</dd>` : ''}
        ${t.note ? `<dt>Note</dt><dd>${esc(t.note)}</dd>` : ''}
      </dl>
      ${t.status === 'paid' || t.status === 'checked_in' ? shareButtons(t) : ''}
      ${t.status === 'unsold' && me.role !== 'gate' ? `<button class="btn primary block" id="sellthis">Sell this ticket</button>` : ''}
      ${me.role === 'admin' && ['paid', 'unsold'].includes(t.status) ? `
        <div class="row">
          ${t.status === 'paid' ? '<button class="btn ghost grow" id="reset">Undo sale</button>' : ''}
          <button class="btn red grow" id="void">Void ticket</button>
        </div>` : ''}
      <h2>History</h2>
      <div class="log">${t.log.map((l) => `<div><b>${ACTION_LABEL[l.action] || esc(l.action)}</b> · ${when(l.at)}${l.staff ? ' · ' + esc(l.staff) : ''}</div>`).join('')}</div>
      <button class="btn block" id="close">Close</button>
    </div>`;
  document.body.appendChild(bg);
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  $('#close', bg).onclick = close;
  wireCopy(bg);
  const sellBtn = $('#sellthis', bg);
  if (sellBtn) sellBtn.onclick = () => { close(); location.hash = '#sell'; setTimeout(() => { const i = $('#bs'); if (i) { i.closest('details').open = true; i.value = t.serial; } }, 300); };
  const reset = $('#reset', bg);
  if (reset) reset.onclick = async () => {
    if (!confirm(`Undo the sale of ${t.serial}? The ticket goes back to unsold and its QR code will show NOT PAID at the gate.`)) return;
    try { await api(`/api/tickets/${t.id}/reset`, { body: {} }); toast('Sale undone'); close(); onChange?.(); } catch (e) { toast(e.message, true); }
  };
  const voidB = $('#void', bg);
  if (voidB) voidB.onclick = async () => {
    const reason = prompt(`Void ${t.serial}? It can never be used. Reason:`);
    if (reason === null) return;
    try { await api(`/api/tickets/${t.id}/void`, { body: { reason } }); toast('Ticket voided'); close(); onChange?.(); } catch (e) { toast(e.message, true); }
  };
}

// ------------------------------------------------------------------ gate
let scanner = null;
let busy = false;
function stopScanner() {
  if (scanner) { const s = scanner; scanner = null; s.stop().then(() => s.clear()).catch(() => {}); }
}
async function viewGate() {
  shell('gate', `
    <h1>Gate check-in</h1>
    <div id="reader"></div>
    <div class="row" style="margin-top:10px">
      <button class="btn green grow" id="startcam">Start camera</button>
    </div>
    <form id="mf" class="row" style="margin-top:12px">
      <input id="mref" class="grow mono" placeholder="Or type serial, e.g. FG05-0012" autocapitalize="characters" />
      <button class="btn primary">Check</button>
    </form>
    <h2>Recently admitted</h2>
    <div class="tlist" id="recent"></div>`);
  busy = false;
  $('#startcam').onclick = startCam;
  $('#mf').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#mref').value.trim(); if (v) check(v); });
  loadRecent();
  if (sessionStorage.getItem('fg_cam') === '1') startCam();
}
async function loadRecent() {
  const rows = await api('/api/gate/recent').catch(() => []);
  const el = $('#recent');
  if (!el) return;
  el.innerHTML = rows.map((t) => `
    <div class="titem" style="--c:${esc(t.color)};cursor:default">
      <span class="stripe"></span>
      <span style="min-width:0"><div class="s mono">${esc(t.serial)}</div><div class="b">${esc(t.buyer_name)} · ${esc(t.category_name)}</div></span>
      <span class="r small muted">${when(t.checked_in_at)}</span>
    </div>`).join('') || '<p class="muted small">No one admitted yet.</p>';
}
async function startCam() {
  if (!window.Html5Qrcode) return toast('Scanner still loading, try again', true);
  if (scanner) return;
  $('#startcam').classList.add('hidden');
  scanner = new Html5Qrcode('reader', { verbose: false });
  try {
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } },
      (text) => { if (!busy) check(text); }, () => {});
    sessionStorage.setItem('fg_cam', '1');
  } catch (e) {
    scanner = null;
    $('#startcam').classList.remove('hidden');
    toast('Camera unavailable: ' + (e?.message || e) + '. Use the serial box instead.', true);
  }
}
function beep(ok) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = ok ? 880 : 220; o.type = ok ? 'sine' : 'square';
    o.connect(g); g.connect(ctx.destination); g.gain.value = 0.15;
    o.start(); o.stop(ctx.currentTime + (ok ? 0.15 : 0.45));
    navigator.vibrate?.(ok ? 80 : [200, 100, 200]);
  } catch {}
}
const VERDICT_TITLE = { valid: 'VALID ✓', used: 'ALREADY USED', unpaid: 'NOT PAID', void: 'CANCELLED', invalid: 'INVALID', admitted: 'ADMITTED ✓' };
async function check(ref) {
  busy = true;
  try { scanner?.pause(true); } catch {}
  let r;
  try { r = await api('/api/gate/check', { body: { ref } }); }
  catch (e) { toast(e.message, true); return resume(); }
  beep(r.verdict === 'valid');
  showVerdict(r.verdict, r);
}
function showVerdict(kind, r) {
  document.querySelectorAll('.verdict').forEach((v) => v.remove());
  const t = r.ticket;
  const el = document.createElement('div');
  el.className = 'verdict ' + kind;
  el.innerHTML = `
    <div class="big">${VERDICT_TITLE[kind]}</div>
    <div class="msg">${esc(kind === 'admitted' ? 'Enjoy the festival!' : r.message)}</div>
    ${t ? `<div class="tk">
      <div class="serial mono">${esc(t.serial)}</div>
      <div style="font-weight:800;margin-top:4px">${esc(t.category_name)} · ${naira(t.price)}</div>
      ${t.buyer_name ? `<div style="margin-top:8px">${esc(t.buyer_name)}${t.buyer_phone ? ' · ' + esc(t.buyer_phone) : ''}</div>` : ''}
      ${kind === 'used' ? `<div style="margin-top:8px">Entered ${when(t.checked_in_at)}${t.checked_in_by_name ? ' · by ' + esc(t.checked_in_by_name) : ''}</div>` : ''}
    </div>` : ''}
    <div class="actions">
      ${kind === 'valid' ? '<button class="btn light" id="admit">ADMIT</button><button class="btn dim" id="cancel">Don\'t admit</button>'
        : '<button class="btn light" id="cancel">Scan next</button>'}
    </div>`;
  document.body.appendChild(el);
  const done = () => { el.remove(); resume(); };
  $('#cancel', el).onclick = done;
  const admit = $('#admit', el);
  if (admit) admit.onclick = async () => {
    admit.disabled = true;
    try {
      const res = await api('/api/gate/admit', { body: { id: t.id } });
      el.remove();
      showVerdict('admitted', { ticket: { ...t, ...res.ticket } });
      loadRecent();
      setTimeout(() => { document.querySelector('.verdict.admitted')?.remove(); resume(); }, 1800);
    } catch (e) { toast(e.message, true); done(); }
  };
}
function resume() {
  busy = false;
  const m = $('#mref'); if (m) m.value = '';
  try { scanner?.resume(); } catch {}
}

// ------------------------------------------------------------------ admin
async function viewAdmin() {
  shell('admin', '<p class="muted">Loading…</p>');
  const [ev, staff] = await Promise.all([api('/api/settings'), api('/api/staff'), loadCats()]);
  $('#view').innerHTML = `
    <h1>Admin</h1>

    <h2>Generate ticket serials</h2>
    <form id="gf" class="card stack">
      <p class="muted small" style="margin:0">Creates new unsold tickets with unique serial numbers and QR codes. Numbers continue from the last one in each category.</p>
      <div class="field"><label for="gc">Category</label>
        <select id="gc">${cats.map((c) => `<option value="${c.id}">${naira(c.price)} — ${esc(c.name)} (${esc(c.prefix)}, ${c.total || 0} made)</option>`).join('')}</select></div>
      <div class="field"><label for="gq">How many?</label><input id="gq" type="number" min="1" max="2000" value="100" inputmode="numeric" /></div>
      <button class="btn primary block">Generate</button>
    </form>

    <h2>Print paper tickets</h2>
    <form id="pf" class="card stack" action="/print" target="_blank">
      <p class="muted small" style="margin:0">A4 sheets, 8 tickets per page, each with its own serial and QR code. Scanning a paper ticket at the gate only works after its payment is confirmed.</p>
      <div class="field"><label for="pc">Category</label>
        <select id="pc" name="category">${cats.map((c) => `<option value="${c.id}">${naira(c.price)} — ${esc(c.name)}</option>`).join('')}</select></div>
      <div class="row">
        <div class="field grow"><label for="pfr">From no.</label><input id="pfr" name="from" type="number" min="1" value="1" inputmode="numeric" /></div>
        <div class="field grow" style="margin-top:0"><label for="pto">To no.</label><input id="pto" name="to" type="number" min="1" value="8" inputmode="numeric" /></div>
      </div>
      <button class="btn block">Open print sheet</button>
    </form>

    <h2>Categories</h2>
    <div class="stack" id="catedit">
      ${cats.map((c) => `
        <form class="card stack" data-id="${c.id}">
          <div class="row"><b class="grow" style="color:${esc(c.color)}">${naira(c.price)}</b><span class="muted small mono">${esc(c.prefix)}-0001</span></div>
          <div class="row">
            <div class="field grow"><label>Name on ticket</label><input name="name" value="${esc(c.name)}" maxlength="40" /></div>
            <div class="field" style="margin-top:0;width:64px"><label>Colour</label><input name="color" type="color" value="${esc(c.color)}" style="padding:4px;height:50px" /></div>
          </div>
          <div class="field"><label>What's included</label><input name="perks" value="${esc(c.perks)}" maxlength="200" /></div>
          <button class="btn sm">Save</button>
        </form>`).join('')}
    </div>

    <h2>Event details</h2>
    <form id="ef" class="card stack">
      <div class="field"><label>Event name</label><input name="name" value="${esc(ev.name)}" /></div>
      <div class="field"><label>Date & time</label><input name="date" value="${esc(ev.date)}" placeholder="Sat 20 Dec 2026 · 12pm" /></div>
      <div class="field"><label>Venue</label><input name="venue" value="${esc(ev.venue)}" /></div>
      <button class="btn sm">Save</button>
    </form>

    <h2>Staff</h2>
    <div class="card stack">
      <p class="muted small" style="margin:0"><b>Sales</b> confirm payments. <b>Gate</b> scan tickets at entry. <b>Admin</b> can do everything.</p>
      ${staff.map((s) => `
        <div class="row" data-sid="${s.id}">
          <div class="grow"><b>${esc(s.name)}</b> <span class="muted small">${esc(s.role)}${s.active ? '' : ' · disabled'}</span></div>
          <button class="btn sm ghost" data-act="pin">PIN</button>
          ${s.id !== me.id ? `<button class="btn sm ghost" data-act="toggle">${s.active ? 'Disable' : 'Enable'}</button>` : ''}
        </div>`).join('')}
      <form id="nf" class="stack" style="border-top:1px solid var(--line);padding-top:12px">
        <b>Add staff</b>
        <div class="row">
          <input name="name" class="grow" placeholder="Name" required maxlength="40" />
          <select name="role" style="width:110px"><option value="sales">Sales</option><option value="gate">Gate</option><option value="admin">Admin</option></select>
        </div>
        <input name="pin" placeholder="4–8 digit PIN" inputmode="numeric" pattern="\\d{4,8}" required />
        <button class="btn sm">Add</button>
      </form>
    </div>

    <h2>Records</h2>
    <a class="btn block" href="/api/export.csv">Download all tickets (CSV)</a>`;

  $('#gf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = cats.find((x) => x.id === Number($('#gc').value));
    const qty = Number($('#gq').value);
    if (!confirm(`Create ${qty} new ${naira(c.price)} tickets?`)) return;
    try {
      const r = await api('/api/tickets/generate', { body: { category_id: c.id, quantity: qty } });
      toast(`Created ${r.created}: ${r.first} → ${r.last}`);
      viewAdmin();
    } catch (err) { toast(err.message, true); }
  });
  document.querySelectorAll('#catedit form').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    try { await api('/api/categories/' + f.dataset.id, { method: 'PUT', body: d }); toast('Saved'); } catch (err) { toast(err.message, true); }
  }));
  $('#ef').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/settings', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Saved'); } catch (err) { toast(err.message, true); }
  });
  $('#nf').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/staff', { body: Object.fromEntries(new FormData(e.target)) }); toast('Staff added'); viewAdmin(); } catch (err) { toast(err.message, true); }
  });
  document.querySelectorAll('[data-sid] button').forEach((b) => (b.onclick = async () => {
    const id = b.closest('[data-sid]').dataset.sid;
    const s = staff.find((x) => String(x.id) === id);
    try {
      if (b.dataset.act === 'pin') {
        const pin = prompt(`New PIN for ${s.name} (4–8 digits):`);
        if (!pin) return;
        await api('/api/staff/' + id, { method: 'PUT', body: { pin } });
        toast('PIN changed');
      } else {
        await api('/api/staff/' + id, { method: 'PUT', body: { active: !s.active } });
        viewAdmin();
      }
    } catch (err) { toast(err.message, true); }
  }));
}

// ------------------------------------------------------------------ router
const VIEWS = { home: viewHome, sell: viewSell, gate: viewGate, tickets: viewTickets, admin: viewAdmin };
function route() {
  if (!me) return renderLogin();
  document.querySelectorAll('.sheet-bg,.verdict').forEach((x) => x.remove());
  let id = location.hash.slice(1) || 'home';
  const tab = TABS.find((t) => t.id === id);
  if (!tab || !tab.roles.includes(me.role)) id = 'home';
  if (id !== 'gate') { stopScanner(); sessionStorage.removeItem('fg_cam'); }
  VIEWS[id]().catch((e) => toast(e.message, true));
}
function boot() {
  if (!location.hash) history.replaceState(null, '', me.role === 'gate' ? '#gate' : me.role === 'sales' ? '#sell' : '#home');
  route();
}
window.addEventListener('hashchange', route);
api('/api/me').then((u) => { me = u; boot(); }).catch(() => {});
