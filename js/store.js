// Bibliothèque locale. angstik.github.io est partagé entre plusieurs apps : tous les noms sont préfixés.
const DB = 'lecturapide', STORE = 'docs';
let opening;

function open() {
  return opening ??= new Promise((ok, ko) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { opening = null; ko(r.error); };
  });
}
async function run(mode, fn) {
  const db = await open();
  return new Promise((ok, ko) => {
    const tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => ko(tx.error);
  });
}
export const listDocs = async () => (await run('readonly', s => s.getAll())).sort((a, b) => b.opened - a.opened);
export const saveDoc = doc => run('readwrite', s => s.put(doc));
export const deleteDoc = id => run('readwrite', s => s.delete(id));

const KEY = 'lecturapide.reglages';
export const loadSettings = defaults => {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...defaults }; }
};
export const saveSettings = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage refusé */ } };
