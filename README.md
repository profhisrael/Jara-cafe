# Food Co Food Festival — Ticket System

A mobile-friendly web app for selling, confirming and checking in festival tickets.
**No server to run:** the pages are hosted on **Vercel** (free) and the data and staff logins live in
**Supabase** (free plan: no daily request limit).

| Category | Price | Serial format |
|---|---|---|
| Access Pass | ₦2,000 | `FC-0001` |
| Classic | ₦5,000 | `FC5-0001` |
| Premium | ₦13,000 | `FC13-0001` |
| Gold | ₦15,000 | `FC15-0001` |
| VIP | ₦40,000 | `FC40-0001` |

You can rename each price, change its colour, what's included and (before any serials exist) its serial code in **Admin**.

## How it works

1. **Generate serials** (Admin): create a batch of tickets for a price, either **Paper tickets I printed** (matching serials already on printed tickets) or **Digital tickets**.
2. **Confirm payment** (Sell tab):
   - **Paper ticket**: type the serial printed on it.
   - **Digital ticket**: tap a price. The buyer gets the next free digital serial, never a number printed on paper. If none are spare, the next number after everything already made is created on the spot.
3. **Send the digital ticket** on WhatsApp, SMS, email or as a link. The buyer opens their **digital ticket slip** and taps **"I've received my ticket"**.
4. **Gate check-in** (Gate tab): scan the QR code or type the serial (`FC-120` works). 🟢 **VALID** → tap **ADMIT**; 🔴 **ALREADY USED**, **NOT PAID**, **CANCELLED** or **INVALID**.

Other features: Tickets list with filters and search (serial, phone, part of a name) and per-ticket history; A4 print sheets; undo sale / void (admin); CSV download; staff roles (*Sales*, *Gate*, *Admin*); **Reset all ticket data** after demo testing.

## Security

All rules live inside the database, in **`supabase/setup.sql`**:
- Nobody writes to the tables directly. Every action (sell, admit, generate, reset…) is a database function that checks the caller's staff role and does the whole job in one locked step, so a ticket can't be sold or admitted twice, even from two phones at the same moment.
- Buyers (no login) can open only their own ticket, by the secret in their link, and tap "received". They can't list tickets or see anyone's phone number or payment.
- A used ticket can't be changed. Disabled staff are locked out. Admins can't remove their own admin access.
- The first account created during setup becomes admin. Nobody can do that again afterwards.

These are covered by automated tests in `tests/db.test.js`.

## Setup

### 1. Supabase
1. Create a project at https://supabase.com (free plan).
2. **SQL Editor → New query**: paste all of [`supabase/setup.sql`](supabase/setup.sql) and press **Run**. It's safe to run again after updates; it never deletes data.
3. **Authentication → Sign In / Providers → Email**: keep **Allow new users to sign up** on and turn **Confirm email** off.
4. Put the **Project URL** and **publishable key** (Project Settings → API Keys) in **`public/config.js`**. Never put the secret key there.

### 2. Vercel
Import the GitHub repository at https://vercel.com/new. Nothing to configure: `vercel.json` serves the `public/` folder.

### 3. First login
Open the site. The first screen is **First-time setup**: enter your name, email and password to become the admin. **Do this straight away.** Then go to **Admin** to generate serials, add staff and fill in the event date and venue.

> Before printing paper tickets with QR codes, set `PUBLIC_URL` in `public/config.js` to your final web address.

## Free-plan notes

- **No daily limit on requests.** 500 MB of data is far more than needed (a few thousand tickets is a few MB).
- **Free projects pause after 1 week without use.** Open the app at least every few days, especially in the week before the event. If it does pause, open the Supabase dashboard and press **Restore project**; nothing is lost.
- Supabase's built-in email only reaches your own Supabase team, so staff passwords are set by an admin (**Admin → Staff → Set password**) rather than by reset email.

## Development

```bash
npm install
```

```bash
npm run serve
```

`npm run serve` runs the site at http://localhost:5173, using the project in `public/config.js`.

```bash
npm run test:db
```

`npm run test:db` runs the database security tests. It needs a local Postgres with Supabase's `anon` and `authenticated` roles, a minimal `auth` schema and `supabase/setup.sql` loaded; set `DATABASE_URL` to point at it.

```bash
npm run build
```

`npm run build` rebuilds `public/vendor/` (Supabase client, QR and scanner libraries). Only needed after upgrading those packages.
