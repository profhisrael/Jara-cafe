// ─────────────────────────────────────────────────────────────────────────────

// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCiEy5vgB0T9qMm5iKJYQq_AesGZSP4mSY",
  authDomain: "jara-cafe-66c90.firebaseapp.com",
  projectId: "jara-cafe-66c90",
  storageBucket: "jara-cafe-66c90.firebasestorage.app",
  messagingSenderId: "564594607714",
  appId: "1:564594607714:web:806483e01bcb808377f33b",
  measurementId: "G-G6E3N84CSG"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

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
