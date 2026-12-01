// ─────────────────────────────────────────────────────────────────────────────
// Firebase web app config (Firebase console → Project settings → Your apps → Web app).
// These values are not secret: access to the data is controlled by firestore.rules.
// For local development against the emulators, temporarily set projectId to 'demo-foodgo'.
// ─────────────────────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: 'AIzaSyCiEy5vgB0T9qMm5iKJYQq_AesGZSP4mSY',
  authDomain: 'jara-cafe-66c90.firebaseapp.com',
  projectId: 'jara-cafe-66c90',
  storageBucket: 'jara-cafe-66c90.firebasestorage.app',
  messagingSenderId: '564594607714',
  appId: '1:564594607714:web:806483e01bcb808377f33b',
};

// Firestore database ID. Leave as '(default)' unless you gave the database another name
// when creating it (shown at the top of Firebase console → Firestore Database).
export const DATABASE_ID = '(default)';

// Optional: the address printed inside QR codes and ticket links,
// e.g. 'https://foodgo-tickets.vercel.app'. Leave empty to use the current site address.
export const PUBLIC_URL = '';
