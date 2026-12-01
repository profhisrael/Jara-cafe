// Shared helpers used by the staff app, the public ticket page and the print page.
window.FG = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG');
  const when = (s) => {
    if (!s) return '';
    const d = new Date(s.replace(' ', 'T') + 'Z'); // SQLite stores UTC
    return d.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };
  const logo = (size) => `<span class="logo" style="${size ? `font-size:${size}px` : ''}"><span class="food">FOOD</span><span class="go">GO</span></span>`;

  // The ticket slip, modelled on the printed FoodGo access pass.
  function slip(t, { qr = true, showHolder = true } = {}) {
    const used = t.status === 'checked_in';
    return `
    <div class="slip ${used ? 'used' : ''}" style="--c:${esc(t.color)}">
      <div class="main">
        ${logo()}
        <div class="ff">FOOD FESTIVAL</div>
        <div class="price">${naira(t.price)}</div>
        <div class="cat">${esc(t.category_name)}</div>
        ${t.perks ? `<div class="perks">${esc(t.perks)}</div>` : ''}
        ${showHolder && t.buyer_name ? `<div class="holder">Holder: <b>${esc(t.buyer_name)}</b></div>` : ''}
        <div class="fine">Food and drinks sold separately · One entry only</div>
      </div>
      <div class="stub">
        ${qr && t.token ? `<img src="/qr/${encodeURIComponent(t.token)}.svg" alt="Ticket QR code" />` : ''}
        <div class="tn">TICKET NO</div>
        <div class="sn mono">${esc(t.serial)}</div>
      </div>
    </div>`;
  }

  // Nigerian numbers: 0803… -> 234803…
  function waPhone(p) {
    let d = String(p || '').replace(/\D/g, '');
    if (d.startsWith('0')) d = '234' + d.slice(1);
    return d;
  }
  function shareText(t, link) {
    return `Hello ${t.buyer_name || ''}! Your payment for the FoodGo Food Festival has been confirmed ✅\n\n` +
      `🎟 ${t.category_name} – ${naira(t.price)}\nTicket No: ${t.serial}\n\n` +
      `Open your digital ticket and tap "I've received my ticket":\n${link}\n\n` +
      `Show the QR code at the gate. Do not share this link — it can only be used once.`;
  }

  return { esc, naira, when, logo, slip, waPhone, shareText };
})();
