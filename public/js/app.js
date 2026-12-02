/* Food Co Tickets — staff app (sell, confirm payment, gate check-in, admin). */
import { esc, naira, when, logo, slip, waPhone, shareText, ticketUrl } from '/js/common.js';
import * as S from '/js/store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
let me = null;
let cats = [];
const catOf = (t) => cats.find((c) => c.id === t.category_id) || { name: '?', price: 0, color: '#888' };

// ------------------------------------------------------------------ ui helpers
function toast(msg, err = false) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
function fail(e) {
  console.error(e);
  // A missing Firestore index: Firebase's error carries a one-click link that creates it.
  const indexUrl = e.code === 'failed-precondition' && (String(e.message).match(/https:\/\/console\.firebase\.google\.com\/\S+/) || [])[0];
  if (indexUrl) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = 'toast err';
    el.innerHTML = `This screen needs a database index. <a href="${esc(indexUrl)}" target="_blank" rel="noopener" style="color:#fff;text-decoration:underline">Create it in Firebase</a>, wait a few minutes, then try again.`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 20000);
    return;
  }
  const msg = e.friendly ? e.message
    : e.code === 'resource-exhausted' ? "Firebase's free daily limit is used up. It resets at about 9am (Nigeria time). To avoid this on event day, turn on the Blaze plan in Firebase (still free up to the same limit, then very cheap)."
    : e.code === 'permission-denied' ? "You don't have permission to do that"
    : e.code === 'unavailable' ? 'No connection — check your internet and try again'
    : e.code === 'failed-precondition' && /index/.test(e.message) ? 'Database index still building — try again in a few minutes'
    : e.message || 'Something went wrong';
  toast(msg, true);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { prompt('Copy this:', text); }
}

const ICON = {
  home: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  sell: '<path d="M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z"/><path d="M12 9v2m0 2v2"/>',
  gate: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M4 12h16"/>',
  tickets: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  admin: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
const TABS = [
  { id: 'home', label: 'Home', roles: ['admin', 'sales', 'gate'] },
  { id: 'sell', label: 'Sell', roles: ['admin', 'sales'] },
  { id: 'gate', label: 'Gate', roles: ['admin', 'gate'] },
  { id: 'tickets', label: 'Tickets', roles: ['admin', 'sales', 'gate'] },
  { id: 'admin', label: 'Admin', roles: ['admin'] },
];

// ------------------------------------------------------------------ login & first-time setup
function renderOffline(err) {
  app.innerHTML = `
    <div class="login">
      ${logo()}
      <div class="sub">TICKET DESK</div>
      <div class="card stack" style="max-width:360px">
        ${err?.code === 'resource-exhausted' ? `
        <b>Daily free limit reached</b>
        <p class="small muted" style="margin:0">The ticket database has used up Firebase's free daily allowance. It resets at about <b>9am Nigeria time</b>.</p>
        <p class="small muted" style="margin:0"><b>Organisers:</b> to never get stopped by this, turn on the <b>Blaze (pay as you go)</b> plan in the Firebase console. The same free allowance still applies; beyond it, 100,000 reads cost about $0.06.</p>` : `
        <b>Can't reach the ticket database</b>
        <p class="small muted" style="margin:0">Check your internet connection and try again.</p>
        <p class="small muted" style="margin:0"><b>Organisers:</b> if this keeps happening, check that <b>Firestore Database</b> and <b>Email/Password sign-in</b> are both enabled in the Firebase console, and that the security rules are published.</p>`}
        <p class="small muted mono" style="margin:0">${esc(err?.code || err?.message || '')}</p>
        <button class="btn primary block" id="retry">Retry</button>
      </div>
    </div>`;
  $('#retry').onclick = () => location.reload();
}
async function renderLogin(message) {
  stopScanner();
  let setup;
  try { setup = await S.needsSetup(); } catch (e) { console.error(e); return renderOffline(e); }
  app.innerHTML = `
    <div class="login">
      ${logo()}
      <div class="sub">TICKET DESK</div>
      <form id="lf" class="stack" autocomplete="on">
        ${setup ? `
          <div class="card small"><b>First-time setup.</b> Create the main admin account. Do this straight after deploying — the first account created becomes the admin.</div>
          <div class="field"><label for="sn">Your name</label><input id="sn" required maxlength="40" /></div>` : ''}
        <div class="field"><label for="le">Email</label><input id="le" type="email" required autocomplete="username" /></div>
        <div class="field"><label for="lp">Password</label><input id="lp" type="password" required minlength="6" autocomplete="${setup ? 'new-password' : 'current-password'}" /></div>
        <button class="btn primary block" id="lb">${setup ? 'Create admin & set up' : 'Log in'}</button>
        ${message ? `<p class="small" style="color:#ff7b7f">${esc(message)}</p>` : ''}
      </form>
    </div>`;
  try { $('#le').value = localStorage.getItem('fg_last_email') || ''; } catch {}
  $('#lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#lb').disabled = true;
    const email = $('#le').value.trim();
    try {
      if (setup) await S.runFirstSetup($('#sn').value, email, $('#lp').value);
      else await S.login(email, $('#lp').value);
      try { localStorage.setItem('fg_last_email', email); } catch {}
    } catch (err) { fail(err); $('#lb').disabled = false; }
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
      ${tabs.map((t) => `<a href="#${t.id}" class="${t.id === active ? 'on' : ''}">${icon(t.id)}${t.label}</a>`).join('')}
    </nav>`;
  $('#logout').onclick = () => S.logout();
}
const loading = (tab) => shell(tab, '<p class="muted">Loading…</p>');

// ------------------------------------------------------------------ home
async function viewHome(fresh = false) {
  loading('home');
  cats = await S.getStats({ fresh });
  const sum = (k) => cats.reduce((a, c) => a + Number(c[k] || 0), 0);
  const sold = sum('paid') + sum('checked_in');
  $('#view').innerHTML = `
    <div class="row"><h1 class="grow">Overview</h1><button class="btn sm ghost" id="refresh">Refresh</button></div>
    <div class="stats">
      <div class="stat"><div class="k">Tickets sold</div><div class="v">${sold}</div></div>
      <div class="stat"><div class="k">Revenue</div><div class="v" style="font-size:20px">${naira(sum('revenue'))}</div></div>
      <div class="stat"><div class="k">Receipt confirmed</div><div class="v">${sum('received')}<span class="muted small"> / ${sold}</span></div></div>
      <div class="stat"><div class="k">Checked in</div><div class="v">${sum('checked_in')}<span class="muted small"> / ${sold}</span></div></div>
    </div>
    <h2>By category</h2>
    <div class="card">
      ${cats.map((c) => {
        const pct = (n) => (c.total ? (n / c.total) * 100 : 0);
        return `
        <div class="cat-row">
          <div class="name"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)} <span class="muted small mono">${esc(S.codeOf(c))}</span></div>
          <div class="price">${naira(c.price)}</div>
          <div class="bar">
            <span style="width:${pct(c.checked_in)}%;background:var(--green)"></span>
            <span style="width:${pct(c.paid)}%;background:${esc(c.color)}"></span>
          </div>
          <div class="legend">
            <span><i class="dot" style="background:var(--green)"></i>${c.checked_in} in</span>
            <span><i class="dot" style="background:${esc(c.color)}"></i>${c.paid} paid, not in</span>
            <span><i class="dot" style="background:#444"></i>${c.unsold} unsold${c.paper_left ? ` (${c.paper_left} paper)` : ''}</span>
            <span>${naira(c.revenue)}</span>
          </div>
        </div>`;
      }).join('')}
    </div>
    ${cats.every((c) => !c.total) && me.role === 'admin'
      ? `<div class="card" style="margin-top:14px"><b>No tickets yet.</b><p class="muted small">Go to <a href="#admin">Admin → Generate ticket serials</a> to create serial numbers for each category.</p></div>` : ''}
    <div class="row wrap" style="margin-top:16px">
      ${me.role !== 'gate' ? '<a class="btn primary grow" href="#sell">Sell a ticket</a>' : ''}
      ${me.role !== 'sales' ? '<a class="btn green grow" href="#gate">Open gate scanner</a>' : ''}
    </div>`;
  $('#refresh').onclick = () => viewHome(true).catch(fail);
}

// ------------------------------------------------------------------ sell / confirm payment
async function viewSell(prefillSerial) {
  loading('sell');
  cats = await S.getStats();
  let catId = sessionStorage.getItem('fg_cat') || null;
  let mode = prefillSerial ? 'paper' : (sessionStorage.getItem('fg_mode') || 'digital');
  $('#view').innerHTML = `
    <h1>Confirm payment</h1>
    <div class="chips" id="mode" style="margin:-4px 0 12px">
      <button type="button" class="chip" data-k="digital">Digital ticket</button>
      <button type="button" class="chip" data-k="paper">Paper ticket</button>
    </div>
    <p class="muted small" id="modehelp" style="margin-top:0"></p>
    <div class="catpick" id="cp">
      ${cats.map((c) => `
        <button type="button" data-id="${c.id}" style="--c:${esc(c.color)}">
          <div class="p">${naira(c.price)}</div>
          <div class="n">${esc(c.name)}</div>
          <div class="l">${c.digital_left ? `${c.digital_left} digital left`
            : c.last_seq ? `Next: ${esc(S.codeOf(c))}-${String(c.last_seq + 1).padStart(4, '0')}`
            : 'Generate paper tickets first'}</div>
        </button>`).join('')}
    </div>
    <form id="sf" class="card stack" style="margin-top:14px">
      <div class="field" id="serialbox"><label for="bs">Serial printed on the paper ticket *</label>
        <input id="bs" class="mono" value="${esc(prefillSerial || '')}" placeholder="e.g. FC-0120" autocapitalize="characters" autocomplete="off" /></div>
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
        <div class="field" style="margin-top:10px"><label for="ba">Amount received (₦)</label><input id="ba" type="number" inputmode="numeric" min="0" placeholder="Defaults to ticket price" /></div>
        <div class="field"><label for="bnote">Note</label><input id="bnote" maxlength="200" /></div>
      </details>
      <button class="btn primary block" id="sb" type="submit">Confirm payment & issue ticket</button>
    </form>`;

  const label = () => {
    const c = cats.find((x) => x.id === catId);
    $('#sb').textContent = mode === 'paper' ? 'Confirm payment for this paper ticket'
      : c ? `Confirm ${naira(c.price)} payment & issue ticket` : 'Confirm payment & issue ticket';
  };
  const setMode = (m) => {
    mode = m;
    sessionStorage.setItem('fg_mode', m);
    document.querySelectorAll('#mode .chip').forEach((b) => b.classList.toggle('on', b.dataset.k === m));
    $('#cp').classList.toggle('hidden', m === 'paper');
    $('#serialbox').classList.toggle('hidden', m !== 'paper');
    $('#bs').required = m === 'paper';
    $('#modehelp').innerHTML = m === 'paper'
      ? 'For a <b>paper ticket</b> you sold or already handed out. Type the serial printed on it. The price comes from the serial. If you don’t know who has it, put “Paper ticket” as the name.'
      : 'For someone who paid but has <b>no ticket yet</b>. Tap a price: the app gives them the next free digital serial (never one printed on paper) and you send it on WhatsApp.';
    label();
  };
  const pick = (id) => {
    catId = id;
    sessionStorage.setItem('fg_cat', id || '');
    document.querySelectorAll('#cp button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    label();
  };
  $('#mode').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) setMode(b.dataset.k); });
  $('#cp').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pick(b.dataset.id); });
  pick(cats.find((c) => c.id === catId) ? catId : null);
  setMode(mode);

  $('#sf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const serial = mode === 'paper' ? $('#bs').value.trim() : '';
    if (mode === 'paper' && !serial) return toast('Type the serial printed on the ticket', true);
    if (mode === 'digital' && !catId) return toast('Pick a ticket price first', true);
    const c = cats.find((x) => x.id === catId);
    const method = document.querySelector('input[name=pm]:checked').value;
    const what = serial ? `paper ticket ${serial.toUpperCase()}` : `${c.name} (${naira(c.price)})`;
    if (!confirm(`Confirm payment received by ${method} for ${what}?\n\nBuyer: ${$('#bn').value.trim()}`)) return;
    $('#sb').disabled = true;
    try {
      const t = await S.sell({
        category_id: catId, serial: serial || undefined,
        buyer_name: $('#bn').value, buyer_phone: $('#bp').value, buyer_email: $('#be').value,
        payment_method: method, payment_ref: $('#br').value, amount_paid: $('#ba').value, note: $('#bnote').value,
      });
      if (!serial) sessionStorage.setItem('fg_cat', t.category_id);
      showIssued(t);
    } catch (err) { fail(err); } finally { const b = $('#sb'); if (b) b.disabled = false; }
  });
}

function shareButtons(t) {
  const cat = catOf(t);
  const link = ticketUrl(t.token);
  const text = shareText(t, cat, link);
  const phone = waPhone(t.buyer_phone);
  return `
    <a class="btn wa block" target="_blank" rel="noopener" href="https://wa.me/${phone}?text=${encodeURIComponent(text)}">Send on WhatsApp${phone ? '' : ' (choose chat)'}</a>
    <div class="row">
      ${t.buyer_phone ? `<a class="btn grow" href="sms:${esc(t.buyer_phone)}?&body=${encodeURIComponent(text)}">SMS</a>` : ''}
      ${t.buyer_email ? `<a class="btn grow" href="mailto:${esc(t.buyer_email)}?subject=${encodeURIComponent('Your Food Co ticket ' + t.serial)}&body=${encodeURIComponent(text)}">Email</a>` : ''}
      <button class="btn grow" data-copy="${esc(link)}">Copy link</button>
    </div>
    <a class="btn ghost block" target="_blank" rel="noopener" href="${esc(link)}">Open digital ticket</a>`;
}
function wireCopy(root) {
  root.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
}
function showIssued(t) {
  $('#view').innerHTML = `
    <div class="stack">
      <div class="row"><span class="badge checked_in">Payment confirmed</span><span class="muted small">${when(t.paid_at)}</span></div>
      <h1 style="margin:0">Ticket issued to ${esc(t.buyer_name)}</h1>
      ${slip(t, catOf(t))}
      <p class="muted small">${t.paper
        ? 'Paper ticket recorded as paid — they can enter with it. If you like, also send them the digital copy below.'
        : 'Send the ticket link to the buyer. When they open it and tap <b>“I’ve received my ticket”</b>, it shows as <span class="badge received">received</span> here.'}</p>
      ${shareButtons(t)}
      <button class="btn primary block" id="again">Sell another ticket</button>
    </div>`;
  $('#again').onclick = () => viewSell().catch(fail);
  wireCopy($('#view'));
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ tickets list
const STATUS_FILTERS = [
  ['', 'All'], ['paid', 'Paid'], ['not_received', 'Not yet received'], ['received', 'Received'],
  ['checked_in', 'Checked in'], ['unsold', 'Unsold'], ['void', 'Void'],
];
const statusBadges = (t) => `
  ${t.paper ? '<span class="badge unsold">paper</span>' : ''}
  <span class="badge ${t.status}">${t.status.replace('_', ' ')}</span>
  ${t.received && t.status === 'paid' ? '<span class="badge received">received</span>' : ''}`;

async function viewTickets() {
  loading('tickets');
  cats = await S.getCategories();
  const st = { q: '', status: sessionStorage.getItem('fg_tf') ?? 'paid', categoryId: '' };
  $('#view').innerHTML = `
    <h1>Tickets</h1>
    <input id="q" type="search" placeholder="Serial, phone number, or start of buyer's name" />
    <div class="chips" id="sf" style="margin-top:10px">
      ${STATUS_FILTERS.map(([k, l]) => `<button class="chip ${k === st.status ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}
    </div>
    <div class="chips" id="cf" style="margin-top:6px">
      <button class="chip on" data-k="">All prices</button>
      ${cats.map((c) => `<button class="chip" data-k="${c.id}">${naira(c.price)}</button>`).join('')}
    </div>
    <p class="muted small" id="count"></p>
    <div class="tlist" id="tl"></div>
    <button class="btn ghost block hidden" id="more" style="margin-top:10px">Load more</button>`;

  let cursor = null;
  let shown = 0;
  let timer;
  const item = (t) => `
    <button class="titem" data-token="${esc(t.token)}" style="--c:${esc(catOf(t).color)}">
      <span class="stripe"></span>
      <span style="min-width:0">
        <div class="s mono">${esc(t.serial)}</div>
        <div class="b">${t.buyer_name ? esc(t.buyer_name) + (t.buyer_phone ? ' · ' + esc(t.buyer_phone) : '') : naira(catOf(t).price)}</div>
      </span>
      <span class="r">${statusBadges(t)}</span>
    </button>`;
  const load = async (append = false) => {
    try {
      if (!append) { cursor = null; shown = 0; }
      const { rows, last } = await S.listTickets({ ...st, after: append ? cursor : null });
      cursor = last;
      shown += rows.length;
      const html = rows.map(item).join('');
      if (append) $('#tl').insertAdjacentHTML('beforeend', html);
      else $('#tl').innerHTML = html || '<p class="muted">Nothing here.</p>';
      $('#count').textContent = st.q ? 'Search ignores the filters above' : `${shown}${last ? '+' : ''} ticket${shown === 1 ? '' : 's'}`;
      $('#more').classList.toggle('hidden', !last);
    } catch (e) { fail(e); }
  };
  $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value; load(); }, 350); });
  const chipGroup = (id, key) => $(id).addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    $(id).querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
    st[key] = b.dataset.k;
    if (key === 'status') sessionStorage.setItem('fg_tf', st.status);
    load();
  });
  chipGroup('#sf', 'status'); chipGroup('#cf', 'categoryId');
  $('#more').onclick = () => load(true);
  $('#tl').addEventListener('click', (e) => { const b = e.target.closest('.titem'); if (b) openTicket(b.dataset.token, () => load()).catch(fail); });
  load();
}

const ACTION_LABEL = {
  payment_confirmed: 'Payment confirmed', checked_in: 'Checked in at gate', voided: 'Voided', reset_to_unsold: 'Sale undone',
};
async function openTicket(token, onChange) {
  const t = await S.findTicket(token);
  if (!t) return toast('Ticket not found', true);
  const log = await S.ticketLog(token).catch(() => []);
  const history = [
    ...log.map((l) => ({ at: l.at, text: `<b>${ACTION_LABEL[l.action] || esc(l.action)}</b>${l.by_name ? ' · ' + esc(l.by_name) : ''}` })),
    ...(t.received_at ? [{ at: t.received_at, text: '<b>Buyer confirmed receipt</b>' }] : []),
    ...(t.created_at ? [{ at: t.created_at, text: '<b>Serial generated</b>' }] : []),
  ].sort((a, b) => (b.at || 0) - (a.at || 0));
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  const close = () => bg.remove();
  bg.innerHTML = `
    <div class="sheet stack">
      <div class="grab"></div>
      ${slip(t, catOf(t))}
      <div class="row wrap">
        <span class="badge ${t.status}">${t.status.replace('_', ' ')}</span>
        ${t.received ? `<span class="badge received">received ${when(t.received_at)}</span>` : ''}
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
      ${t.status === 'unsold' && me.role !== 'gate' ? '<button class="btn primary block" id="sellthis">Sell this ticket</button>' : ''}
      ${me.role === 'admin' && ['paid', 'unsold'].includes(t.status) ? `
        <div class="row">
          ${t.status === 'paid' ? '<button class="btn ghost grow" id="reset">Undo sale</button>' : ''}
          <button class="btn red grow" id="void">Void ticket</button>
        </div>` : ''}
      <h2>History</h2>
      <div class="log">${history.map((h) => `<div>${h.text} · ${when(h.at)}</div>`).join('')}</div>
      <button class="btn block" id="close">Close</button>
    </div>`;
  document.body.appendChild(bg);
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  $('#close', bg).onclick = close;
  wireCopy(bg);
  const sellBtn = $('#sellthis', bg);
  if (sellBtn) sellBtn.onclick = () => { close(); sessionStorage.setItem('fg_prefill', t.serial); location.hash = '#sell'; };
  const reset = $('#reset', bg);
  if (reset) reset.onclick = async () => {
    if (!confirm(`Undo the sale of ${t.serial}? It goes back to unsold and its QR code will show NOT PAID at the gate.`)) return;
    try { await S.undoSale(t.token); toast('Sale undone'); close(); onChange?.(); } catch (e) { fail(e); }
  };
  const voidB = $('#void', bg);
  if (voidB) voidB.onclick = async () => {
    const reason = prompt(`Void ${t.serial}? It can never be used. Reason:`);
    if (reason === null) return;
    try { await S.voidTicket(t.token, reason); toast('Ticket voided'); close(); onChange?.(); } catch (e) { fail(e); }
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
    <div class="row" style="margin-top:10px"><button class="btn green grow" id="startcam">Start camera</button></div>
    <form id="mf" class="row" style="margin-top:12px">
      <input id="mref" class="grow mono" placeholder="Or type serial, e.g. FC-0120" autocapitalize="characters" />
      <button class="btn primary">Check</button>
    </form>
    <h2>Recently admitted</h2>
    <div class="tlist" id="recent"></div>`);
  cats = await S.getCategories();
  busy = false;
  $('#startcam').onclick = startCam;
  $('#mf').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#mref').value.trim(); if (v) check(v); });
  loadRecent();
  if (sessionStorage.getItem('fg_cam') === '1') startCam();
}
// Fetched once when the Gate screen opens; each admit is added locally (no re-download per guest).
let recentRows = [];
async function loadRecent(added) {
  if (added) recentRows = [added, ...recentRows.filter((r) => r.token !== added.token)].slice(0, 10);
  else recentRows = await S.recentAdmits().catch(() => []);
  const el = $('#recent');
  if (!el) return;
  el.innerHTML = recentRows.map((t) => `
    <div class="titem" style="--c:${esc(catOf(t).color)};cursor:default">
      <span class="stripe"></span>
      <span style="min-width:0"><div class="s mono">${esc(t.serial)}</div><div class="b">${esc(t.buyer_name)} · ${esc(catOf(t).name)}</div></span>
      <span class="r small muted">${when(t.checked_in_at)}</span>
    </div>`).join('') || '<p class="muted small">No one admitted yet.</p>';
}
async function startCam() {
  if (!window.Html5Qrcode) return toast('Scanner still loading, try again', true);
  if (scanner) return;
  $('#startcam').classList.add('hidden');
  scanner = new window.Html5Qrcode('reader', { verbose: false });
  try {
    await scanner.start({ facingMode: 'environment' },
      { fps: 10, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } },
      (text) => { if (!busy) check(text); }, () => {});
    sessionStorage.setItem('fg_cam', '1');
  } catch (e) {
    scanner = null;
    $('#startcam')?.classList.remove('hidden');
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
  try { r = await S.gateCheck(ref); } catch (e) { fail(e); return resume(); }
  beep(r.verdict === 'valid');
  showVerdict(r.verdict, r);
}
function showVerdict(kind, r) {
  document.querySelectorAll('.verdict').forEach((v) => v.remove());
  const t = r.ticket;
  const cat = t ? catOf(t) : null;
  const el = document.createElement('div');
  el.className = 'verdict ' + kind;
  el.innerHTML = `
    <div class="big">${VERDICT_TITLE[kind]}</div>
    <div class="msg">${esc(kind === 'admitted' ? 'Enjoy the festival!' : r.message)}</div>
    ${t ? `<div class="tk">
      <div class="serial mono">${esc(t.serial)}</div>
      <div style="font-weight:800;margin-top:4px">${esc(cat.name)} · ${naira(cat.price)}</div>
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
  const admitBtn = $('#admit', el);
  if (admitBtn) admitBtn.onclick = async () => {
    admitBtn.disabled = true;
    try {
      const fresh = await S.admit(t.token, t);
      el.remove();
      showVerdict('admitted', { ticket: fresh });
      loadRecent(fresh);
      setTimeout(() => { document.querySelector('.verdict.admitted')?.remove(); resume(); }, 1800);
    } catch (e) { fail(e); done(); }
  };
}
function resume() {
  busy = false;
  const m = $('#mref'); if (m) m.value = '';
  try { scanner?.resume(); } catch {}
}

// ------------------------------------------------------------------ admin
async function viewAdmin() {
  loading('admin');
  const [ev, staff] = await Promise.all([S.getEvent(), S.listStaff(), S.getStats().then((c) => (cats = c))]);
  await S.adoptDefaultCodes().catch(console.error);
  $('#view').innerHTML = `
    <h1>Admin</h1>

    <h2>Generate ticket serials</h2>
    <form id="gf" class="card stack">
      <p class="muted small" style="margin:0">Adds serial numbers to the system. Nothing is printed. Numbers continue from the last one made at that price.</p>
      <div class="field"><label for="gc">Price</label>
        <select id="gc">${cats.map((c) => `<option value="${c.id}">${naira(c.price)} — ${esc(c.name)} (${esc(S.codeOf(c))}, ${c.last_seq || 0} made)</option>`).join('')}</select></div>
      <div class="field"><label>These serials are for</label>
        <div class="pay-methods">
          <label><input type="radio" name="gk" value="paper" checked /><span>Paper tickets I printed</span></label>
          <label><input type="radio" name="gk" value="digital" /><span>Digital tickets</span></label>
        </div></div>
      <div class="field"><label for="gq">How many?</label><input id="gq" type="number" min="1" max="2000" value="100" inputmode="numeric" /></div>
      <p class="muted small" style="margin:0" id="gprev"></p>
      <button class="btn primary block" id="gb">Generate</button>
    </form>

    <h2>Print paper tickets</h2>
    <form id="pf" class="card stack" action="/print" target="_blank">
      <p class="muted small" style="margin:0">A4 sheets, 8 tickets per page, each with its own serial and QR code. A paper ticket only scans as VALID after its payment is confirmed.</p>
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
          <div class="row"><b class="grow" style="color:${esc(c.color)}">${naira(c.price)}</b><span class="muted small mono">${esc(S.codeOf(c))}-0001</span></div>
          <div class="field"><label>Serial code ${c.last_seq ? '(locked — serials already made)' : '(letters/numbers before the dash)'}</label>
            <input name="code" class="mono" value="${esc(S.codeOf(c))}" maxlength="8" autocapitalize="characters" ${c.last_seq ? 'disabled' : ''} /></div>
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
        <div class="row wrap" data-sid="${s.uid}">
          <div class="grow" style="min-width:140px"><b>${esc(s.name)}</b> <span class="muted small">${esc(s.role)}${s.active ? '' : ' · disabled'}</span><div class="muted small">${esc(s.email)}</div></div>
          ${s.uid !== me.uid ? `
            <select data-act="role" style="width:auto;padding:8px">${['sales', 'gate', 'admin'].map((r) => `<option ${r === s.role ? 'selected' : ''}>${r}</option>`).join('')}</select>
            <button class="btn sm ghost" data-act="reset">Reset password</button>
            <button class="btn sm ghost" data-act="toggle">${s.active ? 'Disable' : 'Enable'}</button>` : '<span class="muted small">(you)</span>'}
        </div>`).join('')}
      <form id="nf" class="stack" style="border-top:1px solid var(--line);padding-top:12px">
        <b>Add staff</b>
        <div class="row">
          <input name="name" class="grow" placeholder="Name" required maxlength="40" />
          <select name="role" style="width:110px"><option value="sales">Sales</option><option value="gate">Gate</option><option value="admin">Admin</option></select>
        </div>
        <input name="email" type="email" placeholder="Email (used to log in)" required />
        <input name="password" type="text" placeholder="Starting password (6+ characters)" minlength="6" required autocomplete="off" />
        <button class="btn sm">Add</button>
      </form>
    </div>

    <h2>My account</h2>
    <form id="pw" class="card stack">
      <input name="cur" type="password" placeholder="Current password" required autocomplete="current-password" />
      <input name="next" type="password" placeholder="New password (6+ characters)" minlength="6" required autocomplete="new-password" />
      <button class="btn sm">Change my password</button>
    </form>

    <h2>Records</h2>
    <button class="btn block" id="csv">Download all tickets (CSV)</button>

    <h2 style="color:#ff7b7f">Danger zone</h2>
    <div class="card stack" style="border-color:rgba(229,72,77,.5)">
      <b>Reset all ticket data</b>
      <p class="small muted" style="margin:0">Use this after demo testing, before the real event. It <b>permanently deletes</b> every ticket serial, sale, payment record, “received” confirmation and gate check-in, and restarts numbering at 0001 (FC-0001, FC5-0001…). Old ticket links and QR codes stop working.</p>
      <p class="small muted" style="margin:0"><b>Kept:</b> staff accounts, event details, and ticket prices, names and codes.</p>
      <p class="small muted" style="margin:0">Tip: download the CSV above first if you want a record.</p>
      <input id="rsc" placeholder="Type RESET to confirm" autocomplete="off" autocapitalize="characters" />
      <button class="btn red block" id="rsb" disabled>Delete all ticket data</button>
      <p class="small muted" id="rsp" style="margin:0"></p>
    </div>`;

  const genPreview = () => {
    const c = cats.find((x) => x.id === $('#gc').value);
    const qty = Math.max(0, Math.floor(Number($('#gq').value) || 0));
    const paper = document.querySelector('input[name=gk]:checked').value === 'paper';
    const num = (n) => `${S.codeOf(c)}-${String(n).padStart(4, '0')}`;
    const from = (c.last_seq || 0) + 1;
    return qty ? `This creates ${qty} ${paper ? 'PAPER' : 'DIGITAL'} ${naira(c.price)} serials: ${num(from)} to ${num(from + qty - 1)}.`
      + (paper ? ' They will only be sold when you type their serial (Sell → Paper ticket).' : ' The Sell screen hands these out automatically.') : '';
  };
  const showPreview = () => { $('#gprev').textContent = genPreview(); };
  ['#gc', '#gq'].forEach((id) => $(id).addEventListener('input', showPreview));
  document.querySelectorAll('input[name=gk]').forEach((r) => r.addEventListener('change', showPreview));
  showPreview();
  $('#gf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = cats.find((x) => x.id === $('#gc').value);
    const qty = Number($('#gq').value);
    const paper = document.querySelector('input[name=gk]:checked').value === 'paper';
    if (!confirm(`${genPreview()}\n\nContinue?`)) return;
    $('#gb').disabled = true; $('#gb').textContent = 'Generating…';
    try {
      const r = await S.generate(c.id, qty, paper);
      toast(`Created ${r.created}: ${r.first} → ${r.last}`);
      viewAdmin().catch(fail);
    } catch (err) { fail(err); $('#gb').disabled = false; $('#gb').textContent = 'Generate'; }
  });
  document.querySelectorAll('#catedit form').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await S.updateCategory(f.dataset.id, Object.fromEntries(new FormData(f))); toast('Saved'); viewAdmin().catch(fail); } catch (err) { fail(err); }
  }));
  $('#ef').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await S.saveEvent(Object.fromEntries(new FormData(e.target))); toast('Saved'); } catch (err) { fail(err); }
  });
  $('#nf').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await S.addStaff(Object.fromEntries(new FormData(e.target))); toast('Staff added'); viewAdmin().catch(fail); } catch (err) { fail(err); }
  });
  $('#pw').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    try { await S.changeMyPassword(d.cur, d.next); toast('Password changed'); e.target.reset(); }
    catch (err) { fail(/credential|password/.test(err.code) ? Object.assign(new Error('Current password is wrong, or new one is too short'), { friendly: true }) : err); }
  });
  document.querySelectorAll('[data-sid] [data-act]').forEach((el) => {
    const uid = el.closest('[data-sid]').dataset.sid;
    const s = staff.find((x) => x.uid === uid);
    const run = async () => {
      try {
        if (el.dataset.act === 'reset') {
          if (!confirm(`Send a password reset email to ${s.email}?`)) return;
          await S.sendReset(s.email); toast('Reset email sent');
        } else if (el.dataset.act === 'role') {
          await S.updateStaff(uid, { role: el.value }); toast('Role updated');
        } else {
          await S.updateStaff(uid, { active: !s.active }); viewAdmin().catch(fail);
        }
      } catch (err) { fail(err); }
    };
    if (el.tagName === 'SELECT') el.onchange = run; else el.onclick = run;
  });
  $('#rsc').addEventListener('input', (e) => { $('#rsb').disabled = e.target.value.trim() !== 'RESET'; });
  $('#rsb').onclick = async () => {
    const total = cats.reduce((a, c) => a + (c.total || 0), 0);
    if (!confirm(`Delete ALL ${total} tickets and their records? This cannot be undone.`)) return;
    $('#rsb').disabled = true; $('#rsc').disabled = true;
    const progress = (m) => { const el = $('#rsp'); if (el) el.textContent = m; };
    progress('Deleting… keep this page open.');
    try {
      const r = await S.resetAllTicketData(progress);
      sessionStorage.removeItem('fg_cat');
      toast(`Reset done — deleted ${r.deleted} tickets. Ready for the live event.`);
      viewAdmin().catch(fail);
    } catch (e) {
      $('#rsb').disabled = false; $('#rsc').disabled = false;
      if (e.code === 'permission-denied') {
        progress('Firebase refused the delete. Publish the updated security rules (firestore.rules) in the Firebase console, then try again.');
        toast('Publish the updated security rules first', true);
      } else { progress('Stopped part-way — press the button again to finish.'); fail(e); }
    }
  };
  $('#csv').onclick = async () => {
    try {
      const csv = await S.exportCsv();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `foodco-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
    } catch (err) { fail(err); }
  };
}

// ------------------------------------------------------------------ router
const VIEWS = {
  home: viewHome,
  sell: () => { const p = sessionStorage.getItem('fg_prefill'); sessionStorage.removeItem('fg_prefill'); return viewSell(p); },
  gate: viewGate, tickets: viewTickets, admin: viewAdmin,
};
function route() {
  if (!me) return;
  document.querySelectorAll('.sheet-bg,.verdict').forEach((x) => x.remove());
  let id = location.hash.slice(1) || 'home';
  const tab = TABS.find((t) => t.id === id);
  if (!tab || !tab.roles.includes(me.role)) {
    id = homeFor(me.role);
    history.replaceState(null, '', '#' + id);
  }
  if (id !== 'gate') { stopScanner(); sessionStorage.removeItem('fg_cam'); }
  VIEWS[id]().catch(fail);
}
const homeFor = (role) => (role === 'gate' ? 'gate' : role === 'sales' ? 'sell' : 'home');
window.addEventListener('hashchange', route);
S.onStaff((profile, message, connectionError) => {
  me = profile;
  if (connectionError) return renderOffline(connectionError);
  if (!me) return renderLogin(message);
  if (!location.hash) history.replaceState(null, '', '#' + homeFor(me.role));
  route();
});
