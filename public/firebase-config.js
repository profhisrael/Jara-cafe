// ─────────────────────────────────────────────────────────────────────────────
// Paste your Firebase web app config here.
// Firebase console → Project settings → General → Your apps → Web app → Config.
// These values are not secret: access is controlled by firestore.rules.
// ─────────────────────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: 'demo-key',
  authDomain: 'demo-foodgo.firebaseapp.com',
  projectId: 'demo-foodgo', // a "demo-" project id runs against the local emulators
  appId: 'demo-app',
};

// Optional: the address printed inside QR codes and ticket links,
// e.g. 'https://foodgo-tickets.vercel.app'. Leave empty to use the current site address.
export const PUBLIC_URL = '';
