# Food Co Food Festival — Ticket System

A mobile-friendly web app for selling, confirming and checking in festival tickets.
**No server to run:** the pages are hosted on **Vercel** (free) and the data lives in **Firebase**
(Firestore + Authentication, free tier).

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
3. **Send the digital ticket**: send it with one tap on WhatsApp, or by SMS, email or a copied link. The buyer opens their **digital ticket slip** and taps **"I've received my ticket"**. The ticket then shows as **Received**.
4. **Gate check-in** (Gate tab): scan the QR code with the phone camera, or type the serial (`FG05-12` works). The screen turns:
   - 🟢 **VALID**: tap **ADMIT**. The ticket is then marked used.
   - 🔴 **ALREADY USED**: shows when and by whom it was scanned.
   - 🔴 **NOT PAID**, **CANCELLED** or **INVALID** (fake code).

Other features:
- **Tickets** tab: filter by status (paid, not yet received, received, checked in, unsold, void) and price, or search by serial, phone number or the start of the buyer's name. Each ticket shows its history.
- **Print paper tickets**: A4 sheets with 8 slips per page, each with its own serial and QR code.
- **Undo a sale** and **void a ticket** (admin only).
- **Download all tickets** as a CSV spreadsheet.
- **Staff roles**: *Sales* staff confirm payments, *Gate* staff scan tickets and *Admin* can do everything. Staff log in with email and password.

## Security

There is no backend, so **`firestore.rules` is what protects the data**. The rules enforce:
- Buyers can open only their own ticket (by the secret code in their link) and can only tap "received". They can't see other tickets or anyone's phone number.
- Only Sales/Admin can mark a ticket paid, and only from *unsold*, stamped with their own account.
- Only Gate/Admin can admit, and only from *paid*. A ticket can be admitted **once**, even if two gate phones scan it at the same moment.
- A used ticket can't be changed by anyone. Disabled staff are locked out.
- The first account created during setup becomes admin. Nobody can do that again afterwards.

These are covered by automated tests in `tests/rules.test.js`.

## Setup (about 15 minutes)

### 1. Firebase
1. Go to https://console.firebase.google.com and click **Create a project**. Google Analytics is not needed.
2. **Build → Firestore Database → Create database.** Choose *production mode* and a location close to Nigeria, e.g. `europe-west`.
3. **Build → Authentication → Get started → Email/Password → Enable.**
4. **Project settings (⚙) → General → Your apps → Web (`</>`)**: register an app (no hosting) and copy the `firebaseConfig` values into **`public/firebase-config.js`**.
5. Deploy the security rules and database indexes from this folder:
   ```bash
   npm install
   ```
   ```bash
   npx firebase login
   ```
   ```bash
   npx firebase deploy --only firestore --project YOUR_PROJECT_ID
   ```
   This only uploads the rules and indexes. It does **not** use Firebase Hosting. Indexes take a few minutes to build.

### 2. Vercel
1. Push this repository to GitHub (already done) and import it at https://vercel.com/new.
2. No settings to change. `vercel.json` tells Vercel to serve the `public/` folder as-is.
3. In Firebase → **Authentication → Settings → Authorized domains**, add your Vercel domain (e.g. `foodgo-tickets.vercel.app`).

### 3. First login
Open your Vercel URL. The first screen is **First-time setup**: enter your name, email and password to become the admin. **Do this immediately after deploying.**
Then go to **Admin** to generate ticket serials, add your sales and gate staff, and fill in the event date and venue.

> Before printing paper tickets, set `PUBLIC_URL` in `public/firebase-config.js` to your final web address. The printed QR codes contain it.

## Free-tier limits

Firebase's free (Spark) plan allows **50,000 reads and 20,000 writes per day**. Rough costs:
- Generating a ticket uses 2 writes. 2,000 tickets uses 4,000 writes, so spread big batches over a couple of days if needed.
- Each sale uses about 3 writes. Each gate scan plus admit uses about 3 reads and 3 writes.
- Opening the dashboard uses about 35 reads.

A festival of a few thousand guests fits comfortably in the free tier.

## Development

```bash
npm install
```

```bash
npm run emulators
```

```bash
npm run serve
```

`npm run emulators` runs a local Firebase, and `npm run serve` runs the site at http://localhost:5173. Keep both running.

With `projectId: 'demo-foodgo'` in `firebase-config.js` (the default), the app talks to the local emulators instead of real Firebase.

```bash
npm run test:rules
```

`npm run test:rules` runs the security-rule tests.

```bash
npm run build
```

`npm run build` rebuilds `public/vendor/` (Firebase SDK, QR and scanner libraries). Only needed after upgrading those packages.
