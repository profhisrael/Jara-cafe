// Shared helpers used by the staff app, the buyer's ticket page and the print page.
import { qrcode } from '/vendor/public.js?v=2';
import { PUBLIC_URL } from '/firebase-config.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
export const when = (d) => {
  if (!d) return '';
  if (typeof d.toDate === 'function') d = d.toDate();
  return new Date(d).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
export const logo = () => '<span class="logo"><span class="food">FOOD</span><span class="go">CO</span></span>';
export const ticketUrl = (token) => `${(PUBLIC_URL || location.origin).replace(/\/$/, '')}/t/${token}`;

export function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

// The ticket slip, modelled on the printed Food Co access pass.
// t: { serial, token?, status, buyer_name? } ; cat: { name, price, color, perks }
export function slip(t, cat, { qr = true, holder = t.buyer_name || t.holder } = {}) {
  const used = t.status === 'checked_in';
  return `
  <div class="slip ${used ? 'used' : ''}" style="--c:${esc(cat.color)}">
    <div class="main">
      ${logo()}
      <div class="ff">FOOD FESTIVAL</div>
      <div class="price">${naira(cat.price)}</div>
      <div class="cat">${esc(cat.name)}</div>
      ${cat.perks ? `<div class="perks">${esc(cat.perks)}</div>` : ''}
      ${holder ? `<div class="holder">Holder: <b>${esc(holder)}</b></div>` : ''}
      <div class="fine">Food and drinks sold separately · One entry only</div>
    </div>
    <div class="stub">
      ${qr && t.token ? `<div class="qr" role="img" aria-label="Ticket QR code">${qrSvg(ticketUrl(t.token))}</div>` : ''}
      <div class="tn">TICKET NO</div>
      <div class="sn mono">${esc(t.serial)}</div>
    </div>
  </div>`;
}

// Nigerian numbers for WhatsApp: 0803… -> 234803…
export function waPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '234' + d.slice(1);
  return d;
}
export function shareText(t, cat, link) {
  return `Hello ${t.buyer_name || ''}! Your payment for the Food Co Food Festival has been confirmed ✅\n\n` +
    `🎟 ${cat.name} – ${naira(cat.price)}\nTicket No: ${t.serial}\n\n` +
    `Open your digital ticket and tap "I've received my ticket":\n${link}\n\n` +
    `Show the QR code at the gate. Don't share this link — it can only be used once.`;
}
