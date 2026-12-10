// Kết nối Firebase (Auth + Realtime Database).
// Mọi trang chỉ dùng các hàm trong file này, không gọi Firebase trực tiếp.
import {
  initializeApp, getAuth, signInAnonymously, signInWithEmailAndPassword, signOut,
  onAuthStateChanged, getDatabase, ref, get, set, update, remove, push, onValue, serverTimestamp,
} from "../vendor/firebase.js";
import { firebaseConfig } from "./config.js";

export function isConfigured() {
  return !String(firebaseConfig.apiKey).startsWith("DAN-");
}

// appName khác nhau cho GV và HS để đăng nhập không đè lên nhau khi mở chung 1 trình duyệt
export function createBackend(appName) {
  const app = initializeApp(firebaseConfig, appName);
  const auth = getAuth(app);
  const db = getDatabase(app);
  let offset = 0;
  onValue(ref(db, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });

  return {
    TS: serverTimestamp(),
    serverNow: () => Date.now() + offset,
    uid: () => auth.currentUser?.uid || null,
    email: () => auth.currentUser?.email || null,
    onAuth: (cb) => onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email, anon: u.isAnonymous } : null)),
    signInAnon: () => signInAnonymously(auth),
    signInTeacher: (email, pw) => signInWithEmailAndPassword(auth, email, pw),
    signOut: () => signOut(auth),
    get: async (path) => (await get(ref(db, path))).val(),
    set: (path, v) => set(ref(db, path), v),
    update: (path, v) => update(ref(db, path), v),
    remove: (path) => remove(ref(db, path)),
    newKey: (path) => push(ref(db, path)).key,
    listen: (path, cb) => onValue(ref(db, path), (s) => cb(s.val()), (err) => console.error(path, err)),
  };
}
