// Bundled by `npm run build` into public/vendor/ so the site needs no CDN.
export { initializeApp, deleteApp } from 'firebase/app';
export {
  getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword, sendPasswordResetEmail, updatePassword,
  EmailAuthProvider, reauthenticateWithCredential,
} from 'firebase/auth';
export {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, setDoc, updateDoc,
  query, where, orderBy, limit, startAfter, runTransaction, writeBatch, serverTimestamp,
  getAggregateFromServer, count, sum, addDoc, collectionGroup,
} from 'firebase/firestore';
export { default as qrcode } from 'qrcode-generator';
