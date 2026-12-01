export { initializeApp } from 'firebase/app';
export {
  getFirestore, connectFirestoreEmulator, doc, getDoc, writeBatch, serverTimestamp,
} from 'firebase/firestore';
export { default as qrcode } from 'qrcode-generator';
