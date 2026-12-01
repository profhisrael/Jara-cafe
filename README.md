# FoodGo Food Festival — Ticket System

A mobile-friendly web app for selling, confirming and checking in festival tickets.

| Category | Price | Serial format |
|---|---|---|
| Access Pass | ₦2,000 | `FG02-0001` |
| Classic | ₦5,000 | `FG05-0001` |
| Premium | ₦13,000 | `FG13-0001` |
| Gold | ₦15,000 | `FG15-0001` |
| VIP | ₦40,000 | `FG40-0001` |

You can rename each category, change its colour and change what's included in **Admin → Categories**.

## How it works

1. **Generate serials** (Admin): create a batch of tickets for a category. Each ticket gets a serial number and a secret QR code.
2. **Confirm payment** (Sell tab): pick the category, enter the buyer's name and phone, choose how they paid (transfer / POS / cash / online) and the reference. The next free serial is assigned and marked **Paid**. If you sold a pre-printed paper ticket, type its serial under *More options*.
3. **Send the digital ticket**: send it with one tap on WhatsApp, or by SMS, email or a copied link. The buyer opens their **digital ticket slip** (serial number and QR code) and taps **"I've received my ticket"**. The ticket then shows as **Received**.
4. **Gate check-in** (Gate tab): scan the QR code with the phone camera, or type the serial number. The screen turns:
   - 🟢 **VALID**: tap **ADMIT**. The ticket is then marked used.
   - 🔴 **ALREADY USED**: shows when and by whom it was scanned.
   - 🔴 **NOT PAID**, **CANCELLED** or **INVALID** (fake code).

Other features:
- **Tickets** tab: search by serial, name, phone or payment reference. Filter by status (paid, not yet received, received, checked in, unsold, void). Each ticket shows its full history.
- **Print paper tickets**: A4 sheets with 8 slips per page, each with its own serial and QR code.
- **Undo a sale** and **void a ticket** (admin only).
- **Export CSV** of every ticket for your records.
- **Staff roles**: *Sales* staff confirm payments, *Gate* staff scan tickets and *Admin* can do everything. Each staff member logs in with their name and a PIN.

## Run it

You need Node.js 22.5 or newer.

```bash
npm install
```

```bash
ADMIN_PIN=482913 npm start
```

Open http://localhost:3000 and log in as **Admin** with the PIN you set. If you don't set `ADMIN_PIN`, the first PIN is `1234`, so change it straight away under Admin → Staff.

| Env var | Purpose |
|---|---|
| `PORT` | Port to listen on (default 3000) |
| `ADMIN_PIN` | PIN for the first admin account (only used on first start) |
| `DATA_DIR` | Where the SQLite database is stored (default `./data`) |
| `PUBLIC_URL` | Public address, e.g. `https://tickets.example.com`. Used in QR codes and ticket links. |

## Deploying

The app has to be online so buyers can open their ticket links and gate phones can check tickets. Any Node host works (Render, Railway, Fly.io, a VPS). Two things to get right:
- Give it **persistent storage** for `DATA_DIR`, otherwise tickets are lost when the server restarts.
- Use **HTTPS**, because phone browsers only allow camera scanning over HTTPS.
- Set `PUBLIC_URL` **before printing paper tickets**, because the printed QR codes contain that address.
