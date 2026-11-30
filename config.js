// ─────────────────────────────────────────────────────────────────────────────
// Hearth configuration. This file is public on GitHub Pages — that's fine:
// a Firebase web config is not a secret. Access is enforced by firestore.rules.
// ─────────────────────────────────────────────────────────────────────────────
export const CONFIG = {
  appName: 'Hearth',

  // Paste your Firebase web app config here to turn on logins + live sync.
  // Leave as null to run in local mode (this browser only; other tabs sync).
  firebase: {
    apiKey: 'AIzaSyDuScu3KzAM7lCeiVFk7JrsgxIr3G8xBe0',
    authDomain: 'hearth-household-3d2b0.firebaseapp.com',
    projectId: 'hearth-household-3d2b0',
    storageBucket: 'hearth-household-3d2b0.firebasestorage.app',
    messagingSenderId: '47277078165',
    appId: '1:47277078165:web:ddb1f5b4203ece3fbe8d9c',
  },

  // Everything lives under spaces/<spaceId>/… in Firestore.
  spaceId: 'household',

  // The two of you — stored as SHA-256 fingerprints of your lower-cased sign-in
  // emails, so the addresses never appear in this public repo. Display names come
  // from each person's Google profile at sign-in. To get a fingerprint, open the
  // site, press F12 and run:  await hearth.hash('someone@gmail.com')
  // (signing in with an account that isn't listed also shows its fingerprint).
  // The real emails go only in the Firestore rules in the Firebase console.
  users: [
    { emailSha256: 'ae9e3f7dc47bcf6086028581d510c06cae2df5fc68c74bdc55b3bfbf3a1c7966', color: '#4aa3ff' },
    { emailSha256: '724ff3665e04f6e502355cf0ab658e0c6fcdcd2b25b5b426f8956028ac2b3ab2', color: '#ff7eb3' },
  ],

  // Ask Google for read-only Sheets access at sign-in so the Sheet Feed node
  // can read the Gemini-updated expense tabs without publishing them.
  googleSheetsScope: false,
};
