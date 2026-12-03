import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const vendorDir = path.join(rootDir, 'public', 'assets', 'vendor');

fs.mkdirSync(vendorDir, { recursive: true });

// 1. Copy pinned UMD builds for Chart.js and lazy-loaded PDF dependencies
const copies = [
  ['node_modules/chart.js/dist/chart.umd.min.js', 'chart.umd.min.js'],
  ['node_modules/jspdf/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
  ['node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.min.js', 'jspdf.plugin.autotable.min.js']
];

for (const [srcRel, destName] of copies) {
  const src = path.join(rootDir, srcRel);
  const dest = path.join(vendorDir, destName);
  fs.copyFileSync(src, dest);
  console.log(`Copied ${srcRel} -> public/assets/vendor/${destName}`);
}

// 2. Bundle Firebase JS SDK modular entrypoints as a static ESM file (no runtime bundler needed)
const firebaseShim = `
export { initializeApp, getApps, getApp } from 'firebase/app';
export {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  setPersistence,
  browserLocalPersistence
} from 'firebase/auth';
export {
  getDatabase,
  connectDatabaseEmulator,
  ref,
  onValue,
  onChildAdded,
  query,
  orderByChild,
  orderByKey,
  startAt,
  endAt,
  limitToFirst,
  limitToLast,
  get,
  set,
  update,
  push,
  remove,
  serverTimestamp,
  off
} from 'firebase/database';
`;

await esbuild.build({
  stdin: {
    contents: firebaseShim,
    resolveDir: rootDir,
    loader: 'js'
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  outfile: path.join(vendorDir, 'firebase-sdk.js')
});

console.log('Bundled Firebase modular SDK -> public/assets/vendor/firebase-sdk.js');
